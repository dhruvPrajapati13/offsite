import { BadRequestException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import {
  billPaymentStatus,
  computeTransactionTotals,
  partyDisplayName,
  round2,
  SETTLES,
  GST_TYPES,
  ITEMISED_TYPES,
  MATERIAL_TRANSACTION_TYPES,
  NOTE_TYPES,
  NUMBER_PREFIXES,
  NUMBERED_TYPES,
  MAX_ROUNDING,
  WRITE_OFF_KIND_LABELS,
  WRITE_OFF_TYPES,
  STAFF_PARTY_TYPES,
  needsBankAccount,
  transactionLabel,
  type BillType,
  type PartyType,
  type TransactionKind,
} from '@offsite/shared';
import type { z } from 'zod';
import type { billSettlementsSchema, transactionSchema, writeOffSchema } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { claimVersion } from '../common/unit-of-work.js';
import { AuditService } from '../common/audit.service.js';
import { isoDate, num } from '../common/assert.js';
import { userNames } from '../common/names.js';
import { lockStock, lockTransactions } from '../common/locks.js';
import { resolveInterState } from '../common/gst.js';
import { changeInvoiceNumber, claimDocNumber, claimPaymentNumber } from '../common/numbering.js';
import { hasPermission, type MemberContext } from '../common/request-context.js';
import { AttachmentsService } from '../files/attachments.service.js';
import { ApprovalsService } from '../approvals/approvals.service.js';
import { NotificationsService } from '../approvals/notifications.service.js';
import { WorkflowService } from '../common/workflow.service.js';
import { formatInr } from '../common/money.js';
import { seenBy } from '../common/own-transactions.js';
import { Prisma } from '../generated/prisma/client.js';

export type TransactionBody = z.output<typeof transactionSchema>;
const BLANK: Omit<TransactionBody, 'type' | 'date'> = {
  number: null, partyId: null, otherParty: false, paymentMode: null, reference: null, notes: null, amount: null, gstRate: 0, interState: null, items: [],
  accountId: null, equipmentId: null, staffPaymentType: null, chargedToPartyId: null, chequeDate: null, dueDate: null, periodFrom: null, periodTo: null, taskId: null,
  charges: 0, discount: 0, deduction: 0, roundOff: 0, paidAmount: 0, settlements: [], attachmentIds: [],
};
/** An entry Offsite makes itself, e.g. the payment of a request: only what it needs is given. */
export const transactionBody = (b: Pick<TransactionBody, 'type' | 'date'> & Partial<TransactionBody>): TransactionBody => ({ ...BLANK, ...b });

export const TRANSACTION_INCLUDE = {
  party: { select: { id: true, name: true, type: true, memberId: true, role: { select: { name: true } } } },
  /** Who paid, when it wasn't the company: petty cash held by staff, or the payer of a party to party payment. */
  chargedTo: { select: { id: true, name: true, type: true } },
  items: true,
  account: { select: { id: true, name: true } },
  project: { select: { id: true, name: true } },
  equipment: { select: { id: true, name: true, code: true } },
  task: { select: { id: true, name: true } },
  /** Payment: the bills it settles. */
  settles: { select: { billId: true, amount: true, bill: { select: { type: true, reference: true, date: true, total: true, deletedAt: true } } } },
  /** Bill or invoice: the payments settling it. */
  settledBy: {
    select: { amount: true, payment: { select: { id: true, projectId: true, type: true, number: true, date: true, reference: true, paymentMode: true, approvalStatus: true, deletedAt: true } } },
  },
} satisfies Prisma.TransactionInclude;
export type TransactionRow = Prisma.TransactionGetPayload<{ include: typeof TRANSACTION_INCLUDE }>;
type Tx = Prisma.TransactionClient;
type Settlement = { billId: string; amount: number };
/** The payment, note or write-off whose bills are being set. `payerId`: who paid, for party to party. */
type Payer = { id: string; type: TransactionKind; projectId: string | null; partyId: string | null; payerId?: string | null; total: number };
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
    private readonly workflow: WorkflowService,
  ) {}

  onModuleInit() {
    this.approvals.register('transaction', {
      lock: async (docId, tx) => {
        const t = await tx.transaction.findUnique({ where: { id: docId }, select: { type: true, projectId: true } });
        if (t?.projectId && (t.type === 'purchase' || t.type === 'material_return' || t.type === 'sales_invoice')) await lockStock(tx, t.projectId);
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
   * - sales invoice: receipts set against it become advances, and material sold on it goes back into stock;
   * - material return: the goods go back into stock;
   * - payment for a payment request: the request is waiting to be paid again.
   */
  private async releaseRejected(tx: Tx, id: string, type: string) {
    // Writing off part of a bill that no longer counts means nothing.
    await tx.transaction.updateMany({ where: { type: { in: [...WRITE_OFF_TYPES] }, settles: { some: { billId: id } }, deletedAt: null }, data: { deletedAt: new Date() } });
    if (type === 'purchase') {
      await tx.materialEntryLine.updateMany({ where: { billedById: id }, data: { billedById: null } });
      await tx.materialEntry.updateMany({ where: { billId: id, deletedAt: null }, data: { billId: null } });
      await tx.billSettlement.deleteMany({ where: { billId: id } });
      await tx.paymentRequest.updateMany({ where: { billId: id }, data: { billId: null } });
      const labour = await tx.labourSettlement.findMany({ where: { transactionId: id }, select: { id: true } });
      if (labour.length) await tx.attendance.updateMany({ where: { settlementId: { in: labour.map((x) => x.id) } }, data: { settlementId: null } });
    }
    if (type === 'sales_invoice') await tx.billSettlement.deleteMany({ where: { billId: id } });
    if (type === 'material_return' || type === 'sales_invoice') await tx.materialEntry.updateMany({ where: { transactionId: id, deletedAt: null }, data: { deletedAt: new Date() } });
    await this.reopenPaymentRequest(tx, id);
  }

  private async reopenPaymentRequest(tx: Tx, transactionId: string) {
    await tx.paymentRequest.updateMany({ where: { transactionId }, data: { status: 'approved', transactionId: null, paidAt: null } });
  }

  toDto(t: TransactionRow, names: Map<string, string>, member: MemberContext) {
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
      paymentMode: t.paymentMode,
      reference: t.reference,
      notes: t.notes,
      subtotal: num(t.subtotal)!,
      gstRate: num(t.gstRate)!,
      cgst: num(t.cgst)!,
      sgst: num(t.sgst)!,
      igst: num(t.igst)!,
      interState: t.interState,
      total: num(t.total)!,
      /** Sales invoice raised from a BOQ; changed only there. */
      boqId: t.boqId,
      invoiceKind: t.invoiceKind as 'ra' | 'milestone' | null,
      /** Bill for a subcontract work order; changed only there. */
      workOrderId: t.workOrderId,
      equipment: t.equipment,
      task: t.task,
      chequeDate: isoDate(t.chequeDate),
      dueDate: isoDate(t.dueDate),
      periodFrom: isoDate(t.periodFrom),
      periodTo: isoDate(t.periodTo),
      writeOffKind: t.writeOffKind,
      retention: num(t.retention)!,
      retentionPct: num(t.retentionPct)!,
      retentionReleasedAt: isoDate(t.retentionReleasedAt),
      approvalStatus: t.approvalStatus,
      /** Made in the Material section (material purchase, return or transfer); changed only there. */
      isMaterial: (MATERIAL_TRANSACTION_TYPES as readonly string[]).includes(t.type) || t.items.some((i) => i.materialId),
      extras: (t.extras ?? null) as { charges: number; discount: number; deduction: number; roundOff: number; paidAmount?: number; deductionNote?: string | null } | null,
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
          hsn: i.hsn,
        })),
      staffPaymentType: t.staffPaymentType,
      /** Who paid, when no company account moved: a staff member's petty cash, or the payer of a party to party payment. */
      chargedTo: t.chargedTo,
      /** Purchase bill or sales invoice: what is paid against it (approved payments) and what is still due. */
      billPayment: t.type === 'purchase' || t.type === 'sales_invoice' ? this.billPayment(t, member) : null,
      /** Payment: the bills it settles. */
      settles: SETTLES[t.type]
        ? t.settles
            .filter((x) => !x.bill.deletedAt)
            .map((x) => ({ billId: x.billId, billType: x.bill.type as BillType, reference: x.bill.reference, date: isoDate(x.bill.date), billTotal: num(x.bill.total)!, amount: num(x.amount)! }))
        : [],
      createdById: t.createdById,
      createdByName: t.createdById ? names.get(t.createdById) ?? null : null,
      createdAt: t.createdAt,
    };
  }

  private billPayment(t: TransactionRow, member: MemberContext) {
    const live = t.settledBy.filter((x) => !x.payment.deletedAt);
    const settled = round2(live.filter((x) => x.payment.approvalStatus === 'approved').reduce((s, x) => s + num(x.amount)!, 0));
    const total = num(t.total)!;
    const retentionHeld = heldRetention(t);
    return {
      settled,
      /** Kept by the client until released; not due yet. */
      retentionHeld,
      balanceDue: Math.max(0, round2(total - retentionHeld - settled)),
      status: billPaymentStatus(total, settled),
      // Keep the bill's true amount due, without disclosing office payment details.
      payments: live
        .filter((x) => !member.projectFinanceOnly || x.payment.projectId === t.projectId)
        .map((x) => ({
          id: x.payment.id,
          type: x.payment.type,
          number: x.payment.number,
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
   * Purchase bills (or sales invoices, for a payment in) of a party with something left to settle, oldest first.
   * "settled" here counts pending payments too, so the same amount isn't promised twice; a payment being edited is left out.
   */
  async openBills(where: Prisma.TransactionWhereInput, partyId: string, excludePaymentId?: string, type: 'purchase' | 'sales_invoice' = 'purchase') {
    const bills = await this.prisma.transaction.findMany({
      where: { AND: [where, { partyId, type, deletedAt: null, approvalStatus: { not: 'rejected' } }] },
      select: { id: true, date: true, reference: true, total: true, retention: true, retentionReleasedAt: true, approvalStatus: true, project: { select: { id: true, name: true } }, items: { select: { materialId: true } } },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    });
    const [reserved, requested] = await Promise.all([this.reserved(this.prisma, bills.map((b) => b.id), excludePaymentId), this.requested(this.prisma, bills.map((b) => b.id))]);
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
          balanceDue: dueOn(b, settled),
          /** Asked for in payment requests not paid yet. */
          requested: requested.get(b.id) ?? 0,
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

  /** Asked for against each bill in payment requests that are waiting or approved, and not paid yet. */
  async requested(tx: Tx, billIds: string[]) {
    if (!billIds.length) return new Map<string, number>();
    const rows = await tx.paymentRequest.groupBy({ by: ['billId'], where: { billId: { in: billIds }, deletedAt: null, status: { in: ['pending', 'approved'] } }, _sum: { amount: true } });
    return new Map(rows.map((r) => [r.billId!, round2(Number(r._sum.amount ?? 0))]));
  }

  /** What a bill still has to be settled, for a new payment. Retention held back isn't due yet. */
  async billDue(tx: Tx, billId: string) {
    const bill = await tx.transaction.findUnique({ where: { id: billId }, select: { total: true, retention: true, retentionReleasedAt: true, deletedAt: true, approvalStatus: true } });
    if (!bill || bill.deletedAt || bill.approvalStatus === 'rejected') return 0;
    const settled = (await this.reserved(tx, [billId])).get(billId) ?? 0;
    return dueOn(bill, settled);
  }

  /** Replaces the bills a payment settles, after checking each is a live bill of the party with enough left. */
  private async writeSettlements(tx: Tx, member: MemberContext, payment: Payer, settlements: Settlement[]) {
    const before = new Map((await tx.billSettlement.findMany({ where: { paymentId: payment.id } })).map((x) => [x.billId, num(x.amount)!]));
    await tx.billSettlement.deleteMany({ where: { paymentId: payment.id } });
    const billTypes = SETTLES[payment.type];
    if (!settlements.length || !billTypes) return;
    // Two payments, or a payment and an edit of the bill, are checked one after the other.
    await lockTransactions(tx, settlements.map((x) => x.billId));
    const bills = await tx.transaction.findMany({
      where: { id: { in: settlements.map((x) => x.billId) }, companyId: member.companyId, type: { in: [...billTypes] }, deletedAt: null },
      select: { id: true, type: true, partyId: true, projectId: true, total: true, retention: true, retentionReleasedAt: true, approvalStatus: true },
    });
    const byId = new Map(bills.map((b) => [b.id, b]));
    const reserved = await this.reserved(tx, bills.map((b) => b.id), payment.id);
    settlements.forEach((x, i) => {
      const b = byId.get(x.billId);
      if (!b || b.approvalStatus === 'rejected' || b.partyId !== billParty(payment, b.type) || (payment.projectId && b.projectId !== payment.projectId)) {
        throw badField(`settlements.${i}.billId`, billTypes[0] === 'purchase' ? 'Pick an open purchase bill of this party' : 'Pick an open sales invoice of this party');
      }
      const settled = reserved.get(b.id) ?? 0;
      const whole = Math.max(0, round2(num(b.total)! - settled));
      // A note corrects the bill itself, retention included; money can only settle what is due. An older payment that already
      // went into the retention keeps what it had.
      const due = NOTE_TYPES.includes(payment.type) || x.amount <= (before.get(b.id) ?? 0) ? whole : dueOn(b, settled);
      if (round2(x.amount) > due) throw badField(`settlements.${i}.amount`, `Only ${formatInr(due)} is left to settle on this ${b.type === 'purchase' ? 'bill' : 'invoice'}`);
    });
    for (const type of billTypes) {
      const side = round2(settlements.filter((x) => byId.get(x.billId)!.type === type).reduce((s, x) => s + x.amount, 0));
      if (side > payment.total) throw badField('settlements', 'Bills settled can’t add up to more than the payment');
    }
    await tx.billSettlement.createMany({ data: settlements.map((x) => ({ paymentId: payment.id, billId: x.billId, amount: x.amount })) });
  }

  /**
   * The payments and notes of a bill's party that settle it or could: how much of each is on this bill, and how much isn't
   * used on another. Write-offs are listed, but undone by deleting them.
   */
  async settlementOptions(member: MemberContext, where: Prisma.TransactionWhereInput, billId: string) {
    const { bill, payments } = await this.loadSettlements(member, where, billId, this.prisma);
    return { bill, payments: payments.filter((p) => !p.hidden).map(({ hidden: _hidden, ...payment }) => payment) };
  }

  private async loadSettlements(member: MemberContext, where: Prisma.TransactionWhereInput, billId: string, tx: Tx) {
    const bill = await tx.transaction.findFirst({
      where: { AND: [where, { id: billId, type: { in: ['purchase', 'sales_invoice'] } }] },
      select: { id: true, companyId: true, type: true, version: true, partyId: true, projectId: true, total: true, retention: true, retentionReleasedAt: true, approvalStatus: true },
    });
    if (!bill) throw new NotFoundException('Bill not found');
    const type = bill.type as BillType;
    const types = (Object.keys(SETTLES) as TransactionKind[]).filter((k) => SETTLES[k]!.includes(type));
    const direct = types.filter((k) => k !== 'party_payment' && !(WRITE_OFF_TYPES as readonly string[]).includes(k));
    const rows = await tx.transaction.findMany({
      where: {
        companyId: bill.companyId,
        deletedAt: null,
        approvalStatus: { not: 'rejected' },
        OR: [
          { settles: { some: { billId } } },
          {
            AND: [
              where,
              { OR: [{ projectId: null }, { projectId: bill.projectId }] },
              {
                OR: [
                  { type: { in: direct }, partyId: bill.partyId, staffPaymentType: null },
                  { type: 'party_payment', ...(type === 'purchase' ? { partyId: bill.partyId } : { chargedToPartyId: bill.partyId }) },
                ],
              },
            ],
          },
        ],
      },
      select: {
        id: true, projectId: true, type: true, number: true, date: true, reference: true, paymentMode: true, approvalStatus: true, total: true,
        settles: { select: { billId: true, amount: true, bill: { select: { type: true, deletedAt: true } } } },
      },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    });
    const payments = rows
      .map((p) => {
        // Party to party settles two sides, each up to its full amount.
        const same = p.settles.filter((x) => x.bill.type === type && !x.bill.deletedAt);
        const amount = round2(same.filter((x) => x.billId === billId).reduce((s, x) => s + num(x.amount)!, 0));
        const elsewhere = round2(same.filter((x) => x.billId !== billId).reduce((s, x) => s + num(x.amount)!, 0));
        const total = num(p.total)!;
        const hidden = !!member.projectFinanceOnly && p.projectId !== bill.projectId;
        return {
          hidden,
          id: p.id, type: p.type, number: p.number, date: isoDate(p.date), reference: p.reference, paymentMode: p.paymentMode, approvalStatus: p.approvalStatus,
          total, amount, available: Math.max(0, round2(total - elsewhere)),
          /** A note corrects one bill, by its full amount. */
          whole: NOTE_TYPES.includes(p.type),
          locked: hidden || (WRITE_OFF_TYPES as readonly string[]).includes(p.type),
        };
      })
      .filter((p) => p.amount > 0 || (p.available > 0 && (!p.whole || p.available === p.total)));
    const total = num(bill.total)!;
    return { bill: { id: bill.id, version: bill.version, type, approvalStatus: bill.approvalStatus, total, retentionHeld: heldRetention(bill) }, payments };
  }

  /** Replaces which payments and notes settle a bill. No money moves, so nothing goes for approval. */
  async settleBill(member: MemberContext, where: Prisma.TransactionWhereInput, billId: string, body: z.output<typeof billSettlementsSchema>) {
    await this.prisma.$transaction(async (tx) => {
      const linked = await tx.billSettlement.findMany({ where: { billId }, select: { paymentId: true } });
      await lockTransactions(tx, [billId, ...linked.map((x) => x.paymentId), ...body.settlements.map((x) => x.paymentId)]);
      const { bill, payments } = await this.loadSettlements(member, where, billId, tx);
      if (bill.approvalStatus === 'rejected') throw new BadRequestException('This bill was rejected');
      await claimVersion(tx, 'transaction', billId);
      const byId = new Map(payments.map((p) => [p.id, p]));
      body.settlements.forEach((x, i) => {
        const p = byId.get(x.paymentId);
        if (!p || p.locked) throw badField(`settlements.${i}.paymentId`, 'Pick a payment or note of this party');
        if (p.whole ? x.amount !== p.total : x.amount > p.available) throw badField(`settlements.${i}.amount`, p.whole ? `A note counts in full: ${formatInr(p.total)}` : `Only ${formatInr(p.available)} of this payment is free`);
      });
      // As in writeSettlements: notes may correct all of the bill, money can only settle what is due.
      const wasPaid = round2(payments.filter((p) => !p.whole).reduce((s, p) => s + p.amount, 0));
      const kept = payments.filter((p) => p.locked).reduce((s, p) => s + p.amount, 0);
      const asked = round2(kept + body.settlements.reduce((s, x) => s + x.amount, 0));
      const money = round2(asked - body.settlements.filter((x) => byId.get(x.paymentId)!.whole).reduce((s, x) => s + x.amount, 0));
      const due = Math.max(round2(bill.total - bill.retentionHeld), wasPaid);
      if (asked > bill.total || money > due) {
        throw badField('settlements', `That settles ${formatInr(asked)}, but only ${formatInr(Math.min(due, bill.total))} is due on this ${bill.type === 'purchase' ? 'bill' : 'invoice'}`);
      }
      const wanted = new Map(body.settlements.map((x) => [x.paymentId, round2(x.amount)]));
      const changed = payments.filter((p) => !p.locked && (wanted.get(p.id) ?? 0) !== p.amount).map((p) => p.id);
      await tx.billSettlement.deleteMany({ where: { billId, paymentId: { in: payments.filter((p) => !p.locked).map((p) => p.id) } } });
      await tx.billSettlement.createMany({ data: [...wanted].map(([paymentId, amount]) => ({ paymentId, billId, amount })) });
      // Someone with one of these payments open must not save the old bills back.
      if (changed.length) await tx.transaction.updateMany({ where: { id: { in: changed } }, data: { version: { increment: 1 } } });
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'transaction', entityId: billId, action: 'settle', changes: { settlements: body.settlements } });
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
    return { ...this.toDto(t, names, member), ...seenBy(member, t), attachments: files.get(t.id) ?? [], approval: approval.get(t.id) ?? null, receipts };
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
    body = { ...body, staffPaymentType: staffPaymentType(body, await this.assertRefs(member, body, projectId)) };
    await this.assertBankAccount(member, body);
    // Entries made from something already approved follow its dates and codes.
    if (!opts.preApproved) await this.assertControls(member, body);
    body.interState = GST_TYPES.includes(body.type) && (await resolveInterState(opts.tx ?? this.prisma, member.companyId, body.partyId, body.interState));
    const totals = computeTransactionTotals(body);
    if (NOTE_TYPES.includes(body.type)) body.settlements = body.settlements.map((x) => ({ ...x, amount: totals.total }));
    const write = async (tx: Prisma.TransactionClient) => {
      if (body.type === 'sales_invoice') body.reference = await claimDocNumber(tx, member.companyId, 'INV', body.reference, 'reference');
      const t = await tx.transaction.create({
        data: {
          companyId: member.companyId,
          projectId,
          number: NUMBERED_TYPES.includes(body.type) ? await claimPaymentNumber(tx, member.companyId, body.number, undefined, NUMBER_PREFIXES[body.type]) : null,
          ...this.fields(body, totals),
          createdById: member.userId,
          items: { create: this.items(body, totals) },
        },
      });
      await this.linkParty(tx, projectId, body.partyId);
      await this.linkParty(tx, projectId, body.type === 'party_payment' ? body.chargedToPartyId : null);
      await this.writeSettlements(tx, member, { id: t.id, type: body.type, projectId, partyId: body.partyId, payerId: body.chargedToPartyId, total: totals.total }, body.settlements);
      await this.attachments.claim(body.attachmentIds, { companyId: member.companyId, projectId, userId: member.userId }, { type: 'transaction', id: t.id }, tx);
      if (!opts.preApproved) await this.submit(tx, member, t.id, projectId, body, totals.total);
      if (body.paidAmount > 0) {
        // The amount paid with the bill settles it; anything above its total stays as an advance.
        const paid = transactionBody({
          type: 'payment_out', date: body.date, partyId: body.partyId, accountId: body.accountId, paymentMode: body.paymentMode, chequeDate: body.chequeDate,
          reference: body.reference, notes: `Paid with bill${body.reference ? ` ${body.reference}` : ''}`, amount: body.paidAmount,
          settlements: [{ billId: t.id, amount: Math.min(body.paidAmount, totals.total) }],
        });
        await this.create(member, projectId, paid, { tx });
      }
      return t.id;
    };
    const id = opts.tx ? await write(opts.tx) : await this.prisma.$transaction(write);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'transaction', entityId: id, action: 'create', changes: { ...body, ...totals } });
    // Inside an outer transaction the row isn't visible yet: the caller's commit comes first.
    if (!opts.tx) await this.notifyPettyCash(member, id);
    return id;
  }

  async update(member: MemberContext, existing: Pick<TransactionRow, 'id' | 'type' | 'projectId' | 'number' | 'reference' | 'date' | 'total' | 'paymentMode' | 'accountId' | 'chargedToPartyId'>, body: TransactionBody) {
    if (existing.type !== body.type) throw new BadRequestException('The type of a transaction can’t be changed');
    body = { ...body, staffPaymentType: staffPaymentType(body, await this.assertRefs(member, body, existing.projectId)) };
    await this.assertControls(member, body, existing.date);
    body.interState = GST_TYPES.includes(body.type) && (await resolveInterState(this.prisma, member.companyId, body.partyId, body.interState));
    const totals = computeTransactionTotals(body);
    if (NOTE_TYPES.includes(body.type)) body.settlements = body.settlements.map((x) => ({ ...x, amount: totals.total }));
    // Entries from before accounts were asked for can still have their notes or date put right without one.
    const moneyChanged = totals.total !== num(existing.total) || body.paymentMode !== existing.paymentMode || body.accountId !== existing.accountId || body.chargedToPartyId !== existing.chargedToPartyId;
    if (moneyChanged) await this.assertBankAccount(member, body);
    const transactionId = existing.id;
    const projectId = existing.projectId;
    await this.prisma.$transaction(async (tx) => {
      // Left empty, the payment keeps the number it has.
      const renumber = NUMBERED_TYPES.includes(body.type) && (!existing.number || (!!body.number && body.number !== existing.number));
      const number = renumber ? { number: await claimPaymentNumber(tx, member.companyId, body.number, transactionId, NUMBER_PREFIXES[body.type]) } : {};
      if (body.type === 'sales_invoice') body.reference = await changeInvoiceNumber(tx, member.companyId, existing, body.reference);
      await lockTransactions(tx, [transactionId, ...body.settlements.map((x) => x.billId)]);
      await claimVersion(tx, 'transaction', transactionId);
      await this.assertEditable(tx, transactionId, body, totals.total);
      await tx.transactionItem.deleteMany({ where: { transactionId } });
      await tx.transaction.update({ where: { id: transactionId }, data: { ...this.fields(body, totals), ...number, items: { create: this.items(body, totals) } } });
      await this.linkParty(tx, projectId, body.partyId);
      await this.linkParty(tx, projectId, body.type === 'party_payment' ? body.chargedToPartyId : null);
      await this.writeSettlements(tx, member, { id: transactionId, type: body.type, projectId, partyId: body.partyId, payerId: body.chargedToPartyId, total: totals.total }, body.settlements);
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
    if (body.type === 'purchase' && (await tx.labourSettlement.count({ where: { transactionId: id } }))) {
      throw new BadRequestException('This bill was made from labour attendance. To change it, delete it and bill the days again');
    }
    if (body.type === 'purchase' || body.type === 'sales_invoice') await this.assertCovers(tx, id, now.partyId, body.partyId, total);
  }

  /** Retention that has been paid out can't be held back again. */
  async assertRetentionFree(tx: Tx, id: string) {
    const t = await tx.transaction.findUniqueOrThrow({ where: { id }, select: { total: true, retention: true } });
    const settled = (await this.reserved(tx, [id])).get(id) ?? 0;
    if (settled > round2(num(t.total)! - num(t.retention)!)) throw new BadRequestException('Some of this retention is already paid, so it can’t be held again. Delete that payment first');
  }

  /** A bill or invoice already paid against keeps its party and stays at least as large as what is paid. */
  async assertCovers(tx: Tx, id: string, partyBefore: string | null, partyId: string | null, total: number) {
    const settled = (await this.reserved(tx, [id])).get(id) ?? 0;
    if (!settled) return;
    if (partyId !== partyBefore) throw badField('partyId', `${formatInr(settled)} is already paid against this bill, so its party can’t be changed`);
    if (total < settled) throw badField('items', `${formatInr(settled)} is already paid against this bill, so its total can’t go below that`);
  }

  /** A bill with something written off can't go before the write-off does. */
  async assertNoWriteOff(tx: Tx, billId: string) {
    const w = await tx.transaction.findFirst({ where: { type: { in: [...WRITE_OFF_TYPES] }, settles: { some: { billId } }, deletedAt: null }, select: { number: true } });
    if (w) throw new BadRequestException(`Part of this bill is written off (${w.number ?? 'write-off'}); delete the write-off first`);
  }

  /** Clears what is left on a bill, or part of it, without money moving. */
  async writeOff(member: MemberContext, where: Prisma.TransactionWhereInput, body: z.output<typeof writeOffSchema>) {
    const found = () => this.prisma.transaction.findFirst({ where: { AND: [where, { id: body.billId, type: { in: ['purchase', 'sales_invoice'] }, deletedAt: null }] } });
    const type = (await found())?.type === 'sales_invoice' ? 'write_off_receivable' : 'write_off_payable';
    // The number before the bill, as payments do, so the two can't wait for each other.
    const number = await claimPaymentNumber(this.prisma, member.companyId, null, undefined, NUMBER_PREFIXES[type]);
    await lockTransactions(this.prisma, [body.billId]);
    const bill = await found();
    if (!bill) throw badField('billId', 'Pick an open bill');
    if (bill.approvalStatus !== 'approved') throw badField('billId', 'Only an approved bill can be written off');
    if (body.kind === 'bad_debt' && bill.type !== 'sales_invoice') throw badField('kind', 'Bad debt is for sales invoices a client will not pay');
    if (body.kind === 'rounding' && body.amount > MAX_ROUNDING) throw badField('amount', `Rounding is up to ${formatInr(MAX_ROUNDING)}. Use a discount for more`);
    if (body.date < bill.date) throw badField('date', 'Pick a date on or after the bill’s');
    await this.workflow.assertDate(member, body.date);
    const due = await this.billDue(this.prisma, bill.id);
    if (body.amount > due) throw badField('amount', `Only ${formatInr(due)} is left on this bill`);
    const t = await this.prisma.transaction.create({
      data: {
        companyId: member.companyId, projectId: bill.projectId, type, writeOffKind: body.kind, date: body.date, partyId: bill.partyId,
        number,
        reference: bill.reference, notes: body.notes, subtotal: body.amount, total: body.amount, createdById: member.userId,
      },
    });
    await this.writeSettlements(this.prisma, member, { id: t.id, type, projectId: bill.projectId, partyId: bill.partyId, total: body.amount }, [{ billId: bill.id, amount: body.amount }]);
    await this.submitForApproval(this.prisma, member, t.id, bill.projectId, `${WRITE_OFF_KIND_LABELS[body.kind]} write-off ${formatInr(body.amount)}${bill.reference ? ` on ${bill.reference}` : ''}`, body.amount);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'transaction', entityId: t.id, action: 'write_off', changes: { ...body } });
    return t.id;
  }

  async remove(member: MemberContext, transactionId: string) {
    const { date } = await this.prisma.transaction.findUniqueOrThrow({ where: { id: transactionId }, select: { date: true } });
    await this.workflow.assertDate(member, date);
    await this.prisma.$transaction(async (tx) => {
      await lockTransactions(tx, [transactionId]);
      await this.assertNoWriteOff(tx, transactionId);
      await this.reopenPaymentRequest(tx, transactionId);
      await tx.paymentRequest.updateMany({ where: { billId: transactionId }, data: { billId: null } });
      await tx.transaction.update({ where: { id: transactionId }, data: { deletedAt: new Date() } });
      await this.approvals.cancel('transaction', transactionId, tx);
      // A deleted payment no longer settles bills; a deleted bill frees the payments set against it (they become advances).
      await tx.billSettlement.deleteMany({ where: { OR: [{ paymentId: transactionId }, { billId: transactionId }] } });
      await tx.proformaInvoice.updateMany({ where: { invoiceId: transactionId }, data: { status: 'open', invoiceId: null } });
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

  /** BOQ invoices are edited from the BOQ, where quantities are checked. */
  assertNotBoq(t: { boqId: string | null; workOrderId: string | null }) {
    if (t.boqId) throw new BadRequestException('This invoice was raised from a BOQ; change it there');
    if (t.workOrderId) throw new BadRequestException('This bill belongs to a work order; change it there');
  }

  /** Starts approval for an entry written elsewhere (material bills and returns). */
  async submitForApproval(tx: Prisma.TransactionClient, member: MemberContext, id: string, projectId: string | null, title: string, total: number, reason: string | null = null) {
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
        reason,
      },
      tx,
    );
    await tx.transaction.update({ where: { id }, data: { approvalStatus: status } });
  }

  /** Date lock. */
  private async assertControls(member: MemberContext, body: TransactionBody, before?: Date) {
    await this.workflow.assertDate(member, body.date, before);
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
        title: `${transactionLabel({ type: body.type, equipment: body.equipmentId })} ${formatInr(total)}${name ? ` · ${name}` : ''}`,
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
          chargedTo: { select: { name: true, memberId: true, type: true } },
        },
      });
      if (!t) return;
      const by = (await userNames(this.prisma, [member.userId])).get(member.userId) ?? 'Someone';
      const where = t.project?.name ?? 'Office';
      const pending = t.approvalStatus === 'pending' ? ' (awaiting approval)' : '';
      const amount = formatInr(num(t.total)!);
      const link = `/c/${member.companyId}/finance/my-petty-cash`;

      if ((t.type === 'payment_out' || t.type === 'party_payment') && t.staffPaymentType === 'petty_cash' && t.party?.memberId && t.party.memberId !== member.id) {
        await this.notifications.notify(member.companyId, [t.party.memberId], {
          type: 'petty_cash_given',
          title: `${amount} petty cash given to you${pending}`,
          body: `From ${t.type === 'party_payment' ? t.chargedTo!.name : by} · ${where}${t.notes ? ` · ${t.notes}` : ''}`,
          link,
        });
      }
      if (t.chargedTo && STAFF_PARTY_TYPES.includes(t.chargedTo.type)) {
        const what = t.type !== 'expense' ? `paid ${partyDisplayName(t) ?? 'someone'}` : 'spent';
        const admins = (await this.notifications.admins(member.companyId)).filter((m) => m !== member.id && m !== t.chargedTo!.memberId);
        await this.notifications.notify(member.companyId, admins, {
          type: 'petty_cash_spent',
          title: `${t.chargedTo.name} ${what} ${amount} from petty cash${pending}`,
          body: `${transactionLabel(t)} · ${where}${t.notes ? ` · ${t.notes}` : ''}`,
          link: `/c/${member.companyId}/finance/transactions?open=${id}`,
        });
        if (t.chargedTo.memberId && t.chargedTo.memberId !== member.id) {
          await this.notifications.notify(member.companyId, [t.chargedTo.memberId], {
            type: 'petty_cash_spent',
            title: `${amount} charged to your petty cash${pending}`,
            body: `${transactionLabel(t)} entered by ${by} · ${where}`,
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
    const cost = body.type === 'purchase' || body.type === 'expense';
    const { charges, discount, deduction, roundOff } = totals;
    return {
      type: body.type,
      date: body.date,
      partyId: body.partyId,
      equipmentId: cost ? body.equipmentId : null,
      periodFrom: cost && body.equipmentId ? body.periodFrom : null,
      periodTo: cost && body.equipmentId ? body.periodTo : null,
      taskId: cost ? body.taskId : null,
      dueDate: body.type === 'purchase' || body.type === 'sales_invoice' ? body.dueDate : null,
      chequeDate: body.paymentMode === 'cheque' && !ITEMISED_TYPES.includes(body.type) ? body.chequeDate : null,
      extras: charges || discount || deduction || roundOff ? { charges, discount, deduction, roundOff } : Prisma.DbNull,
      otherParty: body.otherParty,
      // Bills move no money: what is paid with one is a payment of its own.
      accountId: ITEMISED_TYPES.includes(body.type) ? null : body.accountId,
      staffPaymentType: body.staffPaymentType,
      chargedToPartyId: body.chargedToPartyId,
      // Paid by someone else: no company bank or cash account moves.
      ...(body.chargedToPartyId ? { accountId: null } : {}),
      paymentMode: body.paidAmount > 0 ? null : body.paymentMode,
      reference: body.reference,
      notes: body.notes,
      gstRate: GST_TYPES.includes(body.type) ? body.gstRate : 0,
      subtotal: totals.subtotal,
      cgst: totals.cgst,
      sgst: totals.sgst,
      igst: totals.igst,
      interState: !!body.interState,
      total: totals.total,
    };
  }

  private items(body: TransactionBody, totals: ReturnType<typeof computeTransactionTotals>) {
    if (!ITEMISED_TYPES.includes(body.type)) return [];
    return body.items.map((i, idx) => ({ description: i.description, quantity: i.quantity, unit: i.unit, rate: i.rate, amount: totals.items[idx].amount, sort: idx }));
  }

  /** A bank transfer or cheque names one of the company's bank accounts, so its balance follows. */
  private async assertBankAccount(member: MemberContext, body: TransactionBody) {
    if (!needsBankAccount(body)) return;
    if (!body.accountId) throw badField('accountId', 'Pick the bank account');
    if (!(await this.prisma.account.count({ where: { id: body.accountId, companyId: member.companyId, deletedAt: null, type: 'bank' } }))) throw badField('accountId', 'Pick a bank account for a bank transfer or cheque');
  }

  /** Checks the party, account, equipment, task and payer; returns the party's type. */
  private async assertRefs(member: MemberContext, body: TransactionBody, projectId: string | null): Promise<PartyType | null> {
    const bad = badField;
    const party = body.partyId ? await this.prisma.party.findFirst({ where: { id: body.partyId, companyId: member.companyId, deletedAt: null }, select: { type: true } }) : null;
    if (body.partyId && !party) throw bad('partyId', 'Pick a valid party');
    if (body.accountId && !(await this.prisma.account.count({ where: { id: body.accountId, companyId: member.companyId, deletedAt: null } }))) {
      throw bad('accountId', 'Pick a valid account');
    }
    if (body.equipmentId && !(await this.prisma.equipment.count({ where: { id: body.equipmentId, companyId: member.companyId, deletedAt: null } }))) {
      throw bad('equipmentId', 'Pick equipment from the register');
    }
    if (body.taskId && !(projectId && (await this.prisma.task.count({ where: { id: body.taskId, companyId: member.companyId, projectId } })))) {
      throw bad('taskId', 'Pick a task of this project');
    }
    if (body.chargedToPartyId) {
      const holder = await this.prisma.party.findFirst({
        where: { id: body.chargedToPartyId, companyId: member.companyId, deletedAt: null },
        select: { type: true, memberId: true },
      });
      const staff = !!holder && STAFF_PARTY_TYPES.includes(holder.type);
      if (body.type === 'party_payment') {
        if (!holder) throw bad('chargedToPartyId', 'Pick a valid party');
      } else if (!staff) throw bad('chargedToPartyId', 'Pick a staff member or worker who holds petty cash');
      // Someone who can't see Finance may only spend their own petty cash.
      if (staff && !hasPermission(member, 'finance', 'view') && holder.memberId !== member.id) throw bad('chargedToPartyId', 'You can only spend your own petty cash');
    }
    return party?.type ?? null;
  }
}

/** Retention the client still holds back. */
const heldRetention = (t: { retention: Prisma.Decimal; retentionReleasedAt: Date | null }) => (t.retentionReleasedAt ? 0 : num(t.retention)!);

/** What can still be paid on a bill once `settled` of it is spoken for. The one rule for lists, payments, requests and write-offs. */
const dueOn = (t: { total: Prisma.Decimal; retention: Prisma.Decimal; retentionReleasedAt: Date | null }, settled: number) => Math.max(0, round2(num(t.total)! - heldRetention(t) - settled));

/** Whose bill a payment may settle: party to party settles the receiver's purchase bills and the payer's sales invoices. */
const billParty = (p: Payer, billType: TransactionKind) => (p.type === 'party_payment' && billType === 'sales_invoice' ? p.payerId : p.partyId);

/** Payments to and from a staff or worker party are petty cash (the default) or salary; nothing else carries the type. */
function staffPaymentType(body: TransactionBody, partyType: PartyType | null) {
  if ((body.type !== 'payment_out' && body.type !== 'payment_in' && body.type !== 'party_payment') || !partyType || !STAFF_PARTY_TYPES.includes(partyType)) return null;
  return body.staffPaymentType ?? 'petty_cash';
}
