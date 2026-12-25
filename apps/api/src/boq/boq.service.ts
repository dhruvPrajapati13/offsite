import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { z } from 'zod';
import {
  boqAmount,
  computeBoqItem,
  isInterState,
  round2,
  round3,
  taskFractions,
  type BoqComponentKind,
  type BoqDetail,
  type BoqItemBody,
  type BoqItemView,
  type BoqListRow,
  type BoqMilestoneView,
  type BoqStatus,
  type BoqTotals,
  type boqLinksSchema,
  type boqMeasurementSchema,
  type boqMilestoneSchema,
  type boqSchema,
} from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../common/audit.service.js';
import { isoDate, num } from '../common/assert.js';
import { lockKey } from '../common/locks.js';
import { formatInr } from '../common/money.js';
import { userNames } from '../common/names.js';
import { claimDocNumber } from '../common/numbering.js';
import type { MemberContext } from '../common/request-context.js';
import { todayDate } from '../common/today.js';
import { claimVersion } from '../common/unit-of-work.js';
import { WorkflowService } from '../common/workflow.service.js';
import { fieldError, fmtQty } from '../materials/common.js';
import type { Prisma } from '../generated/prisma/client.js';

const INCLUDE = {
  client: { select: { id: true, name: true, gstin: true, address: true } },
  sections: { orderBy: { sort: 'asc' } },
  items: {
    orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }],
    include: { components: { orderBy: { sort: 'asc' } }, tasks: { include: { task: { select: { id: true, name: true } } } }, measurements: { select: { quantity: true } } },
  },
  milestones: { orderBy: { sort: 'asc' } },
} satisfies Prisma.BoqInclude;
type BoqRow = Prisma.BoqGetPayload<{ include: typeof INCLUDE }>;

/** A BOQ with everything worked out from its tasks, measurements and bills. */
export interface LoadedBoq {
  row: BoqRow;
  items: BoqItemView[];
  milestones: BoqMilestoneView[];
  totals: BoqTotals;
}

/** Bills that count: not deleted, not rejected. Those awaiting approval hold their quantity. */
const LIVE_BILL = { deletedAt: null, approvalStatus: { not: 'rejected' } } as const satisfies Prisma.TransactionWhereInput;

@Injectable()
export class BoqService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly workflow: WorkflowService,
  ) {}

  /** @param opts.exceptInvoice leaves out what this invoice bills, while it is being edited. */
  async load(where: Prisma.BoqWhereInput, opts: { exceptInvoice?: string; approvedOnly?: boolean } = {}): Promise<LoadedBoq[]> {
    const rows = await this.prisma.boq.findMany({ where: { ...where, deletedAt: null }, include: INCLUDE, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] });
    if (!rows.length) return [];
    const boqIds = rows.map((r) => r.id);
    const [tasks, billed] = await Promise.all([
      this.prisma.task.findMany({
        where: { projectId: { in: [...new Set(rows.map((r) => r.projectId))] }, deletedAt: null },
        select: { id: true, parentId: true, startDate: true, endDate: true, plannedQty: true, doneQty: true, status: true },
      }),
      this.prisma.transactionItem.findMany({
        where: {
          OR: [{ boqItemId: { not: null } }, { milestoneId: { not: null } }],
          transaction: { boqId: { in: boqIds }, ...LIVE_BILL, ...(opts.approvedOnly ? { approvalStatus: 'approved' } : {}), ...(opts.exceptInvoice ? { id: { not: opts.exceptInvoice } } : {}) },
        },
        select: { boqItemId: true, milestoneId: true, quantity: true, amount: true, transaction: { select: { id: true, reference: true, boqId: true } } },
      }),
    ]);
    const fraction = taskFractions(tasks.map((t) => ({ ...t, plannedQty: Number(t.plannedQty), doneQty: Number(t.doneQty) })));
    const billedQty = new Map<string, number>();
    const billedAmount = new Map<string, number>();
    const invoiceOf = new Map<string, { id: string; number: string | null }>();
    for (const b of billed) {
      billedAmount.set(b.transaction.boqId!, round2((billedAmount.get(b.transaction.boqId!) ?? 0) + Number(b.amount)));
      if (b.boqItemId) billedQty.set(b.boqItemId, round3((billedQty.get(b.boqItemId) ?? 0) + Number(b.quantity)));
      if (b.milestoneId) invoiceOf.set(b.milestoneId, { id: b.transaction.id, number: b.transaction.reference });
    }

    return rows.map((row) => {
      const discountPct = Number(row.discountPct);
      const items = row.items.map((i): BoqItemView => {
        const links = i.tasks.map((l) => ({ taskId: l.taskId, name: l.task.name, quantity: Number(l.quantity), progress: round2((fraction.get(l.taskId) ?? 0) * 100) }));
        const doneQty = links.length
          ? i.tasks.reduce((s, l) => s + Number(l.quantity) * (fraction.get(l.taskId) ?? 0), 0)
          : i.measurements.reduce((s, m) => s + Number(m.quantity), 0);
        return {
          id: i.id,
          version: i.version,
          sectionId: i.sectionId,
          code: i.code,
          name: i.name,
          description: i.description,
          unit: i.unit,
          nos: num(i.nos),
          length: num(i.length),
          width: num(i.width),
          height: num(i.height),
          quantity: Number(i.quantity),
          unitCost: Number(i.unitCost),
          markupPct: Number(i.markupPct),
          saleRate: Number(i.saleRate),
          gstRate: Number(i.gstRate),
          hsn: i.hsn,
          costCodeId: i.costCodeId,
          components: i.components.map((c) => ({ kind: c.kind as BoqComponentKind, name: c.name, unit: c.unit, quantity: Number(c.quantity), rate: Number(c.rate) })),
          amount: boqAmount(Number(i.quantity), Number(i.saleRate), discountPct),
          links,
          doneQty: round3(doneQty),
          measured: !links.length && i.measurements.length > 0,
          billedQty: billedQty.get(i.id) ?? 0,
        };
      });
      const sum = (f: (i: BoqItemView) => number) => round2(items.reduce((s, i) => s + f(i), 0));
      const value = sum((i) => i.amount);
      // Work beyond the BOQ quantity isn't worth more to the client until the BOQ is revised.
      const workDone = sum((i) => boqAmount(Math.min(i.doneQty, i.quantity), i.saleRate, discountPct));
      const billedTotal = billedAmount.get(row.id) ?? 0;
      return {
        row,
        items,
        milestones: row.milestones.map((m) => ({
          id: m.id,
          name: m.name,
          pct: num(m.pct),
          amount: m.pct === null ? Number(m.amount) : round2((value * Number(m.pct)) / 100),
          gstRate: Number(m.gstRate),
          hsn: m.hsn,
          dueDate: isoDate(m.dueDate),
          invoice: invoiceOf.get(m.id) ?? null,
        })),
        totals: {
          value,
          cost: sum((i) => i.quantity * i.unitCost),
          gst: sum((i) => (i.amount * i.gstRate) / 100),
          workDone,
          billed: billedTotal,
          unbilled: round2(workDone - billedTotal),
          progress: value > 0 ? round2((workDone / value) * 100) : 0,
        },
      };
    });
  }

  async one(member: MemberContext, projectId: string, boqId: string, opts: { exceptInvoice?: string } = {}) {
    const [boq] = await this.load({ id: boqId, companyId: member.companyId, projectId }, opts);
    if (!boq) throw new NotFoundException('BOQ not found');
    return boq;
  }

  /** Loads a BOQ to change it or bill from it, one person at a time. */
  async locked(member: MemberContext, projectId: string, boqId: string, opts: { exceptInvoice?: string } = {}) {
    await lockKey(this.prisma, `boq:${boqId}`);
    return this.one(member, projectId, boqId, opts);
  }

  listRow({ row, totals, items }: LoadedBoq): BoqListRow {
    return {
      id: row.id,
      number: row.number,
      title: row.title,
      date: isoDate(row.date)!,
      client: row.client && { id: row.client.id, name: row.client.name },
      status: row.status as BoqStatus,
      revision: row.revision,
      itemCount: items.length,
      totals,
    };
  }

  async detail(member: MemberContext, projectId: string, boqId: string): Promise<BoqDetail> {
    const boq = await this.one(member, projectId, boqId);
    const [revisions, company] = await Promise.all([
      this.prisma.boqRevision.findMany({ where: { boqId }, orderBy: { revision: 'desc' }, omit: { snapshot: true } }),
      this.prisma.company.findUniqueOrThrow({ where: { id: member.companyId }, select: { gstin: true } }),
    ]);
    const names = await userNames(this.prisma, revisions.map((r) => r.agreedById));
    const { row } = boq;
    const { itemCount: _count, ...head } = this.listRow(boq);
    return {
      ...head,
      version: row.version,
      discountPct: Number(row.discountPct),
      retentionPct: Number(row.retentionPct),
      terms: row.terms,
      notes: row.notes,
      agreedAt: row.agreedAt?.toISOString() ?? null,
      interState: isInterState(company.gstin, row.client?.gstin),
      sections: row.sections.map((s) => ({ id: s.id, name: s.name })),
      items: boq.items,
      milestones: boq.milestones,
      revisions: revisions.map((r) => ({
        revision: r.revision,
        value: Number(r.value),
        note: r.note,
        agreedAt: r.createdAt.toISOString(),
        agreedBy: r.agreedById ? names.get(r.agreedById) ?? null : null,
      })),
    };
  }

  // ---------- BOQ ----------

  async create(member: MemberContext, projectId: string, body: z.output<typeof boqSchema>) {
    await this.assertClient(member, body.clientId);
    const number = await claimDocNumber(this.prisma, member.companyId, 'BOQ', body.number);
    const { id } = await this.prisma.boq.create({ data: { ...body, number, companyId: member.companyId, projectId, createdById: member.userId } });
    await this.log(member, id, 'create', { ...body, number });
    return id;
  }

  async update(member: MemberContext, projectId: string, boqId: string, body: z.output<typeof boqSchema>) {
    const boq = await this.locked(member, projectId, boqId);
    this.assertDraft(boq);
    await this.assertClient(member, body.clientId);
    if (boq.totals.billed > 0) {
      if (body.discountPct !== Number(boq.row.discountPct)) throw fieldError('discountPct', 'Part of this BOQ is already billed at this discount');
      if (body.clientId !== boq.row.clientId) throw fieldError('clientId', 'This client is already billed from the BOQ');
    }
    await claimVersion(this.prisma, 'boq', boqId);
    const number = body.number && body.number !== boq.row.number ? await claimDocNumber(this.prisma, member.companyId, 'BOQ', body.number) : boq.row.number;
    await this.prisma.boq.update({ where: { id: boqId }, data: { ...body, number } });
    await this.log(member, boqId, 'update', body);
  }

  async remove(member: MemberContext, projectId: string, boqId: string) {
    const boq = await this.locked(member, projectId, boqId);
    if (boq.totals.billed > 0) throw new BadRequestException('Bills were raised from this BOQ. Delete them first');
    await this.prisma.proformaInvoice.updateMany({ where: { boqId, status: 'open' }, data: { status: 'cancelled' } });
    // Its tasks no longer carry out anything.
    await this.prisma.taskBoqItem.deleteMany({ where: { item: { boqId } } });
    await this.prisma.boq.update({ where: { id: boqId }, data: { deletedAt: new Date() } });
    await this.log(member, boqId, 'delete');
  }

  /** The client agreed: keeps a copy, and locks the items until the next revision. */
  async agree(member: MemberContext, projectId: string, boqId: string, note: string | null) {
    const boq = await this.locked(member, projectId, boqId);
    this.assertDraft(boq);
    if (!boq.row.clientId) throw new BadRequestException('Pick the client before marking the BOQ as agreed');
    if (!boq.items.length) throw new BadRequestException('Add at least one item first');
    const empty = boq.items.find((i) => i.quantity <= 0 || i.saleRate <= 0);
    if (empty) throw new BadRequestException(`${empty.name} has no ${empty.quantity <= 0 ? 'quantity' : 'sale rate'}`);
    if (boq.totals.billed > boq.totals.value) throw new BadRequestException(`${formatInr(boq.totals.billed)} is already billed, more than this BOQ’s value`);
    this.assertMilestonesFit(boq.milestones, boq.totals.value);
    const revision = boq.row.revision + 1;
    await claimVersion(this.prisma, 'boq', boqId);
    await this.prisma.boq.update({ where: { id: boqId }, data: { status: 'agreed', revision, agreedValue: boq.totals.value, agreedAt: new Date() } });
    const snapshot = {
      title: boq.row.title,
      discountPct: Number(boq.row.discountPct),
      sections: boq.row.sections.map((s) => ({ id: s.id, name: s.name })),
      items: boq.items.map(({ links: _l, doneQty: _d, measured: _m, billedQty: _b, version: _v, ...item }) => item),
      milestones: boq.milestones.map(({ invoice: _i, ...m }) => m),
    };
    await this.prisma.boqRevision.create({ data: { boqId, revision, value: boq.totals.value, note, agreedById: member.userId, snapshot: snapshot as unknown as Prisma.InputJsonValue } });
    await this.log(member, boqId, 'agree', { revision, value: boq.totals.value, note });
  }

  /** Opens an agreed BOQ for changes. The agreed copy stands until the client agrees to the new one. */
  async revise(member: MemberContext, projectId: string, boqId: string) {
    const boq = await this.locked(member, projectId, boqId);
    if (boq.row.status !== 'agreed') throw new BadRequestException('This BOQ is already open for changes');
    await claimVersion(this.prisma, 'boq', boqId);
    await this.prisma.boq.update({ where: { id: boqId }, data: { status: 'draft' } });
    await this.log(member, boqId, 'revise', { revision: boq.row.revision + 1 });
  }

  // ---------- Sections and items ----------

  async addSection(member: MemberContext, projectId: string, boqId: string, name: string) {
    const boq = await this.locked(member, projectId, boqId);
    this.assertDraft(boq);
    const { id } = await this.prisma.boqSection.create({ data: { boqId, name, sort: boq.row.sections.length } });
    return { id };
  }

  async renameSection(member: MemberContext, projectId: string, boqId: string, sectionId: string, name: string) {
    const boq = await this.locked(member, projectId, boqId);
    this.assertDraft(boq);
    this.section(boq, sectionId);
    await this.prisma.boqSection.update({ where: { id: sectionId }, data: { name } });
  }

  /** The section's items stay in the BOQ, without a section. */
  async removeSection(member: MemberContext, projectId: string, boqId: string, sectionId: string) {
    const boq = await this.locked(member, projectId, boqId);
    this.assertDraft(boq);
    this.section(boq, sectionId);
    await this.prisma.boqSection.delete({ where: { id: sectionId } });
  }

  async addItem(member: MemberContext, projectId: string, boqId: string, body: BoqItemBody) {
    const boq = await this.locked(member, projectId, boqId);
    this.assertDraft(boq);
    if (body.sectionId) this.section(boq, body.sectionId);
    await this.assertCostCodes(member, [body.costCodeId]);
    const { data, components } = itemData(body);
    const { id } = await this.prisma.boqItem.create({ data: { ...data, boqId, sort: (boq.row.items.at(-1)?.sort ?? -1) + 1, components: { create: components } } });
    await this.log(member, boqId, 'item_add', { name: body.name, quantity: data.quantity, saleRate: data.saleRate });
    return { id };
  }

  async updateItem(member: MemberContext, projectId: string, boqId: string, itemId: string, body: BoqItemBody) {
    const boq = await this.locked(member, projectId, boqId);
    this.assertDraft(boq);
    const now = this.item(boq, itemId);
    if (body.sectionId) this.section(boq, body.sectionId);
    await this.assertCostCodes(member, [body.costCodeId]);
    const { data, components } = itemData(body);
    if (now.billedQty > 0) {
      if (data.quantity < now.billedQty) throw fieldError('quantity', `${fmtQty(now.billedQty)} ${now.unit} is already billed`);
      if (data.saleRate !== now.saleRate) throw fieldError('saleRate', 'This item is already billed at its present rate. Add a new item for the new rate');
      if (data.unit !== now.unit) throw fieldError('unit', 'This item is already billed in this unit');
    }
    const allocated = round3(now.links.reduce((s, l) => s + l.quantity, 0));
    if (data.quantity < allocated) throw fieldError('quantity', `${fmtQty(allocated)} ${now.unit} is given to tasks; lower that first`);
    await claimVersion(this.prisma, 'boqItem', itemId);
    await this.prisma.boqItemComponent.deleteMany({ where: { itemId } });
    await this.prisma.boqItem.update({ where: { id: itemId }, data: { ...data, components: { create: components } } });
    await this.log(member, boqId, 'item_update', { name: body.name, quantity: data.quantity, saleRate: data.saleRate, unitCost: data.unitCost });
  }

  async removeItem(member: MemberContext, projectId: string, boqId: string, itemId: string) {
    const boq = await this.locked(member, projectId, boqId);
    this.assertDraft(boq);
    const item = this.item(boq, itemId);
    if (item.billedQty > 0) throw new BadRequestException('This item is already billed, so it can’t be removed');
    if (item.links.length || item.measured) throw new BadRequestException('Work is recorded on this item. Remove its tasks or measurements first');
    await this.prisma.boqItem.delete({ where: { id: itemId } });
    await this.log(member, boqId, 'item_delete', { name: item.name });
  }

  /** Adds items read from Excel, making the sections they name. */
  async importItems(member: MemberContext, projectId: string, boqId: string, rows: (Omit<BoqItemBody, 'sectionId' | 'components'> & { section: string | null })[]) {
    const boq = await this.locked(member, projectId, boqId);
    this.assertDraft(boq);
    await this.assertCostCodes(member, rows.map((r) => r.costCodeId));
    const sections = new Map(boq.row.sections.map((s) => [s.name.toLowerCase(), s.id]));
    for (const name of new Set(rows.map((r) => r.section).filter((s): s is string => !!s))) {
      if (sections.has(name.toLowerCase())) continue;
      const s = await this.prisma.boqSection.create({ data: { boqId, name, sort: sections.size } });
      sections.set(name.toLowerCase(), s.id);
    }
    const start = (boq.row.items.at(-1)?.sort ?? -1) + 1;
    await this.prisma.boqItem.createMany({
      data: rows.map(({ section, ...r }, i) => ({ ...itemData({ ...r, sectionId: section ? sections.get(section.toLowerCase())! : null, components: [] }).data, boqId, sort: start + i })),
    });
    await this.log(member, boqId, 'import', { items: rows.length });
    return { count: rows.length };
  }

  // ---------- Work done ----------

  /** The tasks that carry out an item, each with its part of the quantity. */
  async setLinks(member: MemberContext, projectId: string, boqId: string, itemId: string, { links }: z.output<typeof boqLinksSchema>) {
    const boq = await this.locked(member, projectId, boqId);
    const item = this.item(boq, itemId);
    if (links.length && item.measured) throw new BadRequestException('Quantities were measured on this item. Remove them to follow tasks instead');
    const total = round3(links.reduce((s, l) => s + l.quantity, 0));
    if (total > item.quantity) throw fieldError('links', `The tasks add up to ${fmtQty(total)} ${item.unit}, but the item has ${fmtQty(item.quantity)}`);
    const found = await this.prisma.task.findMany({ where: { id: { in: links.map((l) => l.taskId) }, projectId, deletedAt: null }, select: { id: true } });
    if (found.length !== links.length) throw fieldError('links', 'Pick tasks of this project');
    await this.prisma.taskBoqItem.deleteMany({ where: { boqItemId: itemId } });
    await this.prisma.taskBoqItem.createMany({ data: links.map((l) => ({ ...l, boqItemId: itemId })) });
    await this.assertStillCovered(member, projectId, boqId, item);
    await this.log(member, boqId, 'links', { name: item.name, tasks: links.length });
  }

  async measurements(member: MemberContext, projectId: string, boqId: string, itemId: string) {
    this.item(await this.one(member, projectId, boqId), itemId);
    const rows = await this.prisma.boqMeasurement.findMany({ where: { boqItemId: itemId }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] });
    const names = await userNames(this.prisma, rows.map((r) => r.createdById));
    return rows.map((r) => ({ id: r.id, date: isoDate(r.date)!, quantity: Number(r.quantity), note: r.note, by: r.createdById ? names.get(r.createdById) ?? null : null }));
  }

  async measure(member: MemberContext, projectId: string, boqId: string, itemId: string, body: z.output<typeof boqMeasurementSchema>) {
    const boq = await this.locked(member, projectId, boqId);
    const item = this.item(boq, itemId);
    if (item.links.length) throw new BadRequestException('This item follows its tasks. Record progress on them');
    if (body.date > todayDate()) throw fieldError('date', 'Work can’t be measured for a future date');
    await this.workflow.assertDate(member, body.date);
    await this.prisma.boqMeasurement.create({ data: { ...body, boqItemId: itemId, createdById: member.userId } });
    await this.log(member, boqId, 'measure', { name: item.name, ...body });
  }

  async removeMeasurement(member: MemberContext, projectId: string, boqId: string, itemId: string, id: string) {
    const item = this.item(await this.locked(member, projectId, boqId), itemId);
    const { count } = await this.prisma.boqMeasurement.deleteMany({ where: { id, boqItemId: itemId } });
    if (!count) throw new NotFoundException('Measurement not found');
    await this.assertStillCovered(member, projectId, boqId, item);
    await this.log(member, boqId, 'measure_delete', { name: item.name });
  }

  // ---------- Milestones ----------

  async saveMilestone(member: MemberContext, projectId: string, boqId: string, id: string | null, body: z.output<typeof boqMilestoneSchema>) {
    const boq = await this.locked(member, projectId, boqId);
    if (id) this.openMilestone(boq, id);
    const amount = body.pct === null ? body.amount! : round2((boq.totals.value * body.pct) / 100);
    if (amount <= 0) throw fieldError('pct', 'Add the BOQ items first: a percentage of nothing is nothing');
    this.assertMilestonesFit([...boq.milestones.filter((m) => m.id !== id), { amount }], boq.totals.value);
    if (id) await this.prisma.boqMilestone.update({ where: { id }, data: body });
    else await this.prisma.boqMilestone.create({ data: { ...body, boqId, sort: (boq.row.milestones.at(-1)?.sort ?? -1) + 1 } });
    await this.log(member, boqId, id ? 'milestone_update' : 'milestone_add', body);
  }

  async removeMilestone(member: MemberContext, projectId: string, boqId: string, id: string) {
    const boq = await this.locked(member, projectId, boqId);
    const m = this.openMilestone(boq, id);
    await this.prisma.boqMilestone.delete({ where: { id } });
    await this.log(member, boqId, 'milestone_delete', { name: m.name });
  }

  // ---------- Checks ----------

  item(boq: LoadedBoq, id: string) {
    const item = boq.items.find((i) => i.id === id);
    if (!item) throw new NotFoundException('Item not found');
    return item;
  }

  private section(boq: LoadedBoq, id: string) {
    if (!boq.row.sections.some((s) => s.id === id)) throw fieldError('sectionId', 'Pick a section of this BOQ');
  }

  private openMilestone(boq: LoadedBoq, id: string) {
    const m = boq.milestones.find((x) => x.id === id);
    if (!m) throw new NotFoundException('Milestone not found');
    if (m.invoice) throw new BadRequestException(`This milestone is billed on ${m.invoice.number ?? 'an invoice'}`);
    return m;
  }

  private assertDraft(boq: LoadedBoq) {
    if (boq.row.status === 'agreed') throw new BadRequestException('The client agreed this BOQ, so it’s locked. Start a revision to change it');
  }

  private assertMilestonesFit(milestones: { amount: number }[], value: number) {
    const total = round2(milestones.reduce((s, m) => s + m.amount, 0));
    if (total > value) throw fieldError('amount', `Milestones would add up to ${formatInr(total)}, more than the BOQ value of ${formatInr(value)}`);
  }

  /** Work done can't be taken back below what is already billed. */
  private async assertStillCovered(member: MemberContext, projectId: string, boqId: string, before: BoqItemView) {
    const item = this.item(await this.one(member, projectId, boqId), before.id);
    if (item.doneQty < before.doneQty && item.doneQty < item.billedQty) throw new BadRequestException(`${fmtQty(item.billedQty)} ${item.unit} is already billed, but that would leave only ${fmtQty(item.doneQty)} done`);
  }

  private async assertClient(member: MemberContext, clientId: string | null) {
    if (clientId && !(await this.prisma.party.count({ where: { id: clientId, companyId: member.companyId, type: 'client', deletedAt: null } }))) throw fieldError('clientId', 'Pick a client');
  }

  private async assertCostCodes(member: MemberContext, ids: (string | null)[]) {
    const wanted = [...new Set(ids.filter((id): id is string => !!id))];
    if (wanted.length && (await this.prisma.costCode.count({ where: { id: { in: wanted }, companyId: member.companyId, deletedAt: null } })) !== wanted.length) throw fieldError('costCodeId', 'Pick a valid cost code');
  }

  private log(member: MemberContext, boqId: string, action: string, changes?: object) {
    return this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'boq', entityId: boqId, action, changes });
  }
}

function itemData(body: BoqItemBody) {
  const { components, quantity: _q, unitCost: _c, markupPct: _m, saleRate: _s, ...rest } = body;
  const f = computeBoqItem(body);
  return {
    data: { ...rest, quantity: f.quantity, unitCost: f.unitCost, markupPct: f.markupPct, saleRate: f.saleRate },
    components: components.map((c, sort) => ({ ...c, sort })),
  };
}
