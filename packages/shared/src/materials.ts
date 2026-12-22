/**
 * Material section: library, material requests, stock entries (received, used, wastage, transfers, returns)
 * and material purchase bills. Schemas validate on the API and in the web forms.
 */
import { z } from 'zod';
import { parseDecimal, parseMoney } from './validation.js';
import { optionalText, trimmed } from './schemas.js';
import { amount, attachmentIds, GST_RATES, optionalId, PAYMENT_MODES, requiredDate, round2 } from './site.js';

// ---------- Entry types ----------
export const MATERIAL_ENTRY_TYPES = ['received', 'transfer_in', 'used', 'wastage', 'transfer_out', 'returned'] as const;
export type MaterialEntryType = (typeof MATERIAL_ENTRY_TYPES)[number];
export const STOCK_IN_TYPES: readonly MaterialEntryType[] = ['received', 'transfer_in'];
export const STOCK_OUT_TYPES: readonly MaterialEntryType[] = ['used', 'wastage', 'transfer_out', 'returned'];
export const MATERIAL_ENTRY_LABELS: Record<MaterialEntryType, string> = {
  received: 'Received',
  transfer_in: 'Transfer in',
  used: 'Used',
  wastage: 'Wastage',
  transfer_out: 'Transfer out',
  returned: 'Returned to vendor',
};
/** Prefix of the document number each entry type gets (others are not numbered). */
export const ENTRY_NUMBER_PREFIX: Partial<Record<MaterialEntryType, string>> = {
  received: 'GRN',
  transfer_out: 'DC',
  returned: 'MRET',
};

// ---------- Requests ----------
export const MATERIAL_REQUEST_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type MaterialRequestStatus = (typeof MATERIAL_REQUEST_STATUSES)[number];
/** Tabs of the Material requests drawer. "Ordered" = approved lines marked ordered or partly/fully received. */
export const REQUEST_TABS = ['pending', 'approved', 'ordered', 'rejected'] as const;
export type RequestTab = (typeof REQUEST_TABS)[number];
export const REQUEST_TAB_LABELS: Record<RequestTab, string> = {
  pending: 'Pending',
  approved: 'Approved',
  ordered: 'Ordered',
  rejected: 'Rejected',
};

// ---------- Helpers ----------
const qty = amount(0.001, 1e9, 'a quantity');
const nonNegative = (label: string) => amount(0, 1e12, label);
const optionalMoney = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((v, ctx) => {
    if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) return 0;
    const n = parseMoney(v);
    if (Number.isNaN(n) || Math.abs(n) > 1e12) {
      ctx.addIssue({ code: 'custom', message: 'Enter an amount' });
      return z.NEVER;
    }
    return n;
  });
const percent = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((v, ctx) => {
    if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) return 0;
    const n = parseDecimal(v);
    if (Number.isNaN(n) || n < 0 || n > 100) {
      ctx.addIssue({ code: 'custom', message: 'Enter 0 to 100' });
      return z.NEVER;
    }
    return n;
  });
const gstRate = z.coerce
  .number()
  .refine((r) => (GST_RATES as readonly number[]).includes(r), 'Pick a GST rate')
  .default(0);
const docNumber = optionalText(30);

// ---------- Library ----------
export const materialCategorySchema = z.object({ name: trimmed(100).min(2, 'Enter a category name') });
export type MaterialCategoryInput = z.input<typeof materialCategorySchema>;

export const materialSchema = z.object({
  name: trimmed(150).min(2, 'Enter a material name'),
  categoryId: optionalId,
  unit: trimmed(20).min(1, 'Enter a unit, e.g. bags'),
  specs: optionalText(500),
  hsnCode: optionalText(20),
});
export type MaterialInput = z.input<typeof materialSchema>;

export const materialListQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  categoryId: z.uuid().optional(),
});

// ---------- Project materials ----------
export const addProjectMaterialsSchema = z.object({ materialIds: z.array(z.uuid()).min(1, 'Pick a material').max(200) });
export const estimateSchema = z.object({ estimatedQty: nonNegative('a quantity') });

// ---------- Requests ----------
export const materialRequestSchema = z.object({
  number: docNumber,
  date: requiredDate,
  notes: optionalText(1000),
  lines: z
    .array(z.object({ materialId: z.uuid('Pick a material'), quantity: qty, specs: optionalText(500) }))
    .min(1, 'Add at least one material')
    .max(100),
  attachmentIds,
});
export type MaterialRequestInput = z.input<typeof materialRequestSchema>;

export const requestListQuerySchema = z.object({
  tab: z.enum(REQUEST_TABS).default('pending'),
  number: z.string().trim().max(30).optional(),
  materialId: z.uuid().optional(),
  categoryId: z.uuid().optional(),
});

export const requestDecisionSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  comment: optionalText(500),
});

export const markOrderedSchema = z.object({
  lineIds: z.array(z.uuid()).min(1, 'Pick a request item').max(200),
  partyId: optionalId,
});

// ---------- Entries ----------
export const receivedSchema = z.object({
  number: docNumber,
  date: requiredDate,
  partyId: optionalId,
  deliveryChallan: optionalText(60),
  vehicleNo: optionalText(30),
  notes: optionalText(1000),
  lines: z
    .array(z.object({ materialId: z.uuid('Pick a material'), quantity: qty, specs: optionalText(500), requestLineId: optionalId }))
    .min(1, 'Add at least one material')
    .max(100),
  attachmentIds,
});
export type ReceivedInput = z.input<typeof receivedSchema>;

export const usageSchema = z.object({
  type: z.enum(['used', 'wastage']),
  date: requiredDate,
  taskId: optionalId,
  equipment: optionalText(100),
  notes: optionalText(1000),
  lines: z.array(z.object({ materialId: z.uuid('Pick a material'), quantity: qty })).min(1, 'Add at least one material').max(100),
  attachmentIds,
});
export type UsageInput = z.input<typeof usageSchema>;

const pricedLine = z.object({
  materialId: z.uuid('Pick a material'),
  quantity: qty,
  rate: nonNegative('a rate'),
  gstRate,
  discount: percent,
});

export const transferOutSchema = z.object({
  number: docNumber,
  date: requiredDate,
  toProjectId: z.uuid('Pick the project to send to'),
  requestId: optionalId,
  lines: z.array(pricedLine).min(1, 'Add at least one material').max(100),
  charges: optionalMoney,
  reference: optionalText(60),
  eWayBillNo: optionalText(30),
  vehicleNo: optionalText(30),
  costCodeId: optionalId,
  notes: optionalText(1000),
  attachmentIds,
});
export type TransferOutInput = z.input<typeof transferOutSchema>;

export const transferInSchema = z.object({
  date: requiredDate,
  lines: z.array(z.object({ materialId: z.uuid(), defectQty: nonNegative('a quantity') })).max(100).default([]),
  costCodeId: optionalId,
  notes: optionalText(1000),
  attachmentIds,
});
export type TransferInInput = z.input<typeof transferInSchema>;

export const entryListQuerySchema = z.object({
  type: z.enum(MATERIAL_ENTRY_TYPES).optional(),
  materialId: z.uuid().optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});

// ---------- Bills and returns ----------
export const materialBillSchema = z
  .object({
    date: requiredDate,
    partyId: z.uuid('Pick the vendor'),
    reference: optionalText(60),
    lines: z
      .array(pricedLine.extend({ specs: optionalText(500), receivedLineId: optionalId }))
      .min(1, 'Add at least one material')
      .max(200),
    charges: optionalMoney,
    discount: optionalMoney,
    deduction: optionalMoney,
    roundOff: optionalMoney,
    paidAmount: optionalMoney,
    accountId: optionalId,
    paymentMode: z.union([z.enum(PAYMENT_MODES), z.literal(''), z.null()]).optional().transform((v) => v || null),
    costCodeId: optionalId,
    notes: optionalText(1000),
    attachmentIds,
  })
  .superRefine((b, ctx) => {
    if (b.paidAmount < 0) ctx.addIssue({ code: 'custom', path: ['paidAmount'], message: 'Enter an amount' });
    const ids = b.lines.map((l) => l.receivedLineId).filter(Boolean);
    if (new Set(ids).size !== ids.length) ctx.addIssue({ code: 'custom', path: ['lines'], message: 'A received item is listed twice' });
  });
export type MaterialBillInput = z.input<typeof materialBillSchema>;

export const materialReturnSchema = z.object({
  number: docNumber,
  date: requiredDate,
  partyId: z.uuid('Pick the vendor'),
  lines: z
    .array(z.object({ materialId: z.uuid('Pick a material'), quantity: qty, rate: nonNegative('a rate') }))
    .min(1, 'Add at least one material')
    .max(100),
  gstRate,
  discount: optionalMoney,
  charges: optionalMoney,
  reference: optionalText(60),
  notes: optionalText(1000),
  attachmentIds,
});
export type MaterialReturnInput = z.input<typeof materialReturnSchema>;

/** Extra amounts on a material bill, return or transfer, kept on the transaction. */
export interface MaterialBillExtras {
  charges: number;
  discount: number;
  deduction: number;
  roundOff: number;
  paidAmount?: number;
}

export interface MaterialBillTotals {
  lines: { taxable: number; tax: number; amount: number }[];
  subtotal: number;
  cgst: number;
  sgst: number;
  charges: number;
  discount: number;
  deduction: number;
  roundOff: number;
  total: number;
}

const n = (v: unknown) => {
  const x = typeof v === 'string' ? parseDecimal(v) : Number(v);
  return Number.isFinite(x) ? x : 0;
};

/**
 * Totals of a material bill, return or transfer. Per line: taxable = qty × rate less the line discount %,
 * tax = taxable × GST % (the line's, else the bill's). Total = taxable + GST (split equally into CGST and SGST)
 * + additional charges − bill discount − deduction + round-off.
 */
export function computeMaterialBill(b: {
  lines: { quantity: number | string; rate: number | string; gstRate?: number | string | null; discount?: number | string | null }[];
  gstRate?: number | string | null;
  charges?: number | string | null;
  discount?: number | string | null;
  deduction?: number | string | null;
  roundOff?: number | string | null;
}): MaterialBillTotals {
  const lines = b.lines.map((l) => {
    const taxable = round2(n(l.quantity) * n(l.rate) * (1 - n(l.discount) / 100));
    const rate = l.gstRate === undefined || l.gstRate === null || n(l.gstRate) === 0 ? n(b.gstRate) : n(l.gstRate);
    const tax = round2((taxable * rate) / 100);
    return { taxable, tax, amount: round2(taxable + tax) };
  });
  const subtotal = round2(lines.reduce((s, l) => s + l.taxable, 0));
  const half = round2(lines.reduce((s, l) => s + l.tax, 0) / 2);
  const charges = round2(n(b.charges));
  const discount = round2(n(b.discount));
  const deduction = round2(n(b.deduction));
  const roundOff = round2(n(b.roundOff));
  return {
    lines,
    subtotal,
    cgst: half,
    sgst: half,
    charges,
    discount,
    deduction,
    roundOff,
    total: round2(subtotal + half * 2 + charges - discount - deduction + roundOff),
  };
}

/** Next document number for a prefix: one more than the highest "PREFIX-n" already used. */
export function nextDocNumber(prefix: string, existing: string[]): string {
  const re = new RegExp(`^${prefix}-(\\d+)$`);
  let max = 0;
  for (const s of existing) {
    const m = re.exec(s);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}-${max + 1}`;
}

// ---------- Views returned by the API ----------
export interface MaterialView {
  id: string;
  name: string;
  unit: string;
  specs: string | null;
  hsnCode: string | null;
  category: { id: string; name: string } | null;
}
