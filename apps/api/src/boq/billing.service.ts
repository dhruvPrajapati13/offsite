import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  boqAmount,
  computeInvoice,
  INVOICE_KIND_LABELS,
  round2,
  round3,
  type BoqInvoiceBody,
  type BoqInvoiceDetail,
  type BoqInvoiceRow,
  type InvoiceKind,
} from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../common/audit.service.js';
import { isoDate } from '../common/assert.js';
import { resolveInterState } from '../common/gst.js';
import { lockKey, lockTransactions } from '../common/locks.js';
import { formatInr } from '../common/money.js';
import { changeInvoiceNumber, claimDocNumber } from '../common/numbering.js';
import type { MemberContext } from '../common/request-context.js';
import { claimVersion } from '../common/unit-of-work.js';
import { AttachmentsService } from '../files/attachments.service.js';
import { fieldError, fmtQty } from '../materials/common.js';
import { TransactionsService } from '../transactions/transactions.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { WorkflowService } from '../common/workflow.service.js';
import type { OverLimit } from '../common/workflow.service.js';
import { BoqService, type LoadedBoq } from './boq.service.js';

type Line = BoqInvoiceDetail['lines'][number];
const INVOICE_INCLUDE = {
  items: { orderBy: { sort: 'asc' }, include: { boqItem: { select: { code: true, quantity: true } } } },
  party: { select: { name: true, gstin: true, address: true } },
  settledBy: { where: { payment: { deletedAt: null, approvalStatus: 'approved' } }, select: { amount: true } },
} satisfies Prisma.TransactionInclude;
type InvoiceRow = Prisma.TransactionGetPayload<{ include: typeof INVOICE_INCLUDE }>;

/**
 * Bills to the client raised from a BOQ. Each is an ordinary sales invoice, so balances, reports and approvals treat it
 * like any other; what the BOQ adds is where its lines come from and how much may still be billed.
 */
@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly boqs: BoqService,
    private readonly transactions: TransactionsService,
    private readonly attachments: AttachmentsService,
    private readonly audit: AuditService,
    private readonly workflow: WorkflowService,
  ) {}

  // ---------- Invoices ----------

  async list(member: MemberContext, projectId: string, boqId: string): Promise<BoqInvoiceRow[]> {
    await this.boqs.one(member, projectId, boqId);
    const rows = await this.prisma.transaction.findMany({ where: { boqId, companyId: member.companyId, deletedAt: null }, include: INVOICE_INCLUDE, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] });
    return rows.map((t) => {
      const { received, dueNow } = settled(t);
      return {
        id: t.id,
        number: t.reference,
        kind: t.invoiceKind as InvoiceKind,
        date: isoDate(t.date)!,
        subtotal: Number(t.subtotal),
        total: Number(t.total),
        retention: Number(t.retention),
        retentionReleased: !!t.retentionReleasedAt,
        received,
        dueNow,
        approvalStatus: t.approvalStatus,
      };
    });
  }

  async detail(member: MemberContext, projectId: string, boqId: string, id: string) {
    const t = await this.find(member, projectId, boqId, id);
    const files = await this.attachments.listFor('transaction', [id]);
    // Billed on the invoices raised before this one.
    const earlier = await this.prisma.transactionItem.groupBy({
      by: ['boqItemId'],
      where: { boqItemId: { in: t.items.map((i) => i.boqItemId).filter((x): x is string => !!x) }, transaction: { deletedAt: null, approvalStatus: { not: 'rejected' }, createdAt: { lt: t.createdAt } } },
      _sum: { quantity: true },
    });
    const before = new Map(earlier.map((e) => [e.boqItemId, Number(e._sum.quantity ?? 0)]));
    const extras = (t.extras ?? {}) as { deduction?: number; roundOff?: number; deductionNote?: string | null };
    const { received, dueNow } = settled(t);
    const view: BoqInvoiceDetail = {
      id: t.id,
      version: t.version,
      number: t.reference,
      kind: t.invoiceKind as InvoiceKind,
      date: isoDate(t.date)!,
      clientId: t.partyId!,
      client: t.party ?? { name: '', gstin: null, address: null },
      approvalStatus: t.approvalStatus,
      interState: t.interState,
      retentionPct: Number(t.retentionPct),
      retention: Number(t.retention),
      retentionReleasedAt: isoDate(t.retentionReleasedAt),
      deductionNote: extras.deductionNote ?? null,
      notes: t.notes,
      totals: {
        subtotal: Number(t.subtotal),
        cgst: Number(t.cgst),
        sgst: Number(t.sgst),
        igst: Number(t.igst),
        deduction: extras.deduction ?? 0,
        roundOff: extras.roundOff ?? 0,
        total: Number(t.total),
        retention: Number(t.retention),
        dueNow: round2(Number(t.total) - Number(t.retention)),
      },
      received,
      dueNow,
      lines: t.items.map((i) => {
        const previousQty = i.boqItemId ? round3(before.get(i.boqItemId) ?? 0) : null;
        return {
          boqItemId: i.boqItemId,
          milestoneId: i.milestoneId,
          description: i.description,
          code: i.boqItem?.code ?? null,
          hsn: i.hsn,
          unit: i.unit,
          rate: Number(i.rate),
          discount: Number(i.discount),
          gstRate: Number(i.gstRate),
          boqQty: i.boqItem ? Number(i.boqItem.quantity) : null,
          previousQty,
          quantity: Number(i.quantity),
          cumulativeQty: previousQty === null ? null : round3(previousQty + Number(i.quantity)),
          amount: Number(i.amount),
        };
      }),
    };
    return { ...view, attachments: files.get(id) ?? [] };
  }

  /** Raises an invoice, or saves changes to one (`id`). Either way it goes through approval. */
  async save(member: MemberContext, projectId: string, boqId: string, body: BoqInvoiceBody, id?: string) {
    const boq = await this.boqs.locked(member, projectId, boqId, { exceptInvoice: id });
    const existing = id ? await this.find(member, projectId, boqId, id) : null;
    await this.workflow.assertDate(member, body.date, existing?.date);
    const { lines, totals, interState, needsApproval } = await this.workOut(member, boq, body);
    const rates = [...new Set(lines.map((l) => l.gstRate))];
    const data = {
      date: body.date,
      partyId: body.clientId,
      notes: body.notes,
      invoiceKind: body.kind,
      gstRate: rates.length === 1 ? rates[0] : 0,
      subtotal: totals.subtotal,
      cgst: totals.cgst,
      sgst: totals.sgst,
      igst: totals.igst,
      interState,
      total: totals.total,
      retentionPct: body.retentionPct,
      retention: totals.retention,
      extras: { charges: 0, discount: 0, deduction: totals.deduction, roundOff: totals.roundOff, deductionNote: body.deductionNote },
      items: {
        create: lines.map((l, sort) => ({
          description: l.description, quantity: l.quantity, unit: l.unit, rate: l.rate, amount: l.amount, gstRate: l.gstRate, discount: l.discount, hsn: l.hsn, boqItemId: l.boqItemId, milestoneId: l.milestoneId, sort,
        })),
      },
    };
    let saved: string;
    if (existing) {
      if (existing.retentionReleasedAt) throw new BadRequestException('The retention of this invoice is already released, so it can’t be changed');
      const reference = await changeInvoiceNumber(this.prisma, member.companyId, existing, body.number);
      await lockTransactions(this.prisma, [existing.id]);
      await claimVersion(this.prisma, 'transaction', existing.id);
      await this.transactions.assertCovers(this.prisma, existing.id, existing.partyId, body.clientId, totals.total);
      await this.prisma.transactionItem.deleteMany({ where: { transactionId: existing.id } });
      await this.prisma.transaction.update({ where: { id: existing.id }, data: { ...data, reference } });
      saved = existing.id;
    } else {
      const reference = await claimDocNumber(this.prisma, member.companyId, 'INV', body.number);
      const t = await this.prisma.transaction.create({ data: { ...data, reference, companyId: member.companyId, projectId, type: 'sales_invoice', boqId, createdById: member.userId } });
      saved = t.id;
    }
    await this.prisma.projectParty.upsert({ where: { projectId_partyId: { projectId, partyId: body.clientId } }, create: { projectId, partyId: body.clientId }, update: {} });
    await this.attachments.sync(body.attachmentIds, { companyId: member.companyId, projectId, userId: member.userId }, { type: 'transaction', id: saved }, this.prisma);
    await this.transactions.submitForApproval(this.prisma, member, saved, projectId, `${INVOICE_KIND_LABELS[body.kind]} ${formatInr(totals.total)} · ${boq.row.client?.name ?? ''}`, totals.total, needsApproval);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'boq_invoice', entityId: saved, action: existing ? 'update' : 'create', changes: { boqId, ...body, total: totals.total } });
    return saved;
  }

  async remove(member: MemberContext, projectId: string, boqId: string, id: string) {
    await this.boqs.locked(member, projectId, boqId);
    await this.find(member, projectId, boqId, id);
    await this.transactions.remove(member, id);
  }

  /** The client pays the retention back from this day: it becomes due. */
  async setRetentionReleased(member: MemberContext, projectId: string, boqId: string, id: string, date: Date | null) {
    const t = await this.find(member, projectId, boqId, id);
    if (Number(t.retention) <= 0) throw new BadRequestException('This invoice has no retention');
    if (t.approvalStatus !== 'approved') throw new BadRequestException('Only an approved invoice’s retention can be released');
    if (date && date < t.date) throw fieldError('date', 'Pick a date on or after the invoice date');
    await lockTransactions(this.prisma, [id]);
    await claimVersion(this.prisma, 'transaction', id);
    if (!date) await this.transactions.assertRetentionFree(this.prisma, id);
    await this.prisma.transaction.update({ where: { id }, data: { retentionReleasedAt: date } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'boq_invoice', entityId: id, action: date ? 'retention_release' : 'retention_hold' });
  }

  // ---------- Proforma invoices ----------

  async proforma(member: MemberContext, projectId: string, boqId: string, id: string) {
    const p = await this.prisma.proformaInvoice.findFirst({ where: { id, boqId, projectId, companyId: member.companyId, deletedAt: null } });
    if (!p) throw new NotFoundException('Proforma invoice not found');
    return p;
  }

  /** Saves a new proforma, or changes to an open one (`id`). */
  async saveProforma(member: MemberContext, projectId: string, boqId: string, body: BoqInvoiceBody, id?: string) {
    const boq = await this.boqs.locked(member, projectId, boqId);
    const existing = id ? await this.proforma(member, projectId, boqId, id) : null;
    if (existing && existing.status !== 'open') throw new BadRequestException('Only an open proforma can be changed');
    const { lines, totals, interState } = await this.workOut(member, boq, body);
    const number = existing && (!body.number || body.number === existing.number) ? existing.number : await claimDocNumber(this.prisma, member.companyId, 'PI', body.number);
    const { lines: _lines, ...sums } = totals;
    const detail = {
      number, kind: body.kind, date: isoDate(body.date), clientId: body.clientId, client: { name: boq.row.client!.name, gstin: boq.row.client!.gstin, address: boq.row.client!.address },
      interState, retentionPct: body.retentionPct, deductionNote: body.deductionNote, notes: body.notes, totals: sums, lines,
    };
    const data = {
      number, date: body.date, clientId: body.clientId, subtotal: totals.subtotal, total: totals.total,
      body: { ...body, number: null, attachmentIds: [] } as unknown as Prisma.InputJsonValue,
      detail: detail as unknown as Prisma.InputJsonValue,
    };
    if (existing) {
      await claimVersion(this.prisma, 'proformaInvoice', existing.id);
      await this.prisma.proformaInvoice.update({ where: { id: existing.id }, data });
    }
    const saved = existing?.id ?? (await this.prisma.proformaInvoice.create({ data: { ...data, companyId: member.companyId, projectId, boqId, createdById: member.userId } })).id;
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'proforma', entityId: saved, action: existing ? 'update' : 'create', changes: { number, total: totals.total } });
    return saved;
  }

  /** Makes the real invoice, checked against what may be billed today. */
  async convert(member: MemberContext, projectId: string, boqId: string, id: string, date: Date) {
    await lockKey(this.prisma, `boq:${boqId}`);
    const p = await this.proforma(member, projectId, boqId, id);
    if (p.status !== 'open') throw new BadRequestException(p.status === 'converted' ? 'This proforma is already converted' : 'This proforma was cancelled');
    const invoiceId = await this.save(member, projectId, boqId, { ...(p.body as unknown as BoqInvoiceBody), date });
    await this.prisma.proformaInvoice.update({ where: { id }, data: { status: 'converted', invoiceId, version: { increment: 1 } } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'proforma', entityId: id, action: 'convert' });
    return invoiceId;
  }

  async cancelProforma(member: MemberContext, projectId: string, boqId: string, id: string) {
    await lockKey(this.prisma, `boq:${boqId}`);
    const p = await this.proforma(member, projectId, boqId, id);
    if (p.status !== 'open') throw new BadRequestException('Only an open proforma can be cancelled');
    await this.prisma.proformaInvoice.update({ where: { id }, data: { status: 'cancelled', version: { increment: 1 } } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'proforma', entityId: id, action: 'cancel' });
  }

  // ---------- Working out a bill ----------

  /** The bill's lines and totals, after checking nothing is billed beyond the BOQ, the work done, or twice. */
  private async workOut(member: MemberContext, boq: LoadedBoq, body: BoqInvoiceBody) {
    if (boq.row.status !== 'agreed') throw new BadRequestException('Only an agreed BOQ can be billed. Mark it as agreed by the client first');
    if (body.clientId !== boq.row.clientId) throw fieldError('clientId', 'Bill the client this BOQ is for');
    const discount = Number(boq.row.discountPct);
    const lines: Line[] = [];
    const ahead: OverLimit[] = [];
    body.lines.forEach((l, i) => {
      const item = boq.items.find((x) => x.id === l.boqItemId);
      if (!item) throw fieldError(`lines.${i}.boqItemId`, 'Pick an item of this BOQ');
      const cumulative = round3(item.billedQty + l.quantity);
      if (cumulative > item.quantity) throw fieldError(`lines.${i}.quantity`, `${item.name}: only ${fmtQty(round3(item.quantity - item.billedQty))} ${item.unit} of the BOQ is left to bill`);
      if (cumulative > item.doneQty) ahead.push({ path: `lines.${i}.quantity`, message: `${item.name}: only ${fmtQty(Math.max(0, round3(item.doneQty - item.billedQty)))} ${item.unit} is done and not yet billed` });
      lines.push({
        boqItemId: item.id, milestoneId: null, description: item.name, code: item.code, hsn: item.hsn, unit: item.unit, rate: item.saleRate, discount, gstRate: item.gstRate,
        boqQty: item.quantity, previousQty: item.billedQty, quantity: l.quantity, cumulativeQty: cumulative, amount: boqAmount(l.quantity, item.saleRate, discount),
      });
    });
    const needsApproval = this.workflow.over((await this.workflow.controls(member.companyId)).billsAboveWork, ahead, 'Billed ahead of the work done');
    body.milestoneIds.forEach((id, i) => {
      const m = boq.milestones.find((x) => x.id === id);
      if (!m) throw fieldError(`milestoneIds.${i}`, 'Pick a milestone of this BOQ');
      if (m.invoice) throw fieldError(`milestoneIds.${i}`, `${m.name} is already billed on ${m.invoice.number ?? 'an invoice'}`);
      lines.push(plainLine({ milestoneId: m.id, description: m.name, hsn: m.hsn, unit: null, rate: m.amount, gstRate: m.gstRate, quantity: 1 }));
    });
    const billed = round2(boq.totals.billed + lines.reduce((s, l) => s + l.amount, 0));
    // A rupee for rounding across part bills.
    if (billed > boq.totals.value + 1) throw fieldError(body.kind === 'ra' ? 'lines' : 'milestoneIds', `That would bill ${formatInr(billed)} in all, more than the BOQ value of ${formatInr(boq.totals.value)}`);
    for (const e of body.extras) lines.push(plainLine({ milestoneId: null, ...e }));

    const interState = await resolveInterState(this.prisma, member.companyId, body.clientId, body.interState);
    const totals = computeInvoice({ lines, interState, retentionPct: body.retentionPct, deduction: body.deduction, roundOff: body.roundOff });
    if (totals.dueNow <= 0) throw fieldError('deduction', 'Retention and deductions leave nothing to bill');
    return { lines, totals, interState, needsApproval };
  }

  private async find(member: MemberContext, projectId: string, boqId: string, id: string) {
    const t = await this.prisma.transaction.findFirst({ where: { id, boqId, projectId, companyId: member.companyId, deletedAt: null }, include: INVOICE_INCLUDE });
    if (!t) throw new NotFoundException('Invoice not found');
    return t;
  }
}

const plainLine = (l: Pick<Line, 'milestoneId' | 'description' | 'hsn' | 'unit' | 'rate' | 'gstRate' | 'quantity'>): Line => ({
  ...l, boqItemId: null, code: null, discount: 0, boqQty: null, previousQty: null, cumulativeQty: null, amount: round2(l.quantity * l.rate),
});

function settled(t: InvoiceRow) {
  const received = round2(t.settledBy.reduce((s, x) => s + Number(x.amount), 0));
  const held = t.retentionReleasedAt ? 0 : Number(t.retention);
  return { received, dueNow: Math.max(0, round2(Number(t.total) - held - received)) };
}
