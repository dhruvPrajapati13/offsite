import { BadRequestException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { computeMaterialBill, round2, round3, type OrderStatus, type PurchaseOrderBody, type PurchaseOrderDetail, type PurchaseOrderRow } from '@offsite/shared';
import { ApprovalsService } from '../approvals/approvals.service.js';
import { isoDate } from '../common/assert.js';
import { AuditService } from '../common/audit.service.js';
import { resolveInterState } from '../common/gst.js';
import { lockKey } from '../common/locks.js';
import { userNames } from '../common/names.js';
import { claimDocNumber } from '../common/numbering.js';
import type { MemberContext } from '../common/request-context.js';
import { claimVersion } from '../common/unit-of-work.js';
import { WorkflowService } from '../common/workflow.service.js';
import { AttachmentsService } from '../files/attachments.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { fieldError, fmtQty, ordersKey } from '../materials/common.js';
import { billedByOrderLine, orderedByRequestLine, receivedByOrderLine } from '../materials/queries.js';
import { StockService } from '../materials/stock.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { percentOf, seesMoney } from './money.js';

const INCLUDE = {
  vendor: { select: { id: true, name: true, gstin: true, address: true, phone: true } },
  lines: {
    orderBy: { sort: 'asc' },
    include: { material: { select: { id: true, name: true, unit: true } }, requestLine: { select: { id: true, request: { select: { number: true } } } } },
  },
} satisfies Prisma.PurchaseOrderInclude;
type OrderRow = Prisma.PurchaseOrderGetPayload<{ include: typeof INCLUDE }>;

/**
 * Orders to vendors: from approved request items or free. Once approved, goods are received against them (stock entries)
 * and bills are compared with them (material bills); see "billsAboveOrder" in the workflow controls.
 */
@Injectable()
export class PurchaseOrdersService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly approvals: ApprovalsService,
    private readonly attachments: AttachmentsService,
    private readonly stock: StockService,
    private readonly audit: AuditService,
    private readonly workflow: WorkflowService,
  ) {}

  onModuleInit() {
    this.approvals.register('purchase_order', {
      lock: async (docId, tx) => {
        const o = await tx.purchaseOrder.findUnique({ where: { id: docId }, select: { projectId: true } });
        if (o) await lockKey(tx, ordersKey(o.projectId));
      },
      onDecided: async ({ docId, status }, tx) => {
        await tx.purchaseOrder.update({ where: { id: docId }, data: { approvalStatus: status, version: { increment: 1 } } });
        await this.markRequests(tx, docId);
      },
    });
  }

  async list(member: MemberContext, projectId: string, q: { status?: OrderStatus }): Promise<PurchaseOrderRow[]> {
    const rows = await this.prisma.purchaseOrder.findMany({
      where: { companyId: member.companyId, projectId, ...(q.status ? { status: q.status } : {}) },
      include: INCLUDE,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    });
    const [view, money] = await Promise.all([this.quantities(rows), seesMoney(member, this.approvals, 'purchase_order')]);
    return rows.map((r) => this.row(r, view, money));
  }

  async detail(member: MemberContext, projectId: string, id: string) {
    const o = await this.find(member, projectId, id);
    const lineIds = o.lines.map((l) => l.id);
    const [view, money, receipts, names, files] = await Promise.all([
      this.quantities([o]),
      seesMoney(member, this.approvals, 'purchase_order', id),
      this.prisma.materialEntry.findMany({ where: { type: 'received', deletedAt: null, lines: { some: { orderLineId: { in: lineIds } } } }, select: { id: true, number: true, date: true, lines: { where: { orderLineId: { in: lineIds } }, select: { id: true } } }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] }),
      userNames(this.prisma, [o.createdById]),
      this.attachments.listFor('purchase_order', [id]),
    ]);
    const bills = money
      ? await this.prisma.transaction.findMany({
          where: { type: 'purchase', deletedAt: null, items: { some: { receivedLineId: { in: receipts.flatMap((r) => r.lines.map((l) => l.id)) } } } },
          select: { id: true, reference: true, date: true, total: true, approvalStatus: true },
          orderBy: { date: 'asc' },
        })
      : [];
    const detail: PurchaseOrderDetail = {
      ...this.row(o, view, money),
      version: o.version,
      vendor: o.vendor,
      deliverTo: o.deliverTo,
      terms: o.terms,
      notes: o.notes,
      interState: o.interState,
      totals: money
        ? { subtotal: Number(o.subtotal), cgst: Number(o.cgst), sgst: Number(o.sgst), igst: Number(o.igst), charges: Number(o.charges), roundOff: Number(o.roundOff), total: Number(o.total) }
        : null,
      lines: o.lines.map((l) => ({
        id: l.id,
        material: l.material,
        specs: l.specs,
        request: l.requestLine && { lineId: l.requestLine.id, number: l.requestLine.request.number },
        quantity: Number(l.quantity),
        received: view.received.get(l.id) ?? 0,
        billed: view.billed.get(l.id) ?? 0,
        rate: money ? Number(l.rate) : null,
        discount: money ? Number(l.discount) : 0,
        gstRate: Number(l.gstRate),
        amount: money ? Number(l.amount) : null,
      })),
      receipts: receipts.map((r) => ({ id: r.id, number: r.number, date: isoDate(r.date)! })),
      bills: bills.map((b) => ({ id: b.id, reference: b.reference, date: isoDate(b.date)!, total: Number(b.total), approvalStatus: b.approvalStatus })),
      createdByName: names.get(o.createdById) ?? null,
    };
    return { ...detail, attachments: files.get(id) ?? [] };
  }

  /** Raises an order, or changes one nothing has come in on yet. Either way it goes through approval. */
  async save(member: MemberContext, projectId: string, body: PurchaseOrderBody, id?: string) {
    await lockKey(this.prisma, ordersKey(projectId));
    const existing = id ? await this.find(member, projectId, id) : null;
    await this.workflow.assertDate(member, body.date, existing?.date);
    if (existing) {
      if (existing.status !== 'open') throw new BadRequestException(`This order is ${existing.status}`);
      await this.assertNothingReceived(existing.id, 'changed');
      await claimVersion(this.prisma, 'purchaseOrder', existing.id);
    }
    const vendor = await this.prisma.party.findFirst({ where: { id: body.vendorId, companyId: member.companyId, deletedAt: null }, select: { name: true } });
    if (!vendor) throw fieldError('vendorId', 'Pick a valid vendor');
    await this.stock.assertMaterials(this.prisma, member.companyId, body.lines.map((l) => l.materialId));
    await this.assertRequested(member, projectId, body, id);

    const interState = await resolveInterState(this.prisma, member.companyId, body.vendorId, body.interState);
    const totals = computeMaterialBill({ lines: body.lines, charges: body.charges, roundOff: body.roundOff, interState });
    const typed = body.number && body.number !== existing?.number ? body.number : null;
    const number = existing && !typed ? existing.number : await claimDocNumber(this.prisma, member.companyId, 'PO', typed);
    const data = {
      number,
      date: body.date,
      vendorId: body.vendorId,
      deliveryDate: body.deliveryDate,
      deliverTo: body.deliverTo,
      terms: body.terms,
      notes: body.notes,
      interState,
      subtotal: totals.subtotal,
      cgst: totals.cgst,
      sgst: totals.sgst,
      igst: totals.igst,
      charges: totals.charges,
      roundOff: totals.roundOff,
      total: totals.total,
      lines: {
        create: body.lines.map((l, sort) => ({ materialId: l.materialId, requestLineId: l.requestLineId, quantity: l.quantity, rate: l.rate, discount: l.discount, gstRate: l.gstRate, specs: l.specs, amount: totals.lines[sort].taxable, sort })),
      },
    };
    let saved: string;
    if (existing) {
      // Lets go of its request items first; approval marks the new ones.
      await this.unmark(this.prisma, existing.lines.map((l) => l.requestLineId), existing.id);
      await this.prisma.purchaseOrderLine.deleteMany({ where: { orderId: existing.id } });
      await this.prisma.purchaseOrder.update({ where: { id: existing.id }, data });
      saved = existing.id;
    } else {
      saved = (await this.prisma.purchaseOrder.create({ data: { ...data, companyId: member.companyId, projectId, createdById: member.userId } })).id;
    }
    await this.stock.ensureOnProject(this.prisma, projectId, body.lines.map((l) => l.materialId));
    await this.prisma.projectParty.upsert({ where: { projectId_partyId: { projectId, partyId: body.vendorId } }, create: { projectId, partyId: body.vendorId }, update: {} });
    await this.attachments.sync(body.attachmentIds, { companyId: member.companyId, projectId, userId: member.userId }, { type: 'purchase_order', id: saved }, this.prisma);
    const approvalStatus = await this.approvals.submit(
      { companyId: member.companyId, docType: 'purchase_order', docId: saved, projectId, title: `Purchase order ${number} · ${vendor.name}`, amount: totals.total, link: `/c/${member.companyId}/p/${projectId}/purchase-orders/${saved}`, requestedBy: member },
      this.prisma,
    );
    await this.prisma.purchaseOrder.update({ where: { id: saved }, data: { approvalStatus } });
    await this.markRequests(this.prisma, saved);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'purchase_order', entityId: saved, action: existing ? 'update' : 'create', changes: { ...body, number, total: totals.total } });
    return saved;
  }

  /** closed: no more is expected. cancelled: only while nothing has come in, and for good. */
  async setStatus(member: MemberContext, projectId: string, id: string, status: OrderStatus) {
    await lockKey(this.prisma, ordersKey(projectId));
    const o = await this.find(member, projectId, id);
    if (o.status === status) return;
    if (o.status === 'cancelled') throw new BadRequestException('A cancelled order stays cancelled. Raise a new one');
    if (status === 'cancelled') await this.assertNothingReceived(id, 'cancelled. Close it instead');
    if (status === 'closed' && o.approvalStatus !== 'approved') throw new BadRequestException('Only an approved order can be closed. Cancel it instead');
    if (status === 'open') await this.assertRoomToReopen(o);
    await claimVersion(this.prisma, 'purchaseOrder', id);
    await this.prisma.purchaseOrder.update({ where: { id }, data: { status } });
    if (status === 'cancelled') await this.approvals.cancel('purchase_order', id, this.prisma);
    await this.markRequests(this.prisma, id);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'purchase_order', entityId: id, action: status === 'open' ? 'reopen' : status === 'closed' ? 'close' : 'cancel' });
  }

  // ---------- Reading ----------

  /** Received and billed quantity, and billed amount, of each order's lines. */
  private async quantities(rows: OrderRow[]) {
    const ids = rows.flatMap((r) => r.lines.map((l) => l.id));
    const [received, billed, receivedLines] = await Promise.all([
      receivedByOrderLine(this.prisma, ids),
      billedByOrderLine(this.prisma, ids),
      this.prisma.materialEntryLine.findMany({ where: { orderLineId: { in: ids }, entry: { deletedAt: null } }, select: { id: true, orderLineId: true } }),
    ]);
    const lineOf = new Map(receivedLines.map((r) => [r.id, r.orderLineId!]));
    const items = await this.prisma.transactionItem.findMany({
      where: { receivedLineId: { in: [...lineOf.keys()] }, transaction: { type: 'purchase', deletedAt: null, approvalStatus: 'approved' } },
      select: { receivedLineId: true, amount: true, gstRate: true },
    });
    const amount = new Map<string, number>();
    for (const i of items) {
      const id = lineOf.get(i.receivedLineId!)!;
      amount.set(id, (amount.get(id) ?? 0) + Number(i.amount) * (1 + Number(i.gstRate) / 100));
    }
    return { received, billed, amount };
  }

  private row(o: OrderRow, view: Awaited<ReturnType<PurchaseOrdersService['quantities']>>, money: boolean): PurchaseOrderRow {
    const share = o.lines.reduce((s, l) => s + Math.min(1, (view.received.get(l.id) ?? 0) / Number(l.quantity)), 0);
    return {
      id: o.id,
      number: o.number,
      date: isoDate(o.date)!,
      vendor: { id: o.vendor.id, name: o.vendor.name },
      deliveryDate: isoDate(o.deliveryDate),
      status: o.status as OrderStatus,
      approvalStatus: o.approvalStatus,
      itemCount: o.lines.length,
      received: percentOf(share, o.lines.length),
      total: money ? Number(o.total) : null,
      billed: money ? round2(o.lines.reduce((s, l) => s + (view.amount.get(l.id) ?? 0), 0)) : null,
    };
  }

  async find(member: MemberContext, projectId: string, id: string) {
    const o = await this.prisma.purchaseOrder.findFirst({ where: { id, companyId: member.companyId, projectId }, include: INCLUDE });
    if (!o) throw new NotFoundException('Purchase order not found');
    return o;
  }

  // ---------- Checks ----------

  private async assertNothingReceived(orderId: string, what: string) {
    if (await this.prisma.materialEntryLine.count({ where: { orderLine: { orderId }, entry: { deletedAt: null } } })) {
      throw new BadRequestException(`Goods have been received on this order, so it can’t be ${what}`);
    }
  }

  /** Lines for a request: approved, the same material, and no more than is still to be ordered. */
  private async assertRequested(member: MemberContext, projectId: string, body: PurchaseOrderBody, exceptOrder?: string) {
    const ids = body.lines.map((l) => l.requestLineId).filter((x): x is string => !!x);
    if (!ids.length) return;
    const lines = await this.prisma.materialRequestLine.findMany({
      where: { id: { in: ids }, request: { companyId: member.companyId, projectId, status: 'approved', deletedAt: null } },
      select: { id: true, materialId: true, quantity: true, material: { select: { unit: true } }, request: { select: { number: true } }, received: { where: { orderLineId: null, entry: { deletedAt: null, type: 'received' } }, select: { quantity: true } } },
    });
    const byId = new Map(lines.map((l) => [l.id, l]));
    const ordered = await orderedByRequestLine(this.prisma, ids, { exceptOrder });
    body.lines.forEach((l, i) => {
      if (!l.requestLineId) return;
      const r = byId.get(l.requestLineId);
      if (!r || r.materialId !== l.materialId) throw fieldError(`lines.${i}.requestLineId`, 'Pick an approved request item of this project');
      // Some may have come in without an order.
      const direct = r.received.reduce((s, x) => s + Number(x.quantity), 0);
      const left = Math.max(0, round3(Number(r.quantity) - direct - (ordered.get(r.id)?.quantity ?? 0)));
      if (l.quantity > left) throw fieldError(`lines.${i}.quantity`, `Only ${fmtQty(left)} ${r.material.unit} of ${r.request.number} is left to order`);
    });
  }

  /** Reopening a closed order expects its goods again: they may have been ordered elsewhere since. */
  private async assertRoomToReopen(o: OrderRow) {
    const ids = o.lines.map((l) => l.requestLineId).filter((x): x is string => !!x);
    if (!ids.length) return;
    const others = await orderedByRequestLine(this.prisma, ids, { exceptOrder: o.id });
    const asked = new Map((await this.prisma.materialRequestLine.findMany({ where: { id: { in: ids } }, select: { id: true, quantity: true } })).map((r) => [r.id, Number(r.quantity)]));
    const over = o.lines.find((l) => l.requestLineId && round3((others.get(l.requestLineId)?.quantity ?? 0) + Number(l.quantity)) > (asked.get(l.requestLineId) ?? 0));
    if (over) throw new BadRequestException(`${over.material.name} has been ordered elsewhere since, so this order can’t be reopened`);
  }

  // ---------- Request items ----------

  /** Request items of an approved order show as ordered, with its vendor; those of any other order don't. */
  private async markRequests(tx: Prisma.TransactionClient, orderId: string) {
    const o = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: orderId }, select: { vendorId: true, status: true, approvalStatus: true, lines: { select: { requestLineId: true } } } });
    const ids = o.lines.map((l) => l.requestLineId).filter((x): x is string => !!x);
    if (!ids.length) return;
    if (o.approvalStatus === 'approved' && o.status !== 'cancelled') await tx.materialRequestLine.updateMany({ where: { id: { in: ids } }, data: { orderedAt: new Date(), orderedPartyId: o.vendorId } });
    else await this.unmark(tx, ids, orderId);
  }

  /** Clears "ordered" on items no other approved order covers. */
  private async unmark(tx: Prisma.TransactionClient, ids: (string | null)[], exceptOrder: string) {
    const wanted = ids.filter((x): x is string => !!x);
    if (!wanted.length) return;
    const kept = await tx.purchaseOrderLine.findMany({
      where: { requestLineId: { in: wanted }, order: { approvalStatus: 'approved', status: { not: 'cancelled' }, id: { not: exceptOrder } } },
      select: { requestLineId: true },
    });
    const keep = new Set(kept.map((k) => k.requestLineId));
    await tx.materialRequestLine.updateMany({ where: { id: { in: wanted.filter((x) => !keep.has(x)) } }, data: { orderedAt: null, orderedPartyId: null } });
  }
}
