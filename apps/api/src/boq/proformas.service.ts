import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { computeTransactionTotals, type BoqInvoiceDetail, type ProformaBody, type ProformaKind, type ProformaRow, type ProformaStatus } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../common/audit.service.js';
import { isoDate } from '../common/assert.js';
import { resolveInterState } from '../common/gst.js';
import { lockKey } from '../common/locks.js';
import { claimDocNumber } from '../common/numbering.js';
import { financeProjectWhere } from '../common/project-access.js';
import { hasPermission, type MemberContext } from '../common/request-context.js';
import { claimVersion } from '../common/unit-of-work.js';
import { fieldError } from '../materials/common.js';
import { transactionBody, TransactionsService } from '../transactions/transactions.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { BillingService } from './billing.service.js';

type Filters = { status?: ProformaStatus; clientId?: string; projectId?: string };

/**
 * Proforma invoices of a project, whether made from a BOQ or typed line by line. None of them counts in a balance or a GST
 * figure until it is converted into a sales invoice, which can happen once; deleting that invoice opens it again.
 */
@Injectable()
export class ProformasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly transactions: TransactionsService,
    private readonly audit: AuditService,
  ) {}

  /** Finance viewers see them all on projects they can open; others who enter money see the ones they made. */
  private scope(member: MemberContext): Prisma.ProformaInvoiceWhereInput {
    const base: Prisma.ProformaInvoiceWhereInput = { companyId: member.companyId, deletedAt: null, project: financeProjectWhere(member) };
    if (hasPermission(member, 'finance', 'view')) return base;
    if (hasPermission(member, 'finance', 'create')) return { ...base, createdById: member.userId };
    throw new ForbiddenException("Your role doesn't allow this action");
  }

  list(member: MemberContext, q: Filters) {
    return this.rows({ AND: [this.scope(member), q] });
  }

  async rows(where: Prisma.ProformaInvoiceWhereInput): Promise<ProformaRow[]> {
    const rows = await this.prisma.proformaInvoice.findMany({
      where,
      include: { client: { select: { id: true, name: true } }, project: { select: { id: true, name: true } }, boq: { select: { id: true, number: true, deletedAt: true } } },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      take: 500,
    });
    const invoices = await this.prisma.transaction.findMany({ where: { id: { in: rows.flatMap((p) => p.invoiceId ?? []) } }, select: { id: true, reference: true } });
    const invoiceNumber = new Map(invoices.map((t) => [t.id, t.reference]));
    return rows.map((p) => ({
      id: p.id,
      version: p.version,
      number: p.number,
      kind: (p.body as { kind: ProformaKind }).kind,
      date: isoDate(p.date)!,
      status: p.status as ProformaStatus,
      subtotal: Number(p.subtotal),
      total: Number(p.total),
      invoiceId: p.invoiceId,
      invoiceNumber: p.invoiceId ? invoiceNumber.get(p.invoiceId) ?? null : null,
      client: p.client,
      project: p.project,
      boq: p.boq && !p.boq.deletedAt ? { id: p.boq.id, number: p.boq.number } : null,
    }));
  }

  private async find(member: MemberContext, projectId: string, id: string) {
    const p = await this.prisma.proformaInvoice.findFirst({ where: { AND: [this.scope(member), { id, projectId }] } });
    if (!p) throw new NotFoundException('Proforma invoice not found');
    return p;
  }

  async detail(member: MemberContext, projectId: string, id: string) {
    const p = await this.find(member, projectId, id);
    const invoice = p.invoiceId ? await this.prisma.transaction.findUnique({ where: { id: p.invoiceId }, select: { reference: true } }) : null;
    return { id: p.id, version: p.version, status: p.status, boqId: p.boqId, invoiceId: p.invoiceId, invoiceNumber: invoice?.reference ?? null, ...(p.detail as object) };
  }

  /** Saves one typed line by line, new or changed while it is open. */
  async save(member: MemberContext, projectId: string, body: ProformaBody, id?: string) {
    const existing = id ? await this.open(member, projectId, id, 'changed') : null;
    if (existing?.boqId) throw new BadRequestException('This proforma was made from a BOQ; change it there');
    const client = await this.prisma.party.findFirst({ where: { id: body.clientId, companyId: member.companyId, deletedAt: null }, select: { name: true, gstin: true, address: true } });
    if (!client) throw fieldError('clientId', 'Pick a valid client');
    const interState = await resolveInterState(this.prisma, member.companyId, body.clientId, body.interState);
    // Worked out as the invoice will be, so converting changes nothing.
    const totals = computeTransactionTotals({ type: 'sales_invoice', items: body.items, gstRate: body.gstRate, interState });
    if (totals.total <= 0) throw fieldError('items', 'Enter the rate of at least one item');
    const number = existing && (!body.number || body.number === existing.number) ? existing.number : await claimDocNumber(this.prisma, member.companyId, 'PI', body.number);
    const lines: BoqInvoiceDetail['lines'] = body.items.map((i, k) => ({
      boqItemId: null, milestoneId: null, description: i.description, code: null, hsn: null, unit: i.unit, rate: i.rate, discount: 0, gstRate: body.gstRate, boqQty: null, previousQty: null, quantity: i.quantity,
      cumulativeQty: null, amount: totals.items[k].amount,
    }));
    const detail = {
      number, kind: 'custom', date: isoDate(body.date), clientId: body.clientId, client, interState, gstRate: body.gstRate, retentionPct: 0, deductionNote: null, notes: body.notes,
      totals: { subtotal: totals.subtotal, cgst: totals.cgst, sgst: totals.sgst, igst: totals.igst, deduction: 0, roundOff: 0, total: totals.total, retention: 0, dueNow: totals.total }, lines,
    };
    const data = {
      number, date: body.date, clientId: body.clientId, subtotal: totals.subtotal, total: totals.total,
      body: { ...body, kind: 'custom', number: null } as unknown as Prisma.InputJsonValue,
      detail: detail as unknown as Prisma.InputJsonValue,
    };
    if (existing) {
      await claimVersion(this.prisma, 'proformaInvoice', existing.id);
      await this.prisma.proformaInvoice.update({ where: { id: existing.id }, data });
    }
    const saved = existing?.id ?? (await this.prisma.proformaInvoice.create({ data: { ...data, companyId: member.companyId, projectId, createdById: member.userId } })).id;
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'proforma', entityId: saved, action: existing ? 'update' : 'create', changes: { number, date: body.date, clientId: body.clientId, total: totals.total } });
    return saved;
  }

  /** Makes the sales invoice. From a BOQ it is checked against what may be billed today. */
  async convert(member: MemberContext, projectId: string, id: string, date: Date) {
    const found = await this.find(member, projectId, id);
    if (found.boqId) {
      this.needsBoq(member);
      return this.billing.convert(member, projectId, found.boqId, id, date);
    }
    const p = await this.open(member, projectId, id, 'converted');
    const body = p.body as unknown as Omit<ProformaBody, 'date'>;
    const invoiceId = await this.transactions.create(member, projectId, transactionBody({
      type: 'sales_invoice', date, partyId: body.clientId, items: body.items, gstRate: body.gstRate, interState: (p.detail as { interState: boolean }).interState, notes: body.notes,
    }));
    await this.prisma.proformaInvoice.update({ where: { id }, data: { status: 'converted', invoiceId, version: { increment: 1 } } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'proforma', entityId: id, action: 'convert' });
    return invoiceId;
  }

  async cancel(member: MemberContext, projectId: string, id: string) {
    await this.open(member, projectId, id, 'cancelled');
    await this.prisma.proformaInvoice.update({ where: { id }, data: { status: 'cancelled', version: { increment: 1 } } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'proforma', entityId: id, action: 'cancel' });
  }

  async remove(member: MemberContext, projectId: string, id: string) {
    const p = await this.locked(member, projectId, id);
    if (p.status === 'converted') throw new BadRequestException('This proforma became an invoice. Delete the invoice first');
    await this.prisma.proformaInvoice.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'proforma', entityId: id, action: 'delete' });
  }

  /** Read again once nobody else can change it. A BOQ's proformas share the BOQ's lock. */
  private async locked(member: MemberContext, projectId: string, id: string) {
    const { boqId } = await this.find(member, projectId, id);
    await lockKey(this.prisma, boqId ? `boq:${boqId}` : `proforma:${id}`);
    return this.find(member, projectId, id);
  }

  private async open(member: MemberContext, projectId: string, id: string, what: string) {
    const p = await this.locked(member, projectId, id);
    if (p.status !== 'open') throw new BadRequestException(p.status === 'converted' ? `This proforma is already converted, so it can’t be ${what}` : `This proforma was cancelled, so it can’t be ${what}`);
    return p;
  }

  private needsBoq(member: MemberContext) {
    if (!hasPermission(member, 'boq', 'view')) throw new ForbiddenException("Your role doesn't allow this action");
  }
}
