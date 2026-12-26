import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { z } from 'zod';
import { computeMaterialBill, effectiveRate, round3, type materialBillSchema, type materialReturnSchema, type materialSaleSchema } from '@offsite/shared';
import { formatInr } from '../common/money.js';
import { userNames } from '../common/names.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../common/audit.service.js';
import { isoDate } from '../common/assert.js';
import type { MemberContext } from '../common/request-context.js';
import { AttachmentsService } from '../files/attachments.service.js';
import { ApprovalsService } from '../approvals/approvals.service.js';
import { transactionBody, TransactionsService } from '../transactions/transactions.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { lockKey, lockStock, lockTransactions } from '../common/locks.js';
import { resolveInterState } from '../common/gst.js';
import { claimDocNumber } from '../common/numbering.js';
import { WorkflowService } from '../common/workflow.service.js';
import { fieldError, fmtQty, ordersKey, type Tx } from './common.js';
import { billedByOrderLine } from './queries.js';
import type { OverLimit } from '../common/workflow.service.js';
import { hasPermission } from '../common/request-context.js';
import { StockService } from './stock.service.js';
import { MaterialEntriesService } from './entries.service.js';

type BillBody = z.output<typeof materialBillSchema>;
type ReturnBody = z.output<typeof materialReturnSchema>;
type SaleBody = z.output<typeof materialSaleSchema>;

/**
 * Money side of materials. A material purchase is a "purchase" transaction whose items carry the material;
 * items picked from received (GRN) lines mark those lines billed, items added directly also receive the material.
 * A material return lowers what is owed to the vendor and takes the material out of stock; a material sale is a sales
 * invoice that does the same.
 */
@Injectable()
export class MaterialBillsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly transactions: TransactionsService,
    private readonly approvals: ApprovalsService,
    private readonly entries: MaterialEntriesService,
    private readonly stock: StockService,
    private readonly attachments: AttachmentsService,
    private readonly audit: AuditService,
    private readonly workflow: WorkflowService,
  ) {}

  private unbilledWhere(member: MemberContext, projectId: string): Prisma.MaterialEntryLineWhereInput {
    return { billedById: null, entry: { companyId: member.companyId, projectId, type: 'received', deletedAt: null, billId: null, partyId: { not: null } } };
  }

  /** Vendors with received items not yet on a bill. */
  async unbilledVendors(member: MemberContext, projectId: string) {
    const lines = await this.prisma.materialEntryLine.findMany({ where: this.unbilledWhere(member, projectId), select: { entry: { select: { partyId: true } } } });
    const count = new Map<string, number>();
    for (const l of lines) count.set(l.entry.partyId!, (count.get(l.entry.partyId!) ?? 0) + 1);
    const parties = await this.prisma.party.findMany({ where: { id: { in: [...count.keys()] } }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
    return parties.map((p) => ({ party: p, count: count.get(p.id)! }));
  }

  async unbilledItems(member: MemberContext, projectId: string, partyId: string) {
    const where = this.unbilledWhere(member, projectId);
    const lines = await this.prisma.materialEntryLine.findMany({
      where: { ...where, entry: { ...(where.entry as Prisma.MaterialEntryWhereInput), partyId } },
      include: {
        entry: { select: { id: true, number: true, date: true, deliveryChallan: true, vehicleNo: true, eWayBillNo: true, createdById: true } },
        material: { select: { id: true, name: true, unit: true } },
        requestLine: { select: { request: { select: { number: true } } } },
        orderLine: { select: { rate: true, discount: true, gstRate: true, order: { select: { id: true, number: true } } } },
      },
      orderBy: [{ entry: { date: 'asc' } }, { sort: 'asc' }],
    });
    // The challan and photos taken when the material came in, so whoever prepares the bill can check against them.
    const entryIds = [...new Set(lines.map((l) => l.entry.id))];
    const [files, names] = await Promise.all([this.attachments.listFor('material_entry', entryIds), userNames(this.prisma, lines.map((l) => l.entry.createdById))]);
    const seesRates = hasPermission(member, 'finance', 'view') || hasPermission(member, 'purchasing', 'edit');
    return lines.map((l) => ({
      lineId: l.id,
      entryId: l.entry.id,
      grn: l.entry.number,
      date: isoDate(l.entry.date),
      receipt: {
        deliveryChallan: l.entry.deliveryChallan,
        vehicleNo: l.entry.vehicleNo,
        eWayBillNo: l.entry.eWayBillNo,
        receivedBy: names.get(l.entry.createdById) ?? null,
        attachments: files.get(l.entry.id) ?? [],
      },
      material: l.material,
      quantity: Number(l.quantity),
      specs: l.specs,
      requestNumber: l.requestLine?.request.number ?? null,
      /** What it was ordered at, for people who may see rates. */
      order: l.orderLine && {
        ...l.orderLine.order,
        ...(seesRates ? { rate: Number(l.orderLine.rate), discount: Number(l.orderLine.discount), gstRate: Number(l.orderLine.gstRate) } : { rate: null, discount: null, gstRate: null }),
      },
    }));
  }

  async createBill(member: MemberContext, projectId: string, body: BillBody) {
    await this.workflow.assertDate(member, body.date);
    await this.workflow.assertCostCode(member, body.costCodeId);
    const id = await this.prisma.$transaction(async (tx) => {
      await lockStock(tx, projectId);
      await this.assertRefs(tx, member, body);
      await this.stock.assertMaterials(tx, member.companyId, body.lines.map((l) => l.materialId));
      const picked = body.lines.filter((l) => l.receivedLineId);
      let needsApproval: string | null = null;
      if (picked.length) {
        const rows = await tx.materialEntryLine.findMany({
          where: { id: { in: picked.map((l) => l.receivedLineId!) }, entry: { companyId: member.companyId, projectId, type: 'received', deletedAt: null } },
          select: {
            id: true, materialId: true, quantity: true, billedById: true, entry: { select: { partyId: true } }, material: { select: { name: true, unit: true } },
            orderLine: { select: { id: true, quantity: true, rate: true, discount: true, order: { select: { number: true } } } },
          },
        });
        const byId = new Map(rows.map((r) => [r.id, r]));
        body.lines.forEach((l, i) => {
          if (!l.receivedLineId) return;
          const r = byId.get(l.receivedLineId);
          if (!r || r.materialId !== l.materialId) throw fieldError(`lines.${i}.receivedLineId`, 'Pick a received item of this project');
          if (r.billedById) throw fieldError(`lines.${i}.receivedLineId`, 'This received item is already billed');
          if (r.entry.partyId && r.entry.partyId !== body.partyId) throw fieldError(`lines.${i}.receivedLineId`, 'This item was received from another party');
        });
        await lockKey(tx, ordersKey(projectId));
        const over = this.overOrder(body, byId, await billedByOrderLine(tx, rows.map((r) => r.orderLine?.id).filter((x): x is string => !!x)));
        needsApproval = this.workflow.over((await this.workflow.controls(member.companyId)).billsAboveOrder, over, 'Billed above the order or receipt');
      }
      const interState = await resolveInterState(tx, member.companyId, body.partyId, body.interState);
      const totals = computeMaterialBill({ lines: body.lines, charges: body.charges, discount: body.discount, deduction: body.deduction, roundOff: body.roundOff, interState });
      const rates = [...new Set(body.lines.map((l) => l.gstRate))];
      const materials = await this.materialNames(tx, body.lines.map((l) => l.materialId));
      const t = await tx.transaction.create({
        data: {
          companyId: member.companyId,
          projectId,
          type: 'purchase',
          date: body.date,
          partyId: body.partyId,
          costCodeId: body.costCodeId,
          reference: body.reference,
          notes: body.notes,
          gstRate: rates.length === 1 ? rates[0] : 0,
          subtotal: totals.subtotal,
          cgst: totals.cgst,
          sgst: totals.sgst,
          igst: totals.igst,
          interState,
          total: totals.total,
          extras: { charges: totals.charges, discount: totals.discount, deduction: totals.deduction, roundOff: totals.roundOff, paidAmount: body.paidAmount },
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
              receivedLineId: l.receivedLineId,
              sort: i,
            })),
          },
        },
      });
      if (picked.length) {
        // Claims only lines still unbilled: if another bill got there first, this one isn't saved.
        const claimed = await tx.materialEntryLine.updateMany({ where: { id: { in: picked.map((l) => l.receivedLineId!) }, billedById: null }, data: { billedById: t.id } });
        if (claimed.count !== picked.length) throw fieldError('lines', 'One of these received items has just been billed; pick the items again');
      }

      // Lines added straight to the bill are received now ("Purchased").
      const direct = body.lines.filter((l) => !l.receivedLineId);
      if (direct.length) {
        const e = await this.entries.received(
          member,
          projectId,
          {
            number: null,
            date: body.date,
            partyId: body.partyId,
            deliveryChallan: null,
            vehicleNo: null,
            notes: body.reference ? `Purchase bill ${body.reference}` : 'Purchase bill',
            lines: direct.map((l) => ({ materialId: l.materialId, quantity: l.quantity, specs: l.specs, requestLineId: null, orderLineId: null })),
            attachmentIds: [],
          },
          { tx, billId: t.id },
        );
        await tx.materialEntryLine.updateMany({ where: { entryId: e.id }, data: { billedById: t.id } });
        // Point the bill's items at the receipt lines just made, in order.
        const items = await tx.transactionItem.findMany({ where: { transactionId: t.id, receivedLineId: null }, orderBy: { sort: 'asc' } });
        for (const [k, item] of items.entries()) await tx.transactionItem.update({ where: { id: item.id }, data: { receivedLineId: e.lines[k].id } });
      }

      await tx.projectParty.upsert({ where: { projectId_partyId: { projectId, partyId: body.partyId } }, create: { projectId, partyId: body.partyId }, update: {} });
      await this.attachments.claim(body.attachmentIds, { companyId: member.companyId, projectId, userId: member.userId }, { type: 'transaction', id: t.id }, tx);
      const party = await tx.party.findUnique({ where: { id: body.partyId }, select: { name: true } });
      await this.transactions.submitForApproval(tx, member, t.id, projectId, `Material purchase ${formatInr(totals.total)} · ${party?.name ?? ''}`, totals.total, needsApproval);

      if (body.paidAmount > 0) {
        const payment = transactionBody({
          type: 'payment_out',
          date: body.date,
          partyId: body.partyId,
          costCodeId: body.costCodeId,
          paymentMode: body.paymentMode,
          reference: body.reference,
          notes: `Paid against material bill${body.reference ? ` ${body.reference}` : ''}`,
          amount: body.paidAmount,
          accountId: body.accountId,
          // The amount paid now settles this bill (anything above its total stays as an advance).
          settlements: [{ billId: t.id, amount: Math.min(body.paidAmount, totals.total) }],
        });
        await this.transactions.create(member, projectId, payment, { tx });
      }
      return t.id;
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'material_bill', entityId: id, action: 'create', changes: body });
    return this.transactions.detail(member, { id });
  }

  /** Lines billed above the quantity received or ordered, or above the ordered rate. */
  private overOrder(
    body: BillBody,
    received: Map<string, { quantity: unknown; material: { name: string; unit: string }; orderLine: { id: string; quantity: unknown; rate: unknown; discount: unknown; order: { number: string } } | null }>,
    billed: Map<string, number>,
  ) {
    const over: OverLimit[] = [];
    const sofar = new Map(billed);
    body.lines.forEach((l, i) => {
      const r = l.receivedLineId ? received.get(l.receivedLineId) : null;
      if (!r) return;
      const { name, unit } = r.material;
      const quantity = Number(r.quantity);
      if (l.quantity > quantity) over.push({ path: `lines.${i}.quantity`, message: `${name}: ${fmtQty(l.quantity)} ${unit} billed, ${fmtQty(quantity)} received` });
      const o = r.orderLine;
      if (!o) return;
      const total = round3((sofar.get(o.id) ?? 0) + l.quantity);
      sofar.set(o.id, total);
      if (total > Number(o.quantity)) over.push({ path: `lines.${i}.quantity`, message: `${name}: ${fmtQty(total)} ${unit} billed in all, ${fmtQty(Number(o.quantity))} ordered on ${o.order.number}` });
      const agreed = effectiveRate({ rate: Number(o.rate), discount: Number(o.discount) });
      const asked = effectiveRate(l);
      // Half a paisa for rounding.
      if (asked > agreed + 0.005) over.push({ path: `lines.${i}.rate`, message: `${name}: ${formatInr(asked)} a ${unit}, ${formatInr(agreed)} on ${o.order.number}` });
    });
    return over;
  }

  async createReturn(member: MemberContext, projectId: string, body: ReturnBody) {
    await this.workflow.assertDate(member, body.date);
    const id = await this.prisma.$transaction(async (tx) => {
      if (!(await tx.party.count({ where: { id: body.partyId, companyId: member.companyId, deletedAt: null } }))) throw fieldError('partyId', 'Pick a valid party');
      await this.stock.assertMaterials(tx, member.companyId, body.lines.map((l) => l.materialId));
      await this.stock.assertAvailable(tx, projectId, body.lines);
      const interState = await resolveInterState(tx, member.companyId, body.partyId, body.interState);
      const totals = computeMaterialBill({ lines: body.lines, gstRate: body.gstRate, discount: body.discount, charges: body.charges, interState });
      const number = await claimDocNumber(tx, member.companyId, 'MRET', body.number);
      const materials = await this.materialNames(tx, body.lines.map((l) => l.materialId));
      const t = await tx.transaction.create({
        data: {
          companyId: member.companyId,
          projectId,
          type: 'material_return',
          date: body.date,
          partyId: body.partyId,
          reference: number,
          notes: body.notes,
          gstRate: body.gstRate,
          subtotal: totals.subtotal,
          cgst: totals.cgst,
          sgst: totals.sgst,
          igst: totals.igst,
          interState,
          total: totals.total,
          extras: { charges: totals.charges, discount: totals.discount, deduction: 0, roundOff: 0, vendorReference: body.reference },
          createdById: member.userId,
          items: {
            create: body.lines.map((l, i) => ({
              description: materials.get(l.materialId)?.name ?? 'Material',
              unit: materials.get(l.materialId)?.unit,
              quantity: l.quantity,
              rate: l.rate,
              gstRate: body.gstRate,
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
          type: 'returned',
          number,
          date: body.date,
          partyId: body.partyId,
          reference: body.reference,
          notes: body.notes,
          transactionId: t.id,
          createdById: member.userId,
          lines: { create: body.lines.map((l, i) => ({ materialId: l.materialId, quantity: l.quantity, rate: l.rate, gstRate: body.gstRate, amount: totals.lines[i].amount, sort: i })) },
        },
      });
      await this.attachments.claim(body.attachmentIds, { companyId: member.companyId, projectId, userId: member.userId }, { type: 'transaction', id: t.id }, tx);
      const party = await tx.party.findUnique({ where: { id: body.partyId }, select: { name: true } });
      await this.transactions.submitForApproval(tx, member, t.id, projectId, `Material return ${formatInr(totals.total)} · ${party?.name ?? ''}`, totals.total);
      return { t: t.id, e: e.id };
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'material_return', entityId: id.t, action: 'create', changes: body });
    return this.transactions.detail(member, { id: id.t });
  }

  /** A sales invoice whose items come out of the project's stock, both saved or neither. */
  async createSale(member: MemberContext, projectId: string, body: SaleBody) {
    await this.workflow.assertDate(member, body.date);
    const id = await this.prisma.$transaction(async (tx) => {
      const party = await tx.party.findFirst({ where: { id: body.partyId, companyId: member.companyId, deletedAt: null }, select: { name: true } });
      if (!party) throw fieldError('partyId', 'Pick a valid party');
      await this.stock.assertMaterials(tx, member.companyId, body.lines.map((l) => l.materialId));
      await this.stock.assertAvailable(tx, projectId, body.lines);
      const interState = await resolveInterState(tx, member.companyId, body.partyId, body.interState);
      const totals = computeMaterialBill({ ...body, interState });
      const number = await claimDocNumber(tx, member.companyId, 'INV', body.number);
      const materials = await this.materialNames(tx, body.lines.map((l) => l.materialId));
      const rates = [...new Set(body.lines.map((l) => l.gstRate))];
      const t = await tx.transaction.create({
        data: {
          companyId: member.companyId,
          projectId,
          type: 'sales_invoice',
          date: body.date,
          dueDate: body.dueDate,
          partyId: body.partyId,
          reference: number,
          notes: body.notes,
          gstRate: rates.length === 1 ? rates[0] : 0,
          subtotal: totals.subtotal,
          cgst: totals.cgst,
          sgst: totals.sgst,
          igst: totals.igst,
          interState,
          total: totals.total,
          extras: { charges: totals.charges, discount: totals.discount, deduction: 0, roundOff: totals.roundOff },
          createdById: member.userId,
          items: {
            create: body.lines.map((l, i) => ({
              description: materials.get(l.materialId)?.name ?? 'Material',
              unit: materials.get(l.materialId)?.unit,
              hsn: materials.get(l.materialId)?.hsnCode,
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
      await tx.materialEntry.create({
        data: {
          companyId: member.companyId,
          projectId,
          type: 'sold',
          number,
          date: body.date,
          partyId: body.partyId,
          vehicleNo: body.vehicleNo,
          eWayBillNo: body.eWayBillNo,
          notes: body.notes,
          charges: totals.charges,
          transactionId: t.id,
          createdById: member.userId,
          lines: { create: body.lines.map((l, i) => ({ materialId: l.materialId, quantity: l.quantity, rate: l.rate, gstRate: l.gstRate, discount: l.discount, amount: totals.lines[i].amount, sort: i })) },
        },
      });
      await tx.projectParty.upsert({ where: { projectId_partyId: { projectId, partyId: body.partyId } }, create: { projectId, partyId: body.partyId }, update: {} });
      await this.attachments.claim(body.attachmentIds, { companyId: member.companyId, projectId, userId: member.userId }, { type: 'transaction', id: t.id }, tx);
      await this.transactions.submitForApproval(tx, member, t.id, projectId, `Material sale ${formatInr(totals.total)} · ${party.name}`, totals.total);
      return t.id;
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'material_sale', entityId: id, action: 'create', changes: body });
    return this.transactions.detail(member, { id });
  }

  /** Deletes a material purchase bill, return or sale. A bill's received items become unbilled again; sold goods go back into stock. */
  async remove(member: MemberContext, projectId: string, transactionId: string) {
    const t = await this.prisma.transaction.findFirst({
      where: { id: transactionId, companyId: member.companyId, projectId, deletedAt: null },
      include: { items: { select: { materialId: true } } },
    });
    if (!t || !(t.type === 'material_return' || ((t.type === 'purchase' || t.type === 'sales_invoice') && t.items.some((i) => i.materialId)))) throw new NotFoundException('Material bill not found');
    await this.workflow.assertDate(member, t.date);
    await this.prisma.$transaction(async (tx) => {
      await lockStock(tx, projectId);
      await lockTransactions(tx, [t.id]);
      await this.transactions.assertNoWriteOff(tx, t.id);
      if (t.type === 'purchase') {
        await tx.materialEntryLine.updateMany({ where: { billedById: t.id }, data: { billedById: null } });
        const auto = await tx.materialEntry.findMany({ where: { billId: t.id, deletedAt: null }, select: { id: true } });
        for (const e of auto) await this.entries.remove(member, projectId, e.id, { fromBill: true, tx });
        await tx.paymentRequest.updateMany({ where: { billId: t.id }, data: { billId: null } });
      } else {
        await tx.materialEntry.updateMany({ where: { transactionId: t.id, deletedAt: null }, data: { deletedAt: new Date() } });
      }
      // Payments made against the bill or invoice stay, as advances.
      await tx.billSettlement.deleteMany({ where: { billId: t.id } });
      await tx.transaction.update({ where: { id: t.id }, data: { deletedAt: new Date() } });
      await this.approvals.cancel('transaction', t.id, tx);
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'material_bill', entityId: t.id, action: 'delete' });
  }

  private async materialNames(tx: Tx, ids: string[]) {
    const rows = await tx.material.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, unit: true, hsnCode: true } });
    return new Map(rows.map((m) => [m.id, m]));
  }

  private async assertRefs(tx: Tx, member: MemberContext, body: BillBody) {
    if (!(await tx.party.count({ where: { id: body.partyId, companyId: member.companyId, deletedAt: null } }))) throw fieldError('partyId', 'Pick a valid party');
    if (body.costCodeId && !(await tx.costCode.count({ where: { id: body.costCodeId, companyId: member.companyId, deletedAt: null } }))) {
      throw fieldError('costCodeId', 'Pick a valid cost code');
    }
    if (body.paidAmount > 0) {
      if (!body.accountId) throw fieldError('accountId', 'Pick the account you paid from');
      if (!(await tx.account.count({ where: { id: body.accountId, companyId: member.companyId, deletedAt: null } }))) throw fieldError('accountId', 'Pick a valid account');
    }
    if (body.paidAmount < 0) throw new BadRequestException('Paid amount can’t be negative');
  }
}
