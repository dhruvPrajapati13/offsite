import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Response } from 'express';
import type { z } from 'zod';
import {
  computeMaterialBill,
  type entryListQuerySchema,
  type receivedSchema,
  type transferInSchema,
  type transferOutSchema,
  type usageSchema,
} from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../common/audit.service.js';
import { isoDate, num } from '../common/assert.js';
import { nextCursor, page, type PageQuery } from '../common/paging.js';
import { userNames } from '../common/names.js';
import type { MemberContext } from '../common/request-context.js';
import { getAccessibleProject } from '../common/project-access.js';
import { AttachmentsService } from '../files/attachments.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { lockStock } from '../common/locks.js';
import { claimDocNumber } from '../common/numbering.js';
import { fieldError, type Tx } from './common.js';
import { StockService } from './stock.service.js';
import { entryCounterpart, entryNames, openRequestLines, pendingTransfers } from './queries.js';

type ReceivedBody = z.output<typeof receivedSchema>;
type UsageBody = z.output<typeof usageSchema>;
type TransferOutBody = z.output<typeof transferOutSchema>;
type TransferInBody = z.output<typeof transferInSchema>;
type ListQuery = z.output<typeof entryListQuerySchema>;

const ENTRY_INCLUDE = {
  lines: {
    include: {
      material: { select: { id: true, name: true, unit: true } },
      requestLine: { select: { id: true, request: { select: { id: true, number: true } } } },
    },
    orderBy: { sort: 'asc' as const },
  },
} as const;
type EntryRow = Prisma.MaterialEntryGetPayload<{ include: typeof ENTRY_INCLUDE }>;

/** Stock movements on a project: material received (GRN), used, wasted, transferred out and in. */
@Injectable()
export class MaterialEntriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly attachments: AttachmentsService,
    private readonly audit: AuditService,
  ) {}

  /** Material received at site, against approved request lines or freely. */
  async received(member: MemberContext, projectId: string, body: ReceivedBody, opts: { tx?: Prisma.TransactionClient; billId?: string } = {}) {
    const write = async (tx: Prisma.TransactionClient) => {
      await this.stock.assertMaterials(tx, member.companyId, body.lines.map((l) => l.materialId));
      await this.assertParty(tx, member, body.partyId);
      const lineIds = body.lines.map((l) => l.requestLineId).filter(Boolean) as string[];
      if (lineIds.length) {
        const reqLines = await tx.materialRequestLine.findMany({
          where: { id: { in: lineIds }, request: { companyId: member.companyId, projectId, status: 'approved', deletedAt: null } },
          select: { id: true, materialId: true },
        });
        const byId = new Map(reqLines.map((l) => [l.id, l.materialId]));
        body.lines.forEach((l, i) => {
          if (l.requestLineId && byId.get(l.requestLineId) !== l.materialId) throw fieldError(`lines.${i}.requestLineId`, 'Pick an approved request item of this project');
        });
      }
      const number = await claimDocNumber(tx, member.companyId, 'GRN', body.number);
      const e = await tx.materialEntry.create({
        data: {
          companyId: member.companyId,
          projectId,
          type: 'received',
          number,
          date: body.date,
          partyId: body.partyId,
          deliveryChallan: body.deliveryChallan,
          vehicleNo: body.vehicleNo,
          notes: body.notes,
          billId: opts.billId ?? null,
          createdById: member.userId,
          lines: {
            create: body.lines.map((l, i) => ({ materialId: l.materialId, quantity: l.quantity, specs: l.specs, requestLineId: l.requestLineId, sort: i })),
          },
        },
        include: { lines: { orderBy: { sort: 'asc' } } },
      });
      await this.stock.ensureOnProject(tx, projectId, body.lines.map((l) => l.materialId));
      await this.linkParty(tx, projectId, body.partyId);
      await this.attachments.claim(body.attachmentIds, { companyId: member.companyId, projectId, userId: member.userId }, { type: 'material_entry', id: e.id }, tx);
      return e;
    };
    const e = opts.tx ? await write(opts.tx) : await this.prisma.$transaction(write);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'material_entry', entityId: e.id, action: 'received', changes: body });
    return e;
  }

  async usage(member: MemberContext, projectId: string, body: UsageBody) {
    const id = await this.prisma.$transaction(async (tx) => {
      await this.stock.assertMaterials(tx, member.companyId, body.lines.map((l) => l.materialId));
      if (body.taskId && !(await tx.task.count({ where: { id: body.taskId, projectId, deletedAt: null } }))) {
        throw fieldError('taskId', 'Pick a task of this project');
      }
      await this.stock.assertAvailable(tx, projectId, body.lines);
      const e = await tx.materialEntry.create({
        data: {
          companyId: member.companyId,
          projectId,
          type: body.type,
          date: body.date,
          taskId: body.type === 'used' ? body.taskId : null,
          equipment: body.type === 'used' ? body.equipment : null,
          notes: body.notes,
          createdById: member.userId,
          lines: { create: body.lines.map((l, i) => ({ materialId: l.materialId, quantity: l.quantity, sort: i })) },
        },
      });
      await this.attachments.claim(body.attachmentIds, { companyId: member.companyId, projectId, userId: member.userId }, { type: 'material_entry', id: e.id }, tx);
      return e.id;
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'material_entry', entityId: id, action: body.type, changes: body });
    return this.detail(member, projectId, id);
  }

  /** Sends material to another project; it shows there under "Pending to receive" until received. */
  async transferOut(member: MemberContext, projectId: string, body: TransferOutBody) {
    if (body.toProjectId === projectId) throw fieldError('toProjectId', 'Pick another project');
    const target = await getAccessibleProject(this.prisma, member, body.toProjectId).catch(() => {
      throw fieldError('toProjectId', 'Pick a project you can open');
    });
    const id = await this.prisma.$transaction(async (tx) => {
      await this.stock.assertMaterials(tx, member.companyId, body.lines.map((l) => l.materialId));
      await this.assertCostCode(tx, member, body.costCodeId);
      await this.stock.assertAvailable(tx, projectId, body.lines);
      const totals = computeMaterialBill({ lines: body.lines, charges: body.charges });
      const number = await claimDocNumber(tx, member.companyId, 'DC', body.number);
      const materials = new Map(
        (await tx.material.findMany({ where: { id: { in: body.lines.map((l) => l.materialId) } }, select: { id: true, name: true, unit: true } })).map((m) => [m.id, m]),
      );
      const t = await tx.transaction.create({
        data: {
          companyId: member.companyId,
          projectId,
          type: 'material_transfer',
          date: body.date,
          costCodeId: body.costCodeId,
          reference: number,
          notes: `To ${target.name}${body.notes ? ` · ${body.notes}` : ''}`,
          subtotal: totals.subtotal,
          cgst: totals.cgst,
          sgst: totals.sgst,
          total: totals.total,
          extras: { charges: totals.charges, discount: 0, deduction: 0, roundOff: 0 },
          createdById: member.userId,
          items: {
            create: body.lines.map((l, i) => ({
              description: materials.get(l.materialId)?.name ?? 'Material',
              unit: materials.get(l.materialId)?.unit,
              quantity: l.quantity,
              rate: l.rate,
              gstRate: l.gstRate,
              discount: l.discount,
              amount: totals.lines[i].taxable,
              materialId: l.materialId,
              sort: i,
            })),
          },
        },
      });
      const e = await tx.materialEntry.create({
        data: {
          companyId: member.companyId,
          projectId,
          type: 'transfer_out',
          number,
          date: body.date,
          toProjectId: body.toProjectId,
          reference: body.reference,
          eWayBillNo: body.eWayBillNo,
          vehicleNo: body.vehicleNo,
          costCodeId: body.costCodeId,
          notes: body.notes,
          charges: totals.charges,
          transactionId: t.id,
          createdById: member.userId,
          lines: {
            create: body.lines.map((l, i) => ({
              materialId: l.materialId,
              quantity: l.quantity,
              rate: l.rate,
              gstRate: l.gstRate,
              discount: l.discount,
              amount: totals.lines[i].amount,
              sort: i,
            })),
          },
        },
      });
      await this.attachments.claim(body.attachmentIds, { companyId: member.companyId, projectId, userId: member.userId }, { type: 'material_entry', id: e.id }, tx);
      return e.id;
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'material_entry', entityId: id, action: 'transfer_out', changes: body });
    return this.detail(member, projectId, id);
  }

  /** Receives a transfer sent to this project. Defective quantity is recorded but not added to stock. */
  async transferIn(member: MemberContext, projectId: string, outId: string, body: TransferInBody) {
    const out = await this.prisma.materialEntry.findFirst({
      where: { id: outId, companyId: member.companyId, toProjectId: projectId, type: 'transfer_out', deletedAt: null },
      include: { lines: { orderBy: { sort: 'asc' } } },
    });
    if (!out) throw new NotFoundException('Transfer not found');
    const defect = new Map(body.lines.map((l) => [l.materialId, l.defectQty]));
    const id = await this.prisma.$transaction(async (tx) => {
      // The sender's lock: the transfer can't be deleted, or received by someone else, meanwhile.
      await lockStock(tx, out.projectId);
      if (await tx.materialEntry.count({ where: { id: out.id, deletedAt: { not: null } } })) throw new NotFoundException('Transfer not found');
      if (await tx.materialEntry.count({ where: { sourceEntryId: out.id, deletedAt: null } })) throw new BadRequestException('This transfer has already been received');
      await this.assertCostCode(tx, member, body.costCodeId);
      out.lines.forEach((l, i) => {
        if ((defect.get(l.materialId) ?? 0) > Number(l.quantity)) throw fieldError(`lines.${i}.defectQty`, 'More than was sent');
      });
      const e = await tx.materialEntry.create({
        data: {
          companyId: member.companyId,
          projectId,
          type: 'transfer_in',
          number: out.number,
          date: body.date,
          sourceEntryId: out.id,
          costCodeId: body.costCodeId,
          notes: body.notes,
          createdById: member.userId,
          lines: {
            create: out.lines.map((l, i) => ({
              materialId: l.materialId,
              quantity: l.quantity,
              defectQty: defect.get(l.materialId) ?? 0,
              rate: l.rate,
              gstRate: l.gstRate,
              discount: l.discount,
              amount: l.amount,
              sort: i,
            })),
          },
        },
      });
      await this.stock.ensureOnProject(tx, projectId, out.lines.map((l) => l.materialId));
      await this.attachments.claim(body.attachmentIds, { companyId: member.companyId, projectId, userId: member.userId }, { type: 'material_entry', id: e.id }, tx);
      return e.id;
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'material_entry', entityId: id, action: 'transfer_in', changes: body });
    return this.detail(member, projectId, id);
  }

  /** "Pending to receive": transfers sent here, and approved request items not fully received. */
  async pendingReceive(member: MemberContext, projectId: string) {
    const [transfers, open] = await Promise.all([pendingTransfers(this.prisma, member.companyId, projectId), openRequestLines(this.prisma, member.companyId, projectId)]);
    const partyIds = [...new Set(open.map((o) => o.line.orderedPartyId).filter(Boolean))] as string[];
    const parties = new Map((await this.prisma.party.findMany({ where: { id: { in: partyIds } }, select: { id: true, name: true } })).map((p) => [p.id, p]));
    const groups = new Map<string, { vendor: { id: string; name: string } | null; lines: unknown[] }>();
    for (const o of open) {
      const key = o.line.orderedPartyId ?? '';
      const g = groups.get(key) ?? { vendor: o.line.orderedPartyId ? parties.get(o.line.orderedPartyId) ?? null : null, lines: [] };
      g.lines.push({
        lineId: o.line.id,
        requestId: o.line.request.id,
        number: o.line.request.number,
        date: isoDate(o.line.request.date),
        material: { id: o.line.material.id, name: o.line.material.name, unit: o.line.material.unit },
        quantity: Number(o.line.quantity),
        received: o.received,
        remaining: o.remaining,
        orderedAt: o.line.orderedAt,
      });
      groups.set(key, g);
    }
    return {
      transfers: transfers.map((t) => ({
        entryId: t.id,
        number: t.number,
        date: isoDate(t.date),
        fromProject: t.project,
        vehicleNo: t.vehicleNo,
        lines: t.lines.map((l) => ({ material: l.material, quantity: Number(l.quantity) })),
      })),
      requestItems: [...groups.values()].sort((a, b) => (a.vendor ? 0 : 1) - (b.vendor ? 0 : 1)),
    };
  }

  /** Recent entries, newest first. */
  async list(member: MemberContext, projectId: string, q: ListQuery & PageQuery, res: Response) {
    const found = await this.prisma.materialEntry.findMany({
      where: {
        companyId: member.companyId,
        projectId,
        deletedAt: null,
        ...(q.type ? { type: q.type } : {}),
        ...(q.materialId ? { lines: { some: { materialId: q.materialId } } } : {}),
        ...(q.from || q.to ? { date: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) } } : {}),
      },
      include: ENTRY_INCLUDE,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      ...page(q),
    });
    const rows = nextCursor(res, found, q);
    const [names, users] = await Promise.all([entryNames(this.prisma, rows), userNames(this.prisma, rows.map((r) => r.createdById))]);
    return rows.map((r) => this.toDto(r, names, users));
  }

  async detail(member: MemberContext, projectId: string, entryId: string) {
    const r = await this.prisma.materialEntry.findFirst({ where: { id: entryId, companyId: member.companyId, projectId, deletedAt: null }, include: ENTRY_INCLUDE });
    if (!r) throw new NotFoundException('Entry not found');
    const [names, users, files, received] = await Promise.all([
      entryNames(this.prisma, [r]),
      userNames(this.prisma, [r.createdById]),
      this.attachments.listFor('material_entry', [r.id]),
      r.type === 'transfer_out' ? this.prisma.materialEntry.findFirst({ where: { sourceEntryId: r.id, deletedAt: null }, select: { id: true, date: true } }) : null,
    ]);
    const costCode = r.costCodeId ? await this.prisma.costCode.findUnique({ where: { id: r.costCodeId }, select: { id: true, code: true, name: true } }) : null;
    return {
      ...this.toDto(r, names, users),
      costCode,
      attachments: files.get(r.id) ?? [],
      receivedOn: received ? isoDate(received.date) : null,
    };
  }

  /**
   * Deletes an entry. Refused when it would leave negative stock, when a bill covers it, or when a transfer has
   * already been received. A transfer's or return's money entry goes with it.
   */
  async remove(member: MemberContext, projectId: string, entryId: string, opts: { fromBill?: boolean; tx?: Prisma.TransactionClient } = {}) {
    const work = async (tx: Prisma.TransactionClient) => {
      await lockStock(tx, projectId);
      const e = await tx.materialEntry.findFirst({
        where: { id: entryId, companyId: member.companyId, projectId, deletedAt: null },
        include: { lines: true },
      });
      if (!e) throw new NotFoundException('Entry not found');
      if (e.billId && !opts.fromBill) throw new BadRequestException('This was received through a purchase bill; delete the bill instead');
      if (e.type === 'returned' && !opts.fromBill) throw new BadRequestException('Delete this return from the Transactions tab');
      if (e.lines.some((l) => l.billedById)) throw new BadRequestException('This receipt is on a purchase bill; delete the bill first');
      if (e.type === 'transfer_out' && (await tx.materialEntry.count({ where: { sourceEntryId: e.id, deletedAt: null } }))) {
        throw new BadRequestException('The other project has already received this transfer');
      }
      if (e.type === 'received' || e.type === 'transfer_in') {
        await this.stock.assertRemovable(tx, projectId, e.id, e.lines.map((l) => l.materialId));
      }
      await tx.materialEntry.update({ where: { id: e.id }, data: { deletedAt: new Date() } });
      if (e.transactionId) await tx.transaction.update({ where: { id: e.transactionId }, data: { deletedAt: new Date() } });
    };
    if (opts.tx) await work(opts.tx);
    else await this.prisma.$transaction(work);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'material_entry', entityId: entryId, action: 'delete' });
  }

  toDto(r: EntryRow, names: Awaited<ReturnType<typeof entryNames>>, users: Map<string, string>) {
    return {
      id: r.id,
      type: r.type,
      number: r.number,
      date: isoDate(r.date),
      party: r.partyId ? names.party.get(r.partyId) ?? null : null,
      toProject: r.toProjectId ? names.project.get(r.toProjectId) ?? null : null,
      fromProject: r.sourceEntryId ? names.source.get(r.sourceEntryId)?.project ?? null : null,
      task: r.taskId ? names.task.get(r.taskId) ?? null : null,
      counterpart: entryCounterpart(r, names),
      equipment: r.equipment,
      deliveryChallan: r.deliveryChallan,
      vehicleNo: r.vehicleNo,
      eWayBillNo: r.eWayBillNo,
      reference: r.reference,
      notes: r.notes,
      charges: num(r.charges)!,
      billId: r.billId,
      transactionId: r.transactionId,
      createdByName: users.get(r.createdById) ?? null,
      createdAt: r.createdAt,
      lines: r.lines.map((l) => ({
        id: l.id,
        material: l.material,
        quantity: Number(l.quantity),
        defectQty: Number(l.defectQty),
        rate: num(l.rate),
        gstRate: Number(l.gstRate),
        discount: Number(l.discount),
        amount: num(l.amount),
        specs: l.specs,
        request: l.requestLine ? { lineId: l.requestLine.id, id: l.requestLine.request.id, number: l.requestLine.request.number } : null,
        billed: !!l.billedById,
      })),
    };
  }

  private async assertParty(tx: Tx, member: MemberContext, partyId: string | null) {
    if (partyId && !(await tx.party.count({ where: { id: partyId, companyId: member.companyId, deletedAt: null } }))) throw fieldError('partyId', 'Pick a valid party');
  }

  private async assertCostCode(tx: Tx, member: MemberContext, costCodeId: string | null) {
    if (costCodeId && !(await tx.costCode.count({ where: { id: costCodeId, companyId: member.companyId, deletedAt: null } }))) {
      throw fieldError('costCodeId', 'Pick a valid cost code');
    }
  }

  private async linkParty(tx: Tx, projectId: string, partyId: string | null) {
    if (!partyId) return;
    await tx.projectParty.upsert({ where: { projectId_partyId: { projectId, partyId } }, create: { projectId, partyId }, update: {} });
  }
}
