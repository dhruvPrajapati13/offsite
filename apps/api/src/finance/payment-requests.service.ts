import { BadRequestException, ForbiddenException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { BANK_MODES, markPaidSchema, PAYMENT_REQUEST_PARTY_TYPES, paymentRequestQuerySchema, paymentRequestSchema, partyTypeLabel, requestApproval, requestSettlement, round2, type PaymentRequestKind } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../common/audit.service.js';
import { isoDate, num } from '../common/assert.js';
import { formatInr } from '../common/money.js';
import { paymentRequestLink } from '../common/links.js';
import { nextCursor, page, pageQuery } from '../common/paging.js';
import { memberNames } from '../common/names.js';
import { hasPermission, projectAccessWhere, type MemberContext } from '../common/request-context.js';
import { getAccessibleProject } from '../common/project-access.js';
import { lockTransactions } from '../common/locks.js';
import { claimDocNumber } from '../common/numbering.js';
import { ApprovalsService } from '../approvals/approvals.service.js';
import { NotificationsService } from '../approvals/notifications.service.js';
import { AttachmentsService } from '../files/attachments.service.js';
import { transactionBody, TransactionsService } from '../transactions/transactions.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { paymentRequestsWorkbook } from './payment-request-export.js';

export const paymentRequestListSchema = paymentRequestQuerySchema.extend(pageQuery.shape);
export type PaymentRequestListQuery = z.output<typeof paymentRequestListSchema>;
const INCLUDE = {
  project: { select: { id: true, name: true } },
  party: { select: { id: true, name: true, type: true, role: { select: { name: true } } } },
  order: { select: { id: true, number: true } },
  workOrder: { select: { id: true, number: true, title: true } },
  boq: { select: { id: true, number: true, title: true } },
  account: { select: { id: true, name: true } },
} as const;
type RequestBody = z.output<typeof paymentRequestSchema>;
const bad = (path: string, message: string) => new BadRequestException({ message, errors: [{ path, message }] });
type Row = Prisma.PaymentRequestGetPayload<{ include: typeof INCLUDE }>;

/**
 * The site asks the office for money: raised by anyone who can enter finance, approved through the
 * 'payment_request' rules, then paid by someone with company finance "edit", which records a payment out (or an
 * expense when there's no party, or it's "Others") from the chosen account.
 */
@Injectable()
export class PaymentRequestsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly approvals: ApprovalsService,
    private readonly notifications: NotificationsService,
    private readonly attachments: AttachmentsService,
    private readonly transactions: TransactionsService,
    private readonly audit: AuditService,
  ) {}

  onModuleInit() {
    this.approvals.register('payment_request', {
      lock: async (docId, tx) => {
        await tx.$queryRaw`SELECT "id" FROM "PaymentRequest" WHERE "id" = ${docId}::uuid FOR UPDATE`;
      },
      onDecided: async ({ docId, status }, tx) => {
        await tx.paymentRequest.update({ where: { id: docId }, data: { status } });
      },
    });
  }

  /** Finance viewers see every request (on projects they can open, and office ones); others only their own. */
  private scope(member: MemberContext): Prisma.PaymentRequestWhereInput {
    const base: Prisma.PaymentRequestWhereInput = {
      companyId: member.companyId,
      deletedAt: null,
      OR: [{ projectId: null }, { project: { deletedAt: null, ...projectAccessWhere(member) } }],
    };
    return hasPermission(member, 'finance', 'view') ? base : { ...base, requestedById: member.id };
  }

  private async toDtos(rows: Row[]) {
    const [names, approvals, codes] = await Promise.all([
      memberNames(this.prisma, rows.map((r) => r.requestedById)),
      this.approvals.latestFor('payment_request', rows.filter((r) => r.status === 'pending').map((r) => r.id)),
      this.prisma.costCode.findMany({ where: { id: { in: rows.map((r) => r.costCodeId).filter(Boolean) as string[] } }, select: { id: true, code: true, name: true } }),
    ]);
    const bills = await this.prisma.transaction.findMany({ where: { id: { in: rows.flatMap((r) => r.billId ?? []) } }, select: { id: true, reference: true, date: true } });
    const bill = new Map(bills.map((b) => [b.id, b]));
    const code = new Map(codes.map((c) => [c.id, c]));
    return rows.map((r) => ({
      id: r.id,
      number: r.number,
      kind: r.kind as PaymentRequestKind,
      /** What it was raised against. */
      source: sourceOf(r, bill),
      /** Agreed to, and paid, are separate questions. */
      approval: requestApproval(r.status),
      settlement: requestSettlement(r.status),
      paymentMode: r.paymentMode,
      account: r.account,
      notes: r.notes,
      amount: num(r.amount)!,
      purpose: r.purpose,
      status: r.status,
      project: r.project,
      party: r.party,
      otherParty: r.otherParty,
      costCode: r.costCodeId ? code.get(r.costCodeId) ?? null : null,
      neededBy: isoDate(r.neededBy),
      requestedById: r.requestedById,
      requestedByName: names.get(r.requestedById) ?? 'Unknown',
      transactionId: r.transactionId,
      paidAt: r.paidAt,
      createdAt: r.createdAt,
      waitingOn: approvals.get(r.id)?.waitingOn ?? null,
    }));
  }

  async list(member: MemberContext, q: PaymentRequestListQuery, res: Response) {
    const where: Prisma.PaymentRequestWhereInput = {
      AND: [
        this.scope(member),
        q.status ? { status: q.status } : {},
        q.kind ? { kind: q.kind } : {},
        q.partyId ? { partyId: q.partyId } : {},
        q.projectId === 'company' ? { projectId: null } : q.projectId ? { projectId: q.projectId } : {},
      ],
    };
    const [rows, sums] = await Promise.all([
      this.prisma.paymentRequest.findMany({ where, include: INCLUDE, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...page(q) }),
      this.prisma.paymentRequest.groupBy({ by: ['status'], where, _sum: { amount: true } }),
    ]);
    const items = await this.toDtos(nextCursor(res, rows, q));
    // Over everything that matches, not just this page.
    const sum = (s: string) => Number(sums.find((x) => x.status === s)?._sum.amount ?? 0);
    return {
      items,
      totals: { pending: sum('pending'), toPay: sum('approved'), paid: sum('paid') },
      ownOnly: !hasPermission(member, 'finance', 'view'),
    };
  }

  /** Excel sheet of a project's requests the member may see. */
  async workbook(member: MemberContext, projectId: string, q: Pick<PaymentRequestListQuery, 'status' | 'kind' | 'partyId'>) {
    const rows = await this.prisma.paymentRequest.findMany({
      where: { AND: [this.scope(member), { projectId }, q.status ? { status: q.status } : {}, q.kind ? { kind: q.kind } : {}, q.partyId ? { partyId: q.partyId } : {}] },
      include: INCLUDE,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return paymentRequestsWorkbook(await this.toDtos(rows));
  }

  async detail(member: MemberContext, requestId: string, projectId?: string) {
    const row = await this.find(member, requestId, projectId);
    const [dto] = await this.toDtos([row]);
    const files = await this.attachments.listFor('payment_request', [row.id]);
    // For whoever pays: what the bill has left now, which may be less than when this was asked for.
    const billDue = row.billId && row.status !== 'paid' ? await this.transactions.billDue(this.prisma, row.billId) : null;
    return { ...dto, billDue, attachments: files.get(row.id) ?? [] };
  }

  async create(member: MemberContext, body: RequestBody) {
    // A request for the office needs company finance; for a project, that project.
    if (!(body.projectId ? hasPermission(member, 'project', 'view') : hasPermission(member, 'companyFinance', 'create'))) {
      throw new ForbiddenException('Payment requests must be raised from an accessible project');
    }
    if (body.projectId) await getAccessibleProject(this.prisma, member, body.projectId);
    await this.assertRefs(member, body);
    await this.assertSource(member, body);
    const { attachmentIds, ...rest } = body;
    const id = await this.prisma.$transaction(async (tx) => {
      const data = { ...rest, number: await claimDocNumber(tx, member.companyId, 'PR', body.number) };
      if (body.billId) await this.assertLeftOnBill(tx, body.billId, body.amount);
      const req = await tx.paymentRequest.create({ data: { ...data, companyId: member.companyId, requestedById: member.id } });
      await this.attachments.claim(attachmentIds, { companyId: member.companyId, projectId: body.projectId, userId: member.userId }, { type: 'payment_request', id: req.id }, tx);
      const status = await this.approvals.submit(
        {
          companyId: member.companyId,
          docType: 'payment_request',
          docId: req.id,
          projectId: body.projectId,
          title: `Payment request ${data.number} ${formatInr(body.amount)} · ${body.purpose.slice(0, 60)}`,
          amount: body.amount,
          link: `/c/${member.companyId}/finance/payment-requests?open=${req.id}`,
          requestedBy: member,
        },
        tx,
      );
      if (status === 'approved') await tx.paymentRequest.update({ where: { id: req.id }, data: { status: 'approved' } });
      return req.id;
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'payment_request', entityId: id, action: 'create', changes: rest });
    return this.detail(member, id);
  }

  /** Records the payment from an account; the request must be approved. */
  async pay(member: MemberContext, requestId: string, body: z.output<typeof markPaidSchema>) {
    const req = await this.find(member, requestId);
    if (req.status !== 'approved') {
      throw new BadRequestException(req.status === 'paid' ? 'This request is already paid' : 'Only approved requests can be paid');
    }
    const tx = transactionBody({
      type: req.partyId ? 'payment_out' : 'expense',
      date: body.date,
      partyId: req.partyId,
      otherParty: req.otherParty,
      costCodeId: req.costCodeId,
      accountId: body.accountId,
      paymentMode: body.paymentMode,
      reference: body.reference,
      chequeDate: body.chequeDate,
      notes: req.purpose,
      amount: Number(req.amount),
      // An advance on wages is salary, not petty cash. Only staff and worker parties carry either.
      staffPaymentType: req.kind === 'labour_advance' ? 'salary' : null,
    });
    await this.prisma.$transaction(async (t) => {
      // Guard against paying twice when two people click at once.
      const claimed = await t.paymentRequest.updateMany({ where: { id: requestId, status: 'approved' }, data: { status: 'paid', paidAt: new Date() } });
      if (!claimed.count) throw new BadRequestException('This request is already paid');
      // A request raised from a purchase bill settles that bill, up to what is still due on it.
      if (req.billId && tx.type === 'payment_out') {
        const due = await this.transactions.billDue(t, req.billId);
        if (due > 0) tx.settlements = [{ billId: req.billId, amount: Math.min(due, Number(req.amount)) }];
      }
      const transactionId = await this.transactions.create(member, req.projectId, tx, { preApproved: true, tx: t });
      await t.paymentRequest.update({ where: { id: requestId }, data: { transactionId } });
    });
    await this.notifications.notify(member.companyId, [req.requestedById], {
      type: 'payment_request_paid',
      title: `Paid: ${formatInr(Number(req.amount))} · ${req.purpose.slice(0, 60)}`,
      link: paymentRequestLink(member.companyId, req.projectId, requestId),
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'payment_request', entityId: requestId, action: 'pay', changes: body });
    return this.detail(member, requestId);
  }

  /** The requester may withdraw a request that isn't paid; company finance "delete" may remove any unpaid one. */
  async remove(member: MemberContext, requestId: string, projectId?: string) {
    const req = await this.find(member, requestId, projectId);
    if (req.status === 'paid') throw new BadRequestException('A paid request can’t be deleted; delete its payment in Transactions instead');
    if (req.requestedById !== member.id && !hasPermission(member, 'companyFinance', 'delete')) {
      throw new ForbiddenException('Only the person who raised this request can withdraw it');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.paymentRequest.update({ where: { id: requestId }, data: { deletedAt: new Date() } });
      await this.approvals.cancel('payment_request', requestId, tx);
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'payment_request', entityId: requestId, action: 'delete' });
  }

  private async find(member: MemberContext, requestId: string, projectId?: string) {
    const row = await this.prisma.paymentRequest.findFirst({ where: { AND: [this.scope(member), { id: requestId }, projectId ? { projectId } : {}] }, include: INCLUDE });
    if (!row) throw new NotFoundException('Payment request not found');
    return row;
  }

  /** Run with the request about to be saved: everything asked for on a bill, and paid on it, fits in what is due. */
  private async assertLeftOnBill(tx: Prisma.TransactionClient, billId: string, amount: number) {
    await lockTransactions(tx, [billId]);
    const due = await this.transactions.billDue(tx, billId);
    const requested = (await this.transactions.requested(tx, [billId])).get(billId) ?? 0;
    const left = Math.max(0, round2(due - requested));
    if (amount > left) throw bad('amount', requested ? `Only ${formatInr(left)} is left to ask for: ${formatInr(due)} is due and ${formatInr(requested)} is already requested` : `Only ${formatInr(left)} is due on this bill`);
  }

  /** The document the request is raised against is this party's, on this project, and still running. */
  private async assertSource(member: MemberContext, body: RequestBody) {
    const companyId = member.companyId;
    const project = body.projectId ? { projectId: body.projectId } : {};
    if (body.billId && !(await this.prisma.transaction.count({ where: { id: body.billId, companyId, type: 'purchase', deletedAt: null, approvalStatus: { not: 'rejected' }, partyId: body.partyId, ...project } }))) {
      throw bad('billId', 'Pick a purchase bill of this party');
    }
    if (body.orderId && !(await this.prisma.purchaseOrder.count({ where: { id: body.orderId, companyId, status: 'open', approvalStatus: 'approved', vendorId: body.partyId!, ...project } }))) {
      throw bad('orderId', 'Pick an open, approved purchase order of this party');
    }
    if (body.workOrderId && !(await this.prisma.workOrder.count({ where: { id: body.workOrderId, companyId, status: 'open', approvalStatus: 'approved', partyId: body.partyId!, ...project } }))) {
      throw bad('workOrderId', 'Pick an open, approved work order of this party');
    }
    if (body.boqId && !(await this.prisma.boq.count({ where: { id: body.boqId, companyId, deletedAt: null, ...project } }))) throw bad('boqId', 'Pick a BOQ of this project');
  }

  private async assertRefs(member: MemberContext, body: RequestBody) {
    const { partyId, costCodeId, accountId } = body;
    if (partyId) {
      const party = await this.prisma.party.findFirst({ where: { id: partyId, companyId: member.companyId, deletedAt: null }, select: { type: true } });
      if (!party) throw bad('partyId', 'Pick a valid party');
      const types = PAYMENT_REQUEST_PARTY_TYPES[body.kind];
      if (types && !types.includes(party.type)) throw bad('partyId', `Pick a ${types.map((type) => partyTypeLabel({ type }).toLowerCase()).join(' or ')}`);
    }
    if (accountId) {
      const account = await this.prisma.account.findFirst({ where: { id: accountId, companyId: member.companyId, deletedAt: null }, select: { type: true } });
      if (!account) throw bad('accountId', 'Pick a valid account');
      if (BANK_MODES.includes(body.paymentMode ?? '') && account.type !== 'bank') throw bad('accountId', 'Pick a bank account for a bank transfer or cheque');
    }
    if (costCodeId && !(await this.prisma.costCode.count({ where: { id: costCodeId, companyId: member.companyId, deletedAt: null } }))) {
      throw bad('costCodeId', 'Pick a valid cost code');
    }
  }
}

/** The document behind a request, with what to call it. */
function sourceOf(r: Row, bills: Map<string, { id: string; reference: string | null; date: Date }>) {
  if (r.billId) return { type: 'bill' as const, id: r.billId, label: bills.get(r.billId)?.reference ?? `Bill of ${isoDate(bills.get(r.billId)?.date ?? null) ?? 'this party'}` };
  if (r.order) return { type: 'order' as const, id: r.order.id, label: r.order.number };
  if (r.workOrder) return { type: 'work_order' as const, id: r.workOrder.id, label: `${r.workOrder.number} ${r.workOrder.title}` };
  if (r.boq) return { type: 'boq' as const, id: r.boq.id, label: `${r.boq.number} ${r.boq.title}` };
  return null;
}
