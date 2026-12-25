import { BadRequestException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import {
  billPaymentStatus,
  computeTransactionTotals,
  partyDisplayName,
  round2,
  GST_TYPES,
  ITEMISED_TYPES,
  MATERIAL_TRANSACTION_TYPES,
  NUMBERED_TYPES,
  STAFF_PARTY_TYPES,
  TRANSACTION_TYPE_LABELS,
  type PartyType,
} from '@offsite/shared';
import type { z } from 'zod';
import type { transactionSchema } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { claimVersion } from '../common/unit-of-work.js';
import { AuditService } from '../common/audit.service.js';
import { isoDate, num } from '../common/assert.js';
import { userNames } from '../common/names.js';
import { lockStock, lockTransactions } from '../common/locks.js';
import { claimPaymentNumber } from '../common/numbering.js';
import { hasPermission, type MemberContext } from '../common/request-context.js';
import { AttachmentsService } from '../files/attachments.service.js';
import { ApprovalsService } from '../approvals/approvals.service.js';
import { NotificationsService } from '../approvals/notifications.service.js';
import { formatInr } from '../common/money.js';
import { seenBy } from '../common/own-transactions.js';
import type { Prisma } from '../generated/prisma/client.js';

export type TransactionBody = z.output<typeof transactionSchema>;
export const TRANSACTION_INCLUDE = {
  party: { select: { id: true, name: true, type: true, memberId: true, role: { select: { name: true } } } },
  /** Paid out of this staff/worker party's petty cash. */
  chargedTo: { select: { id: true, name: true, type: true } },
  items: true,
  account: { select: { id: true, name: true } },
  project: { select: { id: true, name: true } },
  /** Payment out: the bills it settles. */
  settles: { select: { billId: true, amount: true, bill: { select: { reference: true, date: true, total: true, deletedAt: true } } } },
  /** Purchase bill: the payments settling it. */
  settledBy: {
    select: { amount: true, payment: { select: { id: true, date: true, reference: true, paymentMode: true, approvalStatus: true, deletedAt: true } } },
  },
} satisfies Prisma.TransactionInclude;
export type TransactionRow = Prisma.TransactionGetPayload<{ include: typeof TRANSACTION_INCLUDE }>;
type Tx = Prisma.TransactionClient;
type Settlement = { billId: string; amount: number };
const badField = (path: string, message: string) => new BadRequestException({ message, errors: [{ path, message }] });

/**
 * Writes transactions for both the project Transactions tab and company Finance (projectId null = office entry).
 * Every save goes through approval: with no matching rule the entry is approved at once; otherwise it stays
 * "pending" and doesn't count in balances until approved.
 */
@Injectable()
export class TransactionsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly attachments: AttachmentsService,
    private readonly approvals: ApprovalsService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    this.approvals.register('transaction', {
      lock: async (docId, tx) => {
        const t = await tx.transaction.findUnique({ where: { id: docId }, select: { type: true, projectId: true } });
        if (t?.projectId && (t.type === 'purchase' || t.type === 'material_return')) await lockStock(tx, t.projectId);
        await lockTransactions(tx, [docId]);
      },
      onDecided: async ({ docId, status }, tx) => {
        const t = await tx.transaction.update({ where: { id: docId }, data: { approvalStatus: status, version: { increment: 1 } }, select: { type: true } });
        if (status === 'rejected') await this.releaseRejected(tx, docId, t.type);
      },
    });
  }

  /**
   * A rejected entry lets go of what it held:
   * - purchase bill: goods it received stay in stock as an ordinary receipt waiting to be billed, payments made against
   *   it become advances, and the labour days it covered can be billed again;
   * - material return: the goods go back into stock;
   * - payment for a payment request: the request is waiting to be paid again.
   */
  private async releaseRejected(tx: Tx, id: string, type: string) {
    if (type === 'purchase') {
      await tx.materialEntryLine.updateMany({ where: { billedById: id }, data: { billedById: null } });
      await tx.materialEntry.updateMany({ where: { billId: id, deletedAt: null }, data: { billId: null } });
      await tx.billSettlement.deleteMany({ where: { billId: id } });
      await tx.paymentRequest.updateMany({ where: { billId: id }, data: { billId: null } });
      const labour = await tx.labourSettlement.findMany({ where: { transactionId: id }, select: { id: true } });
      if (labour.length) await tx.attendance.updateMany({ where: { settlementId: { in: labour.map((x) => x.id) } }, data: { settlementId: null } });
    }
    if (type === 'material_return') await tx.materialEntry.updateMany({ where: { transactionId: id, deletedAt: null }, data: { deletedAt: new Date() } });
    await this.reopenPaymentRequest(tx, id);
  }

  private async reopenPaymentRequest(tx: Tx, transactionId: string) {
    await tx.paymentRequest.updateMany({ where: { transactionId }, data: { status: 'approved', transactionId: null, paidAt: null } });
  }

  toDto(t: TransactionRow, names: Map<string, string>) {
    return {
      id: t.id,
      version: t.version,
      type: t.type,
      /** Payments in and out: the payment number. */
      number: t.number,
      date: isoDate(t.date),
      project: t.project,
      party: t.party,
      /** "Others": people not kept as parties. */
      otherParty: t.otherParty,
      account: t.account,
      costCodeId: t.costCodeId,
      paymentMode: t.paymentMode,
      reference: t.reference,
      notes: t.notes,
      subtotal: num(t.subtotal)!,
      gstRate: num(t.gstRate)!,
      cgst: num(t.cgst)!,
      sgst: num(t.sgst)!,
      total: num(t.total)!,
      approvalStatus: t.approvalStatus,
      /** Made in the Material section (material purchase, return or transfer); changed only there. */
      isMaterial: (MATERIAL_TRANSACTION_TYPES as readonly string[]).includes(t.type) || t.items.some((i) => i.materialId),
      extras: (t.extras ?? null) as { charges: number; discount: number; deduction: number; roundOff: number; paidAmount?: number } | null,
      items: [...t.items]
        .sort((a, b) => a.sort - b.sort)
        .map((i) => ({
          id: i.id,
          description: i.description,
          quantity: num(i.quantity)!,
          unit: i.unit,
          rate: num(i.rate)!,
          amount: num(i.amount)!,
          materialId: i.materialId,
          gstRate: num(i.gstRate)!,
          discount: num(i.discount)!,
          receivedLineId: i.receivedLineId,
        })),
      staffPaymentType: t.staffPaymentType,
      /** Paid out of this staff/worker party's petty cash (no company account moved). */
      chargedTo: t.chargedTo,
      /** Purchase bill: what is paid against it (approved payments) and what is still due. */
      billPayment: t.type === 'purchase' ? this.billPayment(t) : null,
      /** Payment out: the bills it settles. */
      settles: t.type === 'payment_out'
        ? t.settles
            .filter((x) => !x.bill.deletedAt)
            .map((x) => ({ billId: x.billId, reference: x.bill.reference, date: isoDate(x.bill.date), billTotal: num(x.bill.total)!, amount: num(x.amount)! }))
        : [],
      createdById: t.createdById,
      createdByName: t.createdById ? names.get(t.createdById) ?? null : null,
      createdAt: t.createdAt,
    };
  }

  private billPayment(t: TransactionRow) {
    const live = t.settledBy.filter((x) => !x.payment.deletedAt);
    const settled = round2(live.filter((x) => x.payment.approvalStatus === 'approved').reduce((s, x) => s + num(x.amount)!, 0));
    const total = num(t.total)!;
    return {
      settled,
      balanceDue: Math.max(0, round2(total - settled)),
      status: billPaymentStatus(total, settled),
      payments: live
        .map((x) => ({
          id: x.payment.id,
          date: isoDate(x.payment.date),
          reference: x.payment.reference,
          paymentMode: x.payment.paymentMode,
          approvalStatus: x.payment.approvalStatus,
          amount: num(x.amount)!,
        }))
        .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '')),
    };
  }

  /**
   * Purchase bills of a party with something left to settle, oldest first. "settled" here counts pending payments
   * too, so the same amount isn't promised twice; a payment being edited is left out.
   */
  async openBills(where: Prisma.TransactionWhereInput, partyId: string, excludePaymentId?: string) {
    const bills = await this.prisma.transaction.findMany({
      where: { AND: [where, { partyId, type: 'purchase', deletedAt: null, approvalStatus: { not: 'rejected' } }] },
      select: { id: true, date: true, reference: true, total: true, approvalStatus: true, project: { select: { id: true, name: true } }, items: { select: { materialId: true } } },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    });
    const reserved = await this.reserved(this.prisma, bills.map((b) => b.id), excludePaymentId);
    return bills
      .map((b) => {
        const total = num(b.total)!;
        const settled = reserved.get(b.id) ?? 0;
        return {
          id: b.id,
          date: isoDate(b.date),
          reference: b.reference,
          project: b.project,
          isMaterial: b.items.some((i) => i.materialId),
          approvalStatus: b.approvalStatus,
          total,
          settled,
          balanceDue: Math.max(0, round2(total - settled)),
        };
      })
      .filter((b) => b.balanceDue > 0);
  }

  /** Per bill: the amount settled by payments that aren't deleted or rejected. */
  private async reserved(tx: Tx, billIds: string[], excludePaymentId?: string) {
    if (!billIds.length) return new Map<string, number>();
    const rows = await tx.billSettlement.groupBy({
      by: ['billId'],
      where: {
        billId: { in: billIds },
        payment: { deletedAt: null, approvalStatus: { not: 'rejected' } },
        ...(excludePaymentId ? { paymentId: { not: excludePaymentId } } : {}),
      },
      _sum: { amount: true },
    });
    return new Map(rows.map((r) => [r.billId, round2(Number(r._sum.amount ?? 0))]));
  }

  /** What a bill still has to be settled, for a new payment. */
  async billDue(tx: Tx, billId: string) {
    const bill = await tx.transaction.findUnique({ where: { id: billId }, select: { total: true, deletedAt: true, approvalStatus: true } });
    if (!bill || bill.deletedAt || bill.approvalStatus === 'rejected') return 0;
    const settled = (await this.reserved(tx, [billId])).get(billId) ?? 0;
    return Math.max(0, round2(num(bill.total)! - settled));
  }

  /** Replaces the bills a payment out settles, after checking each is a live bill of the party with enough left. */
  private async writeSettlements(tx: Tx, member: MemberContext, payment: { id: string; projectId: string | null; partyId: string | null }, settlements: Settlement[]) {
    await tx.billSettlement.deleteMany({ where: { paymentId: payment.id } });
    if (!settlements.length) return;
    // Two payments, or a payment and an edit of the bill, are checked one after the other.
    await lockTransactions(tx, settlements.map((x) => x.billId));
    const bills = await tx.transaction.findMany({
      where: { id: { in: settlements.map((x) => x.billId) }, companyId: member.companyId, type: 'purchase', deletedAt: null },
      select: { id: true, partyId: true, projectId: true, total: true, approvalStatus: true },
    });
    const byId = new Map(bills.map((b) => [b.id, b]));
    const reserved = await this.reserved(tx, bills.map((b) => b.id), payment.id);
    settlements.forEach((x, i) => {
      const b = byId.get(x.billId);
      if (!b || b.approvalStatus === 'rejected' || b.partyId !== payment.partyId || (payment.projectId && b.projectId !== payment.projectId)) {
        throw badField(`settlements.${i}.billId`, 'Pick an open purchase bill of this party');
      }
      const due = round2(num(b.total)! - (reserved.get(b.id) ?? 0));
      if (round2(x.amount) > due) throw badField(`settlements.${i}.amount`, `Only ${formatInr(Math.max(0, due))} is left to settle on this bill`);
    });
    await tx.billSettlement.createMany({ data: settlements.map((x) => ({ paymentId: payment.id, billId: x.billId, amount: x.amount })) });
  }

  async detail(member: MemberContext, where: Prisma.TransactionWhereInput) {
    const t = await this.prisma.transaction.findFirst({ where, include: TRANSACTION_INCLUDE });
    if (!t) throw new NotFoundException('Transaction not found');
    const [names, files, approval, receipts] = await Promise.all([
      userNames(this.prisma, [t.createdById]),
      this.attachments.listFor('transaction', [t.id]),
      this.approvals.latestFor('transaction', [t.id]),
      this.receipts(t),
    ]);
    return { ...this.toDto(t, names), ...seenBy(member, t), attachments: files.get(t.id) ?? [], approval: approval.get(t.id) ?? null, receipts };
  }

  /**
   * A material purchase bill: the receipts (GRNs) its items were received on, with the delivery challan and the
   * photos taken on site. Receipts the bill made itself (items added straight to it) are left out.
   */
  private async receipts(t: TransactionRow) {
    const lineIds = t.items.map((i) => i.receivedLineId).filter((id): id is string => !!id);
    if (t.type !== 'purchase' || !lineIds.length) return [];
    const entries = await this.prisma.materialEntry.findMany({
      where: { companyId: t.companyId, type: 'received', deletedAt: null, lines: { some: { id: { in: lineIds } } }, OR: [{ billId: null }, { billId: { not: t.id } }] },
      select: { id: true, number: true, date: true, deliveryChallan: true, vehicleNo: true, eWayBillNo: true, createdById: true },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    });
    const [files, names] = await Promise.all([
      this.attachments.listFor('material_entry', entries.map((e) => e.id)),
      userNames(this.prisma, entries.map((e) => e.createdById)),
    ]);
    return entries.map((e) => ({
      id: e.id,
      grn: e.number,
      date: isoDate(e.date),
      deliveryChallan: e.deliveryChallan,
      vehicleNo: e.vehicleNo,
      eWayBillNo: e.eWayBillNo,
      receivedBy: names.get(e.createdById) ?? null,
      attachments: files.get(e.id) ?? [],
    }));
  }

  /**
   * @param opts.preApproved skip the approval check, for entries made from something already approved
   *   (a paid payment request, a payroll run, a labour contractor settlement).
   */
  async create(member: MemberContext, projectId: string | null, body: TransactionBody, opts: { preApproved?: boolean; tx?: Prisma.TransactionClient } = {}) {
    body = { ...body, staffPaymentType: staffPaymentType(body, await this.assertRefs(member, body)) };
    const totals = computeTransactionTotals(body);
    const write = async (tx: Prisma.TransactionClient) => {
      const t = await tx.transaction.create({
        data: {
          companyId: member.companyId,
          projectId,
          number: NUMBERED_TYPES.includes(body.type) ? await claimPaymentNumber(tx, member.companyId, body.number) : null,
          ...this.fields(body, totals),
          createdById: member.userId,
          items: { create: this.items(body, totals) },
        },
      });
      await this.linkParty(tx, projectId, body.partyId);
      if (body.type === 'payment_out') await this.writeSettlements(tx, member, { id: t.id, projectId, partyId: body.partyId }, body.settlements);
      await this.attachments.claim(body.attachmentIds, { companyId: member.companyId, projectId, userId: member.userId }, { type: 'transaction', id: t.id }, tx);
      if (!opts.preApproved) await this.submit(tx, member, t.id, projectId, body, totals.total);
      return t.id;
    };
    const id = opts.tx ? await write(opts.tx) : await this.prisma.$transaction(write);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'transaction', entityId: id, action: 'create', changes: { ...body, ...totals } });
    // Inside an outer transaction the row isn't visible yet: the caller's commit comes first.
    if (!opts.tx) await this.notifyPettyCash(member, id);
    return id;
  }

  async update(member: MemberContext, existing: { id: string; type: string; projectId: string | null; number: string | null }, body: TransactionBody) {
    if (existing.type !== body.type) throw new BadRequestException('The type of a transaction can’t be changed');
    body = { ...body, staffPaymentType: staffPaymentType(body, await this.assertRefs(member, body)) };
    const totals = computeTransactionTotals(body);
    const transactionId = existing.id;
    const projectId = existing.projectId;
    await this.prisma.$transaction(async (tx) => {
      // Left empty, the payment keeps the number it has.
      const renumber = NUMBERED_TYPES.includes(body.type) && (!existing.number || (!!body.number && body.number !== existing.number));
      const number = renumber ? { number: await claimPaymentNumber(tx, member.companyId, body.number, transactionId) } : {};
      await lockTransactions(tx, [transactionId, ...body.settlements.map((x) => x.billId)]);
      await claimVersion(tx, 'transaction', transactionId);
      await this.assertEditable(tx, transactionId, body, totals.total);
      await tx.transactionItem.deleteMany({ where: { transactionId } });
      await tx.transaction.update({ where: { id: transactionId }, data: { ...this.fields(body, totals), ...number, items: { create: this.items(body, totals) } } });
      await this.linkParty(tx, projectId, body.partyId);
      await this.writeSettlements(tx, member, { id: transactionId, projectId, partyId: body.partyId }, body.type === 'payment_out' ? body.settlements : []);
      // attachmentIds is the full list to keep: drop the others, claim the new ones.
      const current = await tx.fileObject.findMany({ where: { ownerType: 'transaction', ownerId: transactionId, deletedAt: null }, select: { id: true } });
      const keep = new Set(body.attachmentIds);
      const dropped = current.filter((f) => !keep.has(f.id)).map((f) => f.id);
      if (dropped.length) await tx.fileObject.updateMany({ where: { id: { in: dropped } }, data: { deletedAt: new Date() } });
      const known = new Set(current.map((f) => f.id));
      await this.attachments.claim(
        body.attachmentIds.filter((id) => !known.has(id)),
        { companyId: member.companyId, projectId, userId: member.userId },
        { type: 'transaction', id: transactionId },
        tx,
      );
      // An edited entry goes through approval again.
      await this.submit(tx, member, transactionId, projectId, body, totals.total);
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'transaction', entityId: transactionId, action: 'update', changes: { ...body, ...totals } });
  }

  /** Checks an edit against what already hangs off the entry; run with the entry locked. */
  private async assertEditable(tx: Tx, id: string, body: TransactionBody, total: number) {
    const now = await tx.transaction.findUnique({ where: { id }, select: { partyId: true, deletedAt: true } });
    if (!now || now.deletedAt) throw new NotFoundException('Transaction not found');
    if (await tx.paymentRequest.count({ where: { transactionId: id, deletedAt: null } })) {
      throw new BadRequestException('This paid a payment request. To change it, delete it and pay the request again');
    }
    if (body.type !== 'purchase') return;
    if (await tx.labourSettlement.count({ where: { transactionId: id } })) {
      throw new BadRequestException('This bill was made from labour attendance. To change it, delete it and bill the days again');
    }
    const settled = (await this.reserved(tx, [id])).get(id) ?? 0;
    if (!settled) return;
    if (body.partyId !== now.partyId) throw badField('partyId', `${formatInr(settled)} is already paid against this bill, so its party can’t be changed`);
    if (total < settled) throw badField('items', `${formatInr(settled)} is already paid against this bill, so its total can’t go below that`);
  }

  async remove(member: MemberContext, transactionId: string) {
    await this.prisma.$transaction(async (tx) => {
      await lockTransactions(tx, [transactionId]);
      await this.reopenPaymentRequest(tx, transactionId);
      await tx.paymentRequest.updateMany({ where: { billId: transactionId }, data: { billId: null } });
      await tx.transaction.update({ where: { id: transactionId }, data: { deletedAt: new Date() } });
      await this.approvals.cancel('transaction', transactionId, tx);
      // A deleted payment no longer settles bills; a deleted bill frees the payments set against it (they become advances).
      await tx.billSettlement.deleteMany({ where: { OR: [{ paymentId: transactionId }, { billId: transactionId }] } });
      // A deleted labour bill frees the attendance days it covered, so they can be billed again.
      const settlements = await tx.labourSettlement.findMany({ where: { transactionId }, select: { id: true } });
      if (settlements.length) {
        const ids = settlements.map((x) => x.id);
        await tx.attendance.updateMany({ where: { settlementId: { in: ids } }, data: { settlementId: null } });
        await tx.labourSettlement.deleteMany({ where: { id: { in: ids } } });
      }
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'transaction', entityId: transactionId, action: 'delete' });
  }

  /** Material bills, returns and transfers are changed from the Material section only. */
  async assertNotMaterial(t: { id: string; type: string }) {
    const material =
      (MATERIAL_TRANSACTION_TYPES as readonly string[]).includes(t.type) ||
      (await this.prisma.transactionItem.count({ where: { transactionId: t.id, materialId: { not: null } } })) > 0;
    if (material) throw new BadRequestException('This entry was made in the Material section; change or delete it there');
  }

  /** Starts approval for an entry written elsewhere (material bills and returns). */
  async submitForApproval(tx: Prisma.TransactionClient, member: MemberContext, id: string, projectId: string | null, title: string, total: number) {
    const status = await this.approvals.submit(
      {
        companyId: member.companyId,
        docType: 'transaction',
        docId: id,
        projectId,
        title,
        amount: total,
        link: projectId ? `/c/${member.companyId}/p/${projectId}/transaction?open=${id}` : `/c/${member.companyId}/finance/transactions?open=${id}`,
        requestedBy: member,
      },
      tx,
    );
    await tx.transaction.update({ where: { id }, data: { approvalStatus: status } });
  }

  private async submit(tx: Prisma.TransactionClient, member: MemberContext, id: string, projectId: string | null, body: TransactionBody, total: number) {
    const party = body.partyId ? await tx.party.findUnique({ where: { id: body.partyId }, select: { name: true } }) : null;
    const name = partyDisplayName({ party, otherParty: body.otherParty });
    const status = await this.approvals.submit(
      {
        companyId: member.companyId,
        docType: 'transaction',
        docId: id,
        projectId,
        title: `${TRANSACTION_TYPE_LABELS[body.type]} ${formatInr(total)}${name ? ` · ${name}` : ''}`,
        amount: total,
        link: projectId ? `/c/${member.companyId}/p/${projectId}/transaction?open=${id}` : `/c/${member.companyId}/finance/transactions?open=${id}`,
        requestedBy: member,
      },
      tx,
    );
    await tx.transaction.update({ where: { id }, data: { approvalStatus: status } });
  }

  /**
   * Petty cash notifications, after the entry is saved:
   * - money given to a staff/worker party linked to a login: that person is told;
   * - money spent out of someone's petty cash: admins are told (and the holder, when someone else entered it).
   * Never throws.
   */
  private async notifyPettyCash(member: MemberContext, id: string) {
    try {
      const t = await this.prisma.transaction.findUnique({
        where: { id },
        select: {
          type: true,
          total: true,
          notes: true,
          approvalStatus: true,
          staffPaymentType: true,
          otherParty: true,
          project: { select: { name: true } },
          party: { select: { name: true, memberId: true } },
          chargedTo: { select: { name: true, memberId: true } },
        },
      });
      if (!t) return;
      const by = (await userNames(this.prisma, [member.userId])).get(member.userId) ?? 'Someone';
      const where = t.project?.name ?? 'Office';
      const pending = t.approvalStatus === 'pending' ? ' (awaiting approval)' : '';
      const amount = formatInr(num(t.total)!);
      const link = `/c/${member.companyId}/finance/my-petty-cash`;

      if (t.type === 'payment_out' && t.staffPaymentType === 'petty_cash' && t.party?.memberId && t.party.memberId !== member.id) {
        await this.notifications.notify(member.companyId, [t.party.memberId], {
          type: 'petty_cash_given',
          title: `${amount} petty cash given to you${pending}`,
          body: `From ${by} · ${where}${t.notes ? ` · ${t.notes}` : ''}`,
          link,
        });
      }
      if (t.chargedTo) {
        const what = t.type === 'payment_out' ? `paid ${partyDisplayName(t) ?? 'someone'}` : 'spent';
        const admins = (await this.notifications.admins(member.companyId)).filter((m) => m !== member.id && m !== t.chargedTo!.memberId);
        await this.notifications.notify(member.companyId, admins, {
          type: 'petty_cash_spent',
          title: `${t.chargedTo.name} ${what} ${amount} from petty cash${pending}`,
          body: `${TRANSACTION_TYPE_LABELS[t.type]} · ${where}${t.notes ? ` · ${t.notes}` : ''}`,
          link: `/c/${member.companyId}/finance/transactions?open=${id}`,
        });
        if (t.chargedTo.memberId && t.chargedTo.memberId !== member.id) {
          await this.notifications.notify(member.companyId, [t.chargedTo.memberId], {
            type: 'petty_cash_spent',
            title: `${amount} charged to your petty cash${pending}`,
            body: `${TRANSACTION_TYPE_LABELS[t.type]} entered by ${by} · ${where}`,
            link,
          });
        }
      }
    } catch {
      // A failed notification must not fail the save.
    }
  }

  private async linkParty(tx: Prisma.TransactionClient, projectId: string | null, partyId: string | null) {
    if (!projectId || !partyId) return;
    await tx.projectParty.upsert({ where: { projectId_partyId: { projectId, partyId } }, create: { projectId, partyId }, update: {} });
  }

  private fields(body: TransactionBody, totals: ReturnType<typeof computeTransactionTotals>) {
    return {
      type: body.type,
      date: body.date,
      partyId: body.partyId,
      otherParty: body.otherParty,
      costCodeId: body.costCodeId,
      accountId: body.accountId,
      staffPaymentType: body.staffPaymentType,
      chargedToPartyId: body.chargedToPartyId,
      // Paid out of someone's petty cash: no company bank or cash account moves.
      ...(body.chargedToPartyId ? { accountId: null } : {}),
      paymentMode: body.paymentMode,
      reference: body.reference,
      notes: body.notes,
      gstRate: GST_TYPES.includes(body.type) ? body.gstRate : 0,
      subtotal: totals.subtotal,
      cgst: totals.cgst,
      sgst: totals.sgst,
      total: totals.total,
    };
  }

  private items(body: TransactionBody, totals: ReturnType<typeof computeTransactionTotals>) {
    if (!ITEMISED_TYPES.includes(body.type)) return [];
    return body.items.map((i, idx) => ({ description: i.description, quantity: i.quantity, unit: i.unit, rate: i.rate, amount: totals.items[idx].amount, sort: idx }));
  }

  /** Checks the party, cost code and account; returns the party's type. */
  private async assertRefs(member: MemberContext, body: TransactionBody): Promise<PartyType | null> {
    const bad = badField;
    const party = body.partyId ? await this.prisma.party.findFirst({ where: { id: body.partyId, companyId: member.companyId, deletedAt: null }, select: { type: true } }) : null;
    if (body.partyId && !party) throw bad('partyId', 'Pick a valid party');
    if (body.costCodeId && !(await this.prisma.costCode.count({ where: { id: body.costCodeId, companyId: member.companyId, deletedAt: null } }))) {
      throw bad('costCodeId', 'Pick a valid cost code');
    }
    if (body.accountId && !(await this.prisma.account.count({ where: { id: body.accountId, companyId: member.companyId, deletedAt: null } }))) {
      throw bad('accountId', 'Pick a valid account');
    }
    if (body.chargedToPartyId) {
      const holder = await this.prisma.party.findFirst({
        where: { id: body.chargedToPartyId, companyId: member.companyId, deletedAt: null },
        select: { type: true, memberId: true },
      });
      if (!holder || !STAFF_PARTY_TYPES.includes(holder.type)) throw bad('chargedToPartyId', 'Pick a staff member or worker who holds petty cash');
      // Someone who can't see Finance may only spend their own petty cash.
      if (!hasPermission(member, 'finance', 'view') && holder.memberId !== member.id) throw bad('chargedToPartyId', 'You can only spend your own petty cash');
    }
    return party?.type ?? null;
  }
}


/** Payments in and out with a staff or worker party are petty cash (the default) or salary; nothing else carries the type. */
function staffPaymentType(body: TransactionBody, partyType: PartyType | null) {
  if ((body.type !== 'payment_out' && body.type !== 'payment_in') || !partyType || !STAFF_PARTY_TYPES.includes(partyType)) return null;
  return body.staffPaymentType ?? 'petty_cash';
}
