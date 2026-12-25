/** Purchase orders to material suppliers, and work orders to subcontractors with measured work and bills. */
import { z } from 'zod';
import type { ApprovalStatus } from './approvals.js';
import type { InvoiceTotals } from './boq.js';
import { gstRate, interState, maybe, nonNegative, optionalAmount, optionalMoney, percent, qty } from './fields.js';
import { optionalDate, optionalText, trimmed } from './schemas.js';
import { attachmentIds, optionalId, requiredDate } from './site.js';

export const ORDER_STATUSES = ['open', 'closed', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
/** closed: nothing more is expected. cancelled: nothing ever came of it. */
export const orderStatusSchema = z.object({ status: z.enum(ORDER_STATUSES) });

// ---------- Purchase orders ----------
export const purchaseOrderSchema = z
  .object({
    number: optionalText(30),
    date: requiredDate,
    vendorId: z.uuid('Pick the vendor'),
    deliveryDate: optionalDate,
    deliverTo: optionalText(300),
    lines: z
      .array(
        z.object({
          materialId: z.uuid('Pick a material'),
          requestLineId: optionalId,
          quantity: qty,
          rate: nonNegative('a rate'),
          discount: percent,
          gstRate,
          specs: optionalText(500),
        }),
      )
      .min(1, 'Add at least one material')
      .max(200),
    charges: optionalAmount,
    roundOff: optionalMoney,
    interState,
    terms: optionalText(4000),
    notes: optionalText(1000),
    attachmentIds,
  })
  .superRefine((o, ctx) => {
    if (o.deliveryDate && o.deliveryDate < o.date) ctx.addIssue({ code: 'custom', path: ['deliveryDate'], message: 'Delivery can’t be before the order date' });
    const ids = o.lines.map((l) => l.requestLineId).filter(Boolean);
    if (new Set(ids).size !== ids.length) ctx.addIssue({ code: 'custom', path: ['lines'], message: 'A request item is listed twice' });
  });
export type PurchaseOrderBody = z.output<typeof purchaseOrderSchema>;

export interface PurchaseOrderRow {
  id: string;
  number: string;
  date: string;
  vendor: { id: string; name: string };
  deliveryDate: string | null;
  status: OrderStatus;
  approvalStatus: ApprovalStatus;
  itemCount: number;
  /** Share of the ordered quantity received, 0 to 100 (each item counts the same). */
  received: number;
  /** Null for people who can't see money. */
  total: number | null;
  billed: number | null;
}

export interface PurchaseOrderLineView {
  id: string;
  material: { id: string; name: string; unit: string };
  specs: string | null;
  request: { lineId: string; number: string } | null;
  quantity: number;
  received: number;
  billed: number;
  rate: number | null;
  discount: number;
  gstRate: number;
  amount: number | null;
}

export interface PurchaseOrderDetail extends Omit<PurchaseOrderRow, 'vendor'> {
  version: number;
  vendor: { id: string; name: string; gstin: string | null; address: string | null; phone: string | null };
  deliverTo: string | null;
  terms: string | null;
  notes: string | null;
  interState: boolean;
  totals: { subtotal: number; cgst: number; sgst: number; igst: number; charges: number; roundOff: number; total: number } | null;
  lines: PurchaseOrderLineView[];
  receipts: { id: string; number: string | null; date: string }[];
  bills: { id: string; reference: string | null; date: string; total: number; approvalStatus: ApprovalStatus }[];
  createdByName: string | null;
}

/** An order's rate after its line discount: what a bill's rate is compared with. */
export const effectiveRate = (l: { rate: number; discount: number }) => l.rate * (1 - l.discount / 100);

// ---------- Work orders ----------
export const workOrderSchema = z
  .object({
    number: optionalText(30),
    title: trimmed(200).min(2, 'Enter a title'),
    date: requiredDate,
    partyId: z.uuid('Pick the subcontractor'),
    startDate: optionalDate,
    endDate: optionalDate,
    costCodeId: optionalId,
    retentionPct: percent,
    terms: optionalText(4000),
    notes: optionalText(1000),
    items: z
      .array(
        z.object({
          /** An item already on the order; empty: a new one. */
          id: optionalId,
          boqItemId: optionalId,
          description: trimmed(300).min(2, 'Describe the work'),
          unit: trimmed(20).min(1, 'Enter a unit'),
          quantity: qty,
          rate: nonNegative('a rate'),
          gstRate,
          hsn: optionalText(20),
        }),
      )
      .min(1, 'Add at least one item')
      .max(300),
    attachmentIds,
  })
  .refine((o) => !o.startDate || !o.endDate || o.endDate >= o.startDate, { message: 'The end can’t be before the start', path: ['endDate'] });
export type WorkOrderBody = z.output<typeof workOrderSchema>;

/** Quantity done on one item since the last measurement; negative corrects an earlier one. */
export const workMeasurementSchema = z.object({
  itemId: z.uuid('Pick an item'),
  date: requiredDate,
  quantity: maybe(-1e9, 1e9, 'Enter a quantity').refine((v) => v !== null && v !== 0, 'Enter a quantity').transform((v) => v!),
  note: optionalText(500),
});

export const workBillSchema = z.object({
  /** The subcontractor's bill number. */
  reference: optionalText(60),
  date: requiredDate,
  lines: z.array(z.object({ itemId: z.uuid(), quantity: qty })).min(1, 'Enter a quantity to bill').max(300),
  retentionPct: percent,
  deduction: optionalAmount,
  deductionNote: optionalText(200),
  roundOff: optionalMoney,
  interState,
  notes: optionalText(1000),
  attachmentIds,
});
export type WorkBillBody = z.output<typeof workBillSchema>;

export interface WorkOrderRow {
  id: string;
  number: string;
  title: string;
  date: string;
  party: { id: string; name: string };
  status: OrderStatus;
  approvalStatus: ApprovalStatus;
  endDate: string | null;
  /** Measured work as a share of the order value, 0 to 100. */
  progress: number;
  /** Before GST; null for people who can't see money. */
  value: number | null;
  workDone: number | null;
  billed: number | null;
}

export interface WorkOrderItemView {
  id: string;
  boqItemId: string | null;
  description: string;
  unit: string;
  quantity: number;
  rate: number | null;
  gstRate: number;
  hsn: string | null;
  amount: number | null;
  doneQty: number;
  billedQty: number;
}

export interface WorkBillView {
  id: string;
  version: number;
  reference: string | null;
  date: string;
  subtotal: number;
  total: number;
  retention: number;
  retentionPct: number;
  retentionReleasedAt: string | null;
  deduction: number;
  deductionNote: string | null;
  roundOff: number;
  interState: boolean;
  notes: string | null;
  settled: number;
  dueNow: number;
  approvalStatus: ApprovalStatus;
  lines: { itemId: string; quantity: number }[];
}

export interface WorkOrderDetail extends WorkOrderRow {
  version: number;
  startDate: string | null;
  costCodeId: string | null;
  retentionPct: number;
  terms: string | null;
  notes: string | null;
  items: WorkOrderItemView[];
  measurements: { id: string; itemId: string; date: string; quantity: number; note: string | null; by: string | null }[];
  bills: WorkBillView[];
  /** Material issued to the subcontractor from the project's stock. */
  issues: { entryId: string; date: string; material: string; unit: string; quantity: number }[];
  createdByName: string | null;
}
export type WorkBillTotals = InvoiceTotals;
