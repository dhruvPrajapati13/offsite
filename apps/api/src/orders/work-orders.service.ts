import { BadRequestException, ForbiddenException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import type { z } from 'zod';
import { computeInvoice, round2, round3, type OrderStatus, type WorkBillBody, type WorkBillView, type workMeasurementSchema, type WorkOrderBody, type WorkOrderDetail, type WorkOrderRow } from '@offsite/shared';
import { ApprovalsService } from '../approvals/approvals.service.js';
import { isoDate } from '../common/assert.js';
import { AuditService } from '../common/audit.service.js';
import { resolveInterState } from '../common/gst.js';
import { lockKey, lockTransactions } from '../common/locks.js';
import { formatInr } from '../common/money.js';
import { userNames } from '../common/names.js';
import { claimDocNumber } from '../common/numbering.js';
import { hasPermission, type MemberContext } from '../common/request-context.js';
import { todayDate } from '../common/today.js';
import { claimVersion } from '../common/unit-of-work.js';
import { WorkflowService, type OverLimit } from '../common/workflow.service.js';
import { AttachmentsService } from '../files/attachments.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { fieldError, fmtQty } from '../materials/common.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TransactionsService } from '../transactions/transactions.service.js';
import { percentOf, seesMoney } from './money.js';

const INCLUDE = {
  party: { select: { id: true, name: true } },
  items: { orderBy: { sort: 'asc' }, include: { measurements: { orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] } } },
} satisfies Prisma.WorkOrderInclude;
type OrderRow = Prisma.WorkOrderGetPayload<{ include: typeof INCLUDE }>;
interface Loaded {
  row: OrderRow;
  items: (OrderRow['items'][number] & { doneQty: number; billedQty: number })[];
}

/**
 * Work given to subcontractors: items at agreed rates, work measured on them, and bills for it. A bill is an ordinary
 * purchase bill carrying the work order, so balances, reports and approvals treat it like any other.
 */
@Injectable()
export class WorkOrdersService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly approvals: ApprovalsService,
    private readonly attachments: AttachmentsService,
    private readonly transactions: TransactionsService,
    private readonly audit: AuditService,
    private readonly workflow: WorkflowService,
  ) {}

  onModuleInit() {
    this.approvals.register('work_order', {
      lock: (docId, tx) => lockKey(tx, `wo:${docId}`),
      onDecided: async ({ docId, status }, tx) => {
        await tx.workOrder.update({ where: { id: docId }, data: { approvalStatus: status, version: { increment: 1 } } });
      },
    });
  }

  // ---------- Reading ----------

  /** @param exceptBill leaves out what this bill covers, while it is being edited. */
  private async load(where: Prisma.WorkOrderWhereInput, exceptBill?: string): Promise<Loaded[]> {
    const rows = await this.prisma.workOrder.findMany({ where, include: INCLUDE, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] });
    const billed = await this.prisma.transactionItem.groupBy({
      by: ['workItemId'],
      where: { workItemId: { in: rows.flatMap((r) => r.items.map((i) => i.id)) }, transaction: { deletedAt: null, approvalStatus: { not: 'rejected' }, ...(exceptBill ? { id: { not: exceptBill } } : {}) } },
      _sum: { quantity: true },
    });
    const billedQty = new Map(billed.map((b) => [b.workItemId, Number(b._sum.quantity ?? 0)]));
    return rows.map((row) => ({
      row,
      items: row.items.map((i) => ({ ...i, doneQty: round3(i.measurements.reduce((s, m) => s + Number(m.quantity), 0)), billedQty: round3(billedQty.get(i.id) ?? 0) })),
    }));
  }

  private async one(member: MemberContext, projectId: string, id: string, exceptBill?: string) {
    const [o] = await this.load({ id, companyId: member.companyId, projectId }, exceptBill);
    if (!o) throw new NotFoundException('Work order not found');
    return o;
  }

  /** Loads an order to change it, measure or bill it: one person at a time. */
  private async locked(member: MemberContext, projectId: string, id: string, exceptBill?: string) {
    await lockKey(this.prisma, `wo:${id}`);
    return this.one(member, projectId, id, exceptBill);
  }

  async list(member: MemberContext, projectId: string, q: { status?: OrderStatus }): Promise<WorkOrderRow[]> {
    const [rows, money] = await Promise.all([this.load({ companyId: member.companyId, projectId, ...(q.status ? { status: q.status } : {}) }), seesMoney(member, this.approvals, 'work_order')]);
    return rows.map((r) => this.row(r, money));
  }

  private row({ row, items }: Loaded, money: boolean): WorkOrderRow {
    const sum = (f: (i: Loaded['items'][number]) => number) => round2(items.reduce((s, i) => s + round2(f(i) * Number(i.rate)), 0));
    const value = Number(row.value);
    // Extra on one item doesn't make up for another left undone.
    const done = sum((i) => Math.min(i.doneQty, Number(i.quantity)));
    return {
      id: row.id,
      number: row.number,
      title: row.title,
      date: isoDate(row.date)!,
      party: row.party,
      status: row.status as OrderStatus,
      approvalStatus: row.approvalStatus,
      endDate: isoDate(row.endDate),
      progress: percentOf(done, value),
      value: money ? value : null,
      workDone: money ? sum((i) => i.doneQty) : null,
      billed: money ? sum((i) => i.billedQty) : null,
    };
  }

  async detail(member: MemberContext, projectId: string, id: string) {
    const o = await this.one(member, projectId, id);
    const { row } = o;
    const measurements = o.items.flatMap((i) => i.measurements);
    const money = await seesMoney(member, this.approvals, 'work_order', id);
    const [names, files, issues, bills] = await Promise.all([
      userNames(this.prisma, [row.createdById, ...measurements.map((m) => m.createdById)]),
      this.attachments.listFor('work_order', [id]),
      this.prisma.materialEntryLine.findMany({
        where: { entry: { workOrderId: id, type: 'used', deletedAt: null } },
        select: { quantity: true, material: { select: { name: true, unit: true } }, entry: { select: { id: true, date: true } } },
        orderBy: [{ entry: { date: 'desc' } }, { sort: 'asc' }],
      }),
      money ? this.bills(id) : [],
    ]);
    const detail: WorkOrderDetail = {
      ...this.row(o, money),
      version: row.version,
      startDate: isoDate(row.startDate),
      costCodeId: row.costCodeId,
      retentionPct: Number(row.retentionPct),
      terms: row.terms,
      notes: row.notes,
      items: o.items.map((i) => ({
        id: i.id,
        boqItemId: i.boqItemId,
        description: i.description,
        unit: i.unit,
        quantity: Number(i.quantity),
        rate: money ? Number(i.rate) : null,
        gstRate: Number(i.gstRate),
        hsn: i.hsn,
        amount: money ? round2(Number(i.quantity) * Number(i.rate)) : null,
        doneQty: i.doneQty,
        billedQty: i.billedQty,
      })),
      measurements: measurements
        .sort((a, b) => b.date.getTime() - a.date.getTime() || b.createdAt.getTime() - a.createdAt.getTime())
        .map((m) => ({ id: m.id, itemId: m.itemId, date: isoDate(m.date)!, quantity: Number(m.quantity), note: m.note, by: m.createdById ? names.get(m.createdById) ?? null : null })),
      bills,
      issues: issues.map((l) => ({ entryId: l.entry.id, date: isoDate(l.entry.date)!, material: l.material.name, unit: l.material.unit, quantity: Number(l.quantity) })),
      createdByName: names.get(row.createdById) ?? null,
    };
    return { ...detail, canMeasure: this.canMeasure(member), attachments: files.get(id) ?? [] };
  }

  private async bills(orderId: string): Promise<(WorkBillView & { attachments: unknown[] })[]> {
    const rows = await this.prisma.transaction.findMany({
      where: { workOrderId: orderId, deletedAt: null },
      include: { items: { orderBy: { sort: 'asc' } }, settledBy: { where: { payment: { deletedAt: null, approvalStatus: 'approved' } }, select: { amount: true } } },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    });
    const files = await this.attachments.listFor('transaction', rows.map((r) => r.id));
    return rows.map((t) => {
      const extras = (t.extras ?? {}) as { deduction?: number; roundOff?: number; deductionNote?: string | null };
      const settled = round2(t.settledBy.reduce((s, x) => s + Number(x.amount), 0));
      const held = t.retentionReleasedAt ? 0 : Number(t.retention);
      return {
        id: t.id,
        version: t.version,
        reference: t.reference,
        date: isoDate(t.date)!,
        subtotal: Number(t.subtotal),
        total: Number(t.total),
        retention: Number(t.retention),
        retentionPct: Number(t.retentionPct),
        retentionReleasedAt: isoDate(t.retentionReleasedAt),
        deduction: extras.deduction ?? 0,
        deductionNote: extras.deductionNote ?? null,
        roundOff: extras.roundOff ?? 0,
        interState: t.interState,
        notes: t.notes,
        settled,
        dueNow: Math.max(0, round2(Number(t.total) - held - settled)),
        approvalStatus: t.approvalStatus,
        lines: t.items.filter((i) => i.workItemId).map((i) => ({ itemId: i.workItemId!, quantity: Number(i.quantity) })),
        attachments: files.get(t.id) ?? [],
      };
    });
  }

  // ---------- The order ----------

  /** Raises an order, or changes one. Changed terms go through approval again; what is billed stays as it was. */
  async save(member: MemberContext, projectId: string, body: WorkOrderBody, id?: string) {
    const existing = id ? await this.locked(member, projectId, id) : null;
    await this.workflow.assertDate(member, body.date, existing?.row.date);
    await this.workflow.assertCostCode(member, body.costCodeId);
    const party = await this.prisma.party.findFirst({ where: { id: body.partyId, companyId: member.companyId, deletedAt: null }, select: { name: true } });
    if (!party) throw fieldError('partyId', 'Pick a valid subcontractor');
    if (body.costCodeId && !(await this.prisma.costCode.count({ where: { id: body.costCodeId, companyId: member.companyId, deletedAt: null } }))) throw fieldError('costCodeId', 'Pick a valid cost code');
    const boqIds = [...new Set(body.items.map((i) => i.boqItemId).filter((x): x is string => !!x))];
    if (boqIds.length && (await this.prisma.boqItem.count({ where: { id: { in: boqIds }, boq: { projectId, companyId: member.companyId, deletedAt: null } } })) !== boqIds.length) throw fieldError('items', 'Pick BOQ items of this project');

    if (existing) {
      if (existing.row.status !== 'open') throw new BadRequestException(`This order is ${existing.row.status}`);
      this.assertKeepsBilled(existing, body);
      await claimVersion(this.prisma, 'workOrder', existing.row.id);
    } else if (body.items.some((i) => i.id)) throw fieldError('items', 'Pick items of this order');

    const typed = body.number && body.number !== existing?.row.number ? body.number : null;
    const number = existing && !typed ? existing.row.number : await claimDocNumber(this.prisma, member.companyId, 'WO', typed);
    const value = round2(body.items.reduce((s, i) => s + round2(i.quantity * i.rate), 0));
    const data = {
      number, title: body.title, date: body.date, partyId: body.partyId, startDate: body.startDate, endDate: body.endDate, costCodeId: body.costCodeId, retentionPct: body.retentionPct, value, terms: body.terms, notes: body.notes,
    };
    const orderId = existing
      ? (await this.prisma.workOrder.update({ where: { id: existing.row.id }, data })).id
      : (await this.prisma.workOrder.create({ data: { ...data, companyId: member.companyId, projectId, createdById: member.userId } })).id;
    await this.prisma.workOrderItem.deleteMany({ where: { orderId, id: { notIn: body.items.map((i) => i.id).filter((x): x is string => !!x) } } });
    for (const [sort, { id: itemId, ...i }] of body.items.entries()) {
      if (itemId) await this.prisma.workOrderItem.update({ where: { id: itemId }, data: { ...i, sort } });
      else await this.prisma.workOrderItem.create({ data: { ...i, sort, orderId } });
    }
    await this.prisma.projectParty.upsert({ where: { projectId_partyId: { projectId, partyId: body.partyId } }, create: { projectId, partyId: body.partyId }, update: {} });
    await this.attachments.sync(body.attachmentIds, { companyId: member.companyId, projectId, userId: member.userId }, { type: 'work_order', id: orderId }, this.prisma);
    const approvalStatus = await this.approvals.submit(
      { companyId: member.companyId, docType: 'work_order', docId: orderId, projectId, title: `Work order ${number} · ${party.name}`, amount: value, link: `/c/${member.companyId}/p/${projectId}/subcontracts/${orderId}`, requestedBy: member },
      this.prisma,
    );
    await this.prisma.workOrder.update({ where: { id: orderId }, data: { approvalStatus } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'work_order', entityId: orderId, action: existing ? 'update' : 'create', changes: { ...body, number, value } });
    return orderId;
  }

  private assertKeepsBilled({ row, items }: Loaded, body: WorkOrderBody) {
    const known = new Map(items.map((i) => [i.id, i]));
    if (body.items.some((i) => i.id && !known.has(i.id))) throw fieldError('items', 'Pick items of this order');
    if (body.partyId !== row.partyId && items.some((i) => i.billedQty > 0 || i.measurements.length)) throw fieldError('partyId', 'Work is already recorded for this subcontractor. Raise a new order for another');
    for (const now of items) {
      const at = body.items.findIndex((i) => i.id === now.id);
      if (at < 0) {
        if (now.billedQty > 0 || now.measurements.length) throw fieldError('items', `${now.description} has work recorded on it, so it can’t be removed`);
        continue;
      }
      if (now.billedQty <= 0) continue;
      const next = body.items[at];
      if (next.quantity < now.billedQty) throw fieldError(`items.${at}.quantity`, `${fmtQty(now.billedQty)} ${now.unit} is already billed`);
      if (next.rate !== Number(now.rate)) throw fieldError(`items.${at}.rate`, 'Already billed at its present rate. Add a new item for the new rate');
      if (next.unit !== now.unit) throw fieldError(`items.${at}.unit`, 'Already billed in this unit');
    }
  }

  async setStatus(member: MemberContext, projectId: string, id: string, status: OrderStatus) {
    const { row, items } = await this.locked(member, projectId, id);
    if (row.status === status) return;
    if (row.status === 'cancelled') throw new BadRequestException('A cancelled order stays cancelled. Raise a new one');
    if (status === 'cancelled') {
      const issued = await this.prisma.materialEntry.count({ where: { workOrderId: id, deletedAt: null } });
      if (issued || items.some((i) => i.billedQty > 0 || i.measurements.length)) throw new BadRequestException('Work or material is recorded on this order, so it can’t be cancelled. Close it instead');
      await this.approvals.cancel('work_order', id, this.prisma);
    }
    if (status === 'closed' && row.approvalStatus !== 'approved') throw new BadRequestException('Only an approved order can be closed. Cancel it instead');
    await claimVersion(this.prisma, 'workOrder', id);
    await this.prisma.workOrder.update({ where: { id }, data: { status } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'work_order', entityId: id, action: status === 'open' ? 'reopen' : status === 'closed' ? 'close' : 'cancel' });
  }

  // ---------- Work done ----------

  /** Whoever records work on site may measure it, without seeing rates. */
  private canMeasure(member: MemberContext) {
    return hasPermission(member, 'subcontracts', 'edit') || hasPermission(member, 'project', 'edit');
  }

  async measure(member: MemberContext, projectId: string, id: string, body: z.output<typeof workMeasurementSchema>) {
    if (!this.canMeasure(member)) throw new ForbiddenException("Your role doesn't allow this action");
    const o = await this.locked(member, projectId, id);
    this.assertRunning(o);
    const item = o.items.find((i) => i.id === body.itemId);
    if (!item) throw fieldError('itemId', 'Pick an item of this order');
    if (body.date > todayDate()) throw fieldError('date', 'Work can’t be measured for a future date');
    await this.workflow.assertDate(member, body.date);
    this.assertStillDone(item, round3(item.doneQty + body.quantity));
    await this.prisma.workMeasurement.create({ data: { ...body, createdById: member.userId } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'work_order', entityId: id, action: 'measure', changes: { name: item.description, ...body } });
  }

  async removeMeasurement(member: MemberContext, projectId: string, id: string, measurementId: string) {
    if (!this.canMeasure(member)) throw new ForbiddenException("Your role doesn't allow this action");
    const o = await this.locked(member, projectId, id);
    this.assertRunning(o);
    const item = o.items.find((i) => i.measurements.some((m) => m.id === measurementId));
    const m = item?.measurements.find((x) => x.id === measurementId);
    if (!item || !m) throw new NotFoundException('Measurement not found');
    if (m.createdById !== member.userId && !hasPermission(member, 'subcontracts', 'edit')) throw new ForbiddenException('Only the person who recorded this can remove it');
    await this.workflow.assertDate(member, m.date);
    this.assertStillDone(item, round3(item.doneQty - Number(m.quantity)));
    await this.prisma.workMeasurement.delete({ where: { id: measurementId } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'work_order', entityId: id, action: 'measure_delete', changes: { name: item.description, quantity: Number(m.quantity) } });
  }

  private assertStillDone(item: Loaded['items'][number], next: number) {
    if (next < 0) throw fieldError('quantity', `Only ${fmtQty(item.doneQty)} ${item.unit} is recorded`);
    if (next < item.doneQty && next < item.billedQty) throw fieldError('quantity', `${fmtQty(item.billedQty)} ${item.unit} is already billed`);
  }

  private assertRunning({ row }: Loaded) {
    if (row.approvalStatus !== 'approved') throw new BadRequestException('This order isn’t approved yet');
    if (row.status !== 'open') throw new BadRequestException(`This order is ${row.status}`);
  }

  // ---------- Bills ----------

  async saveBill(member: MemberContext, projectId: string, id: string, body: WorkBillBody, billId?: string) {
    const o = await this.locked(member, projectId, id, billId);
    this.assertRunning(o);
    const existing = billId ? await this.findBill(id, billId) : null;
    await this.workflow.assertDate(member, body.date, existing?.date);
    if (existing?.retentionReleasedAt) throw new BadRequestException('The retention of this bill is already released, so it can’t be changed');

    const controls = await this.workflow.controls(member.companyId);
    const beyondWork: OverLimit[] = [];
    const beyondOrder: OverLimit[] = [];
    if (new Set(body.lines.map((l) => l.itemId)).size !== body.lines.length) throw fieldError('lines', 'An item is listed twice');
    const lines = body.lines.map((l, i) => {
      const item = o.items.find((x) => x.id === l.itemId);
      if (!item) throw fieldError(`lines.${i}.itemId`, 'Pick an item of this order');
      const total = round3(item.billedQty + l.quantity);
      const path = `lines.${i}.quantity`;
      if (total > item.doneQty) beyondWork.push({ path, message: `${item.description}: ${fmtQty(total)} ${item.unit} billed in all, ${fmtQty(item.doneQty)} ${item.unit} measured` });
      if (total > Number(item.quantity)) beyondOrder.push({ path, message: `${item.description}: ${fmtQty(total)} ${item.unit} billed in all, ${fmtQty(Number(item.quantity))} ${item.unit} ordered` });
      return { workItemId: item.id, description: item.description, unit: item.unit, quantity: l.quantity, rate: Number(item.rate), gstRate: Number(item.gstRate), hsn: item.hsn, amount: round2(l.quantity * Number(item.rate)), sort: i };
    });
    const reasons = [this.workflow.over(controls.billsAboveWork, beyondWork, 'Billed above the measured work'), this.workflow.over(controls.billsAboveOrder, beyondOrder, 'Billed above the order')];
    const reason = reasons.filter(Boolean).join('. ').slice(0, 500) || null;

    const { row } = o;
    const interState = await resolveInterState(this.prisma, member.companyId, row.partyId, body.interState);
    const totals = computeInvoice({ lines, interState, retentionPct: body.retentionPct, deduction: body.deduction, roundOff: body.roundOff });
    if (totals.dueNow <= 0) throw fieldError('deduction', 'Retention and deductions leave nothing to pay');
    const rates = [...new Set(lines.map((l) => l.gstRate))];
    const data = {
      date: body.date, partyId: row.partyId, costCodeId: row.costCodeId, reference: body.reference, notes: body.notes, gstRate: rates.length === 1 ? rates[0] : 0,
      subtotal: totals.subtotal, cgst: totals.cgst, sgst: totals.sgst, igst: totals.igst, interState, total: totals.total, retentionPct: body.retentionPct, retention: totals.retention,
      extras: { charges: 0, discount: 0, deduction: totals.deduction, roundOff: totals.roundOff, deductionNote: body.deductionNote },
      items: { create: lines },
    };
    let saved: string;
    if (existing) {
      await lockTransactions(this.prisma, [existing.id]);
      await claimVersion(this.prisma, 'transaction', existing.id);
      await this.transactions.assertCovers(this.prisma, existing.id, existing.partyId, row.partyId, totals.total);
      await this.prisma.transactionItem.deleteMany({ where: { transactionId: existing.id } });
      await this.prisma.transaction.update({ where: { id: existing.id }, data });
      saved = existing.id;
    } else {
      saved = (await this.prisma.transaction.create({ data: { ...data, companyId: member.companyId, projectId, type: 'purchase', workOrderId: id, createdById: member.userId } })).id;
    }
    await this.attachments.sync(body.attachmentIds, { companyId: member.companyId, projectId, userId: member.userId }, { type: 'transaction', id: saved }, this.prisma);
    await this.transactions.submitForApproval(this.prisma, member, saved, projectId, `Subcontract bill ${formatInr(totals.total)} · ${row.party.name}`, totals.total, reason);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'work_bill', entityId: saved, action: existing ? 'update' : 'create', changes: { ...body, number: row.number, total: totals.total } });
    return saved;
  }

  async removeBill(member: MemberContext, projectId: string, id: string, billId: string) {
    await this.locked(member, projectId, id);
    await this.findBill(id, billId);
    await this.transactions.remove(member, billId);
  }

  /** Pays the retention back from this day: it becomes due. */
  async setRetentionReleased(member: MemberContext, projectId: string, id: string, billId: string, date: Date | null) {
    await this.locked(member, projectId, id);
    const t = await this.findBill(id, billId);
    if (Number(t.retention) <= 0) throw new BadRequestException('This bill has no retention');
    if (t.approvalStatus !== 'approved') throw new BadRequestException('Only an approved bill’s retention can be released');
    if (date && date < t.date) throw fieldError('date', 'Pick a date on or after the bill date');
    await lockTransactions(this.prisma, [billId]);
    await claimVersion(this.prisma, 'transaction', billId);
    if (!date) await this.transactions.assertRetentionFree(this.prisma, billId);
    await this.prisma.transaction.update({ where: { id: billId }, data: { retentionReleasedAt: date } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'work_bill', entityId: billId, action: date ? 'retention_release' : 'retention_hold' });
  }

  private async findBill(orderId: string, billId: string) {
    const t = await this.prisma.transaction.findFirst({ where: { id: billId, workOrderId: orderId, deletedAt: null } });
    if (!t) throw new NotFoundException('Bill not found');
    return t;
  }
}
