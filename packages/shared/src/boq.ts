/**
 * BOQ (bill of quantities), project budget and client billing. Schemas validate on the API and in the web forms; the
 * calculations are the same on both sides.
 */
import { z } from 'zod';
import { optionalText, trimmed } from './schemas.js';
import { gstRate, interState, maybe, nonNegative, optionalAmount, optionalMoney, percent, qty } from './fields.js';
import { attachmentIds, daysBetween, optionalId, requiredDate, round2, taxSplit, transactionItemSchema } from './site.js';

export const BOQ_STATUSES = ['draft', 'agreed'] as const;
export type BoqStatus = (typeof BOQ_STATUSES)[number];
/** A draft that was agreed before is being revised. */
export const boqStatusLabel = (b: { status: BoqStatus; revision: number }) =>
  b.status === 'agreed' ? 'Agreed' : b.revision > 0 ? 'Being revised' : 'Draft';

export const BOQ_COMPONENT_KINDS = ['material', 'labour', 'equipment', 'subcontract', 'other'] as const;
export type BoqComponentKind = (typeof BOQ_COMPONENT_KINDS)[number];
export const BOQ_COMPONENT_LABELS: Record<BoqComponentKind, string> = {
  material: 'Material',
  labour: 'Labour',
  equipment: 'Equipment',
  subcontract: 'Subcontract',
  other: 'Other',
};

export const round3 = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000;
const n = (v: unknown) => {
  const x = typeof v === 'string' ? Number(v.replace(/,/g, '')) : Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
};
const given = (v: unknown) => v !== null && v !== undefined && v !== '';

// ---------- BOQ ----------
export const boqSchema = z.object({
  number: optionalText(30),
  title: trimmed(150).min(2, 'Enter a title'),
  date: requiredDate,
  clientId: optionalId,
  /** Discount agreed on the whole BOQ (%); lowers the value, the work done and every bill alike. */
  discountPct: percent,
  /** Held back from each bill until the client releases it (% before GST). */
  retentionPct: percent,
  terms: optionalText(4000),
  notes: optionalText(2000),
});
export type BoqInput = z.input<typeof boqSchema>;

export const boqSectionSchema = z.object({ name: trimmed(150).min(1, 'Enter a section name') });

const dimension = maybe(0.001, 1e7, 'Enter a number more than 0');
export const boqItemSchema = z.object({
  sectionId: optionalId,
  code: optionalText(30),
  name: trimmed(300).min(2, 'Enter the item'),
  description: optionalText(2000),
  unit: trimmed(20).min(1, 'Enter a unit'),
  /** Number × length × width × height. Any given: the quantity is their product. */
  nos: dimension,
  length: dimension,
  width: dimension,
  height: dimension,
  quantity: maybe(0, 1e9, 'Enter a quantity'),
  /** Cost of one unit. With a rate breakdown, its total is used instead. */
  unitCost: optionalAmount,
  markupPct: maybe(-100, 10000, 'Enter a markup %').transform((v) => v ?? 0),
  /** Sale rate typed over the calculated one; the markup follows from it. */
  saleRate: maybe(0, 1e11, 'Enter a rate'),
  gstRate,
  hsn: optionalText(12),
  costCodeId: optionalId,
  components: z
    .array(z.object({ kind: z.enum(BOQ_COMPONENT_KINDS), name: trimmed(150).min(1, 'Describe it'), unit: optionalText(20), quantity: qty, rate: nonNegative('a rate') }))
    .max(50)
    .default([]),
});
export type BoqItemInput = z.input<typeof boqItemSchema>;
export type BoqItemBody = z.output<typeof boqItemSchema>;

export interface BoqItemFigures {
  quantity: number;
  unitCost: number;
  markupPct: number;
  saleRate: number;
  /** Before GST. */
  cost: number;
  amount: number;
  gst: number;
}

/** Quantity from the measurements, cost from the breakdown, and sale rate = cost × (1 + markup). */
export function computeBoqItem(i: {
  nos?: unknown; length?: unknown; width?: unknown; height?: unknown; quantity?: unknown; unitCost?: unknown; markupPct?: unknown; saleRate?: unknown; gstRate?: unknown;
  components?: { quantity: unknown; rate: unknown }[];
}): BoqItemFigures {
  const dims = [i.nos, i.length, i.width, i.height].filter(given).map(n);
  const quantity = round3(dims.length ? dims.reduce((a, b) => a * b, 1) : n(i.quantity));
  const unitCost = round2(i.components?.length ? i.components.reduce((s, c) => s + n(c.quantity) * n(c.rate), 0) : n(i.unitCost));
  const typed = given(i.saleRate);
  const saleRate = round2(typed ? n(i.saleRate) : unitCost * (1 + n(i.markupPct) / 100));
  const markupPct = typed ? (unitCost > 0 ? round2((saleRate / unitCost - 1) * 100) : 0) : n(i.markupPct);
  const amount = round2(quantity * saleRate);
  return { quantity, unitCost, markupPct, saleRate, cost: round2(quantity * unitCost), amount, gst: round2((amount * n(i.gstRate)) / 100) };
}

/** What a quantity of a BOQ item is worth to the client before GST, after the BOQ discount. */
export const boqAmount = (quantity: number, saleRate: number, discountPct: number) => round2(quantity * saleRate * (1 - discountPct / 100));

export const boqMilestoneSchema = z
  .object({
    name: trimmed(200).min(2, 'Enter a milestone'),
    /** Either a share of the BOQ value or a fixed amount, before GST. */
    pct: maybe(0.01, 100, 'Enter 0.01 to 100'),
    amount: maybe(0.01, 1e12, 'Enter an amount'),
    gstRate,
    hsn: optionalText(12),
    dueDate: z.union([z.iso.date(), z.iso.datetime(), z.literal(''), z.null()]).optional().transform((v) => (v ? new Date(v.slice(0, 10)) : null)),
  })
  .refine((m) => (m.pct === null) !== (m.amount === null), { message: 'Enter a percentage or an amount', path: ['amount'] });
export type BoqMilestoneInput = z.input<typeof boqMilestoneSchema>;

export const boqLinksSchema = z.object({
  links: z.array(z.object({ taskId: z.uuid('Pick a task'), quantity: qty })).max(100),
}).refine((l) => new Set(l.links.map((x) => x.taskId)).size === l.links.length, { message: 'A task is listed twice', path: ['links'] });

export const boqMeasurementSchema = z.object({ date: requiredDate, quantity: qty, note: optionalText(500) });
export const boqAgreeSchema = z.object({ note: optionalText(500) });

// ---------- Excel import ----------
export const BOQ_IMPORT_COLUMNS = [
  'Section', 'Code', 'Item', 'Description', 'Unit', 'Nos', 'Length', 'Width', 'Height', 'Quantity', 'Unit cost', 'Markup %', 'Sale rate', 'GST %', 'HSN/SAC', 'Cost code',
] as const;
export const boqImportSchema = z.object({
  rows: z.array(boqItemSchema.omit({ sectionId: true, components: true }).extend({ section: optionalText(150) })).min(1, 'Nothing to import').max(2000),
});
export type BoqImportRow = z.input<typeof boqImportSchema>['rows'][number];
export interface BoqImportPreview {
  rows: { row: number; errors: string[]; data: BoqImportRow; amount: number }[];
  total: number;
  errorCount: number;
}

// ---------- Budget ----------
export const projectBudgetSchema = z
  .object({ lines: z.array(z.object({ costCodeId: optionalId, amount: nonNegative('an amount') })).max(300) })
  .refine((b) => new Set(b.lines.map((l) => l.costCodeId)).size === b.lines.length, { message: 'A cost code is listed twice', path: ['lines'] });

export interface ProjectBudgetView {
  lines: { costCodeId: string | null; code: string; name: string; groupId: string | null; budget: number; boqCost: number; actual: number | null; left: number | null }[];
  budget: number;
  boqCost: number;
  actual: number | null;
}

/** Income and cost before GST; money received includes it. Bills and costs awaiting approval aren't counted. */
export interface ProjectCommercial {
  boqCount: number;
  /** Agreed BOQs, at the value last agreed. */
  boqValue: number;
  workDone: number;
  invoiced: number;
  /** Work done but not billed from the BOQ. */
  unbilled: number;
  received: number;
  cost: number;
  margin: number;
  marginPct: number | null;
}

// ---------- Client billing ----------
export const INVOICE_KINDS = ['ra', 'milestone'] as const;
export type InvoiceKind = (typeof INVOICE_KINDS)[number];
export const INVOICE_KIND_LABELS: Record<InvoiceKind, string> = { ra: 'RA bill', milestone: 'Milestone bill' };

export const boqInvoiceSchema = z
  .object({
    kind: z.enum(INVOICE_KINDS),
    number: optionalText(30),
    date: requiredDate,
    clientId: z.uuid('Pick the client'),
    lines: z.array(z.object({ boqItemId: z.uuid(), quantity: qty })).max(1000).default([]),
    milestoneIds: z.array(z.uuid()).max(100).default([]),
    /** Work outside the BOQ, added to the same bill. */
    extras: z
      .array(z.object({ description: trimmed(300).min(1, 'Describe the item'), quantity: qty, unit: optionalText(20), rate: nonNegative('a rate'), gstRate, hsn: optionalText(12) }))
      .max(50)
      .default([]),
    interState,
    retentionPct: percent,
    deduction: optionalAmount,
    deductionNote: optionalText(200),
    roundOff: optionalMoney.refine((v) => Math.abs(v) <= 10, 'Round-off is at most ₹10'),
    notes: optionalText(1000),
    attachmentIds,
  })
  .superRefine((b, ctx) => {
    if (b.kind === 'ra' && b.milestoneIds.length) ctx.addIssue({ code: 'custom', path: ['milestoneIds'], message: 'Milestones go on a milestone bill' });
    if (b.kind === 'milestone' && b.lines.length) ctx.addIssue({ code: 'custom', path: ['lines'], message: 'BOQ quantities go on an RA bill' });
    if (!b.lines.length && !b.milestoneIds.length) {
      ctx.addIssue({ code: 'custom', path: [b.kind === 'ra' ? 'lines' : 'milestoneIds'], message: b.kind === 'ra' ? 'Enter the quantity to bill for at least one item' : 'Pick at least one milestone' });
    }
    if (new Set(b.lines.map((l) => l.boqItemId)).size !== b.lines.length) ctx.addIssue({ code: 'custom', path: ['lines'], message: 'An item is listed twice' });
  });
export type BoqInvoiceInput = z.input<typeof boqInvoiceSchema>;
export type BoqInvoiceBody = z.output<typeof boqInvoiceSchema>;

export interface InvoiceTotals {
  lines: { amount: number; tax: number }[];
  /** Before GST. */
  subtotal: number;
  cgst: number;
  sgst: number;
  igst: number;
  deduction: number;
  roundOff: number;
  total: number;
  /** Part of the total the client keeps until it is released. */
  retention: number;
  /** Total less retention. */
  dueNow: number;
}

/** Lines are amounts before GST. Total = subtotal + GST − deduction + round-off; retention stays inside the total. */
export function computeInvoice(b: { lines: { amount: number; gstRate: unknown }[]; interState: boolean; retentionPct?: unknown; deduction?: unknown; roundOff?: unknown }): InvoiceTotals {
  const lines = b.lines.map((l) => ({ amount: round2(l.amount), tax: round2((l.amount * n(l.gstRate)) / 100) }));
  const subtotal = round2(lines.reduce((s, l) => s + l.amount, 0));
  const { cgst, sgst, igst } = taxSplit(lines.reduce((s, l) => s + l.tax, 0), b.interState);
  const deduction = round2(n(b.deduction));
  const roundOff = round2(n(b.roundOff));
  const total = round2(subtotal + cgst + sgst + igst - deduction + roundOff);
  const retention = round2((subtotal * n(b.retentionPct)) / 100);
  return { lines, subtotal, cgst, sgst, igst, deduction, roundOff, total, retention, dueNow: round2(total - retention) };
}

// ---------- Progress ----------
export interface ProgressTask {
  id: string;
  parentId: string | null;
  startDate: Date;
  endDate: Date;
  plannedQty: number;
  doneQty: number;
  status?: string;
}
export const taskDuration = (t: { startDate: Date; endDate: Date }) => Math.max(1, daysBetween(t.startDate, t.endDate) + 1);
export const taskFraction = (t: { plannedQty: number; doneQty: number }) => Math.min(1, Math.max(0, t.doneQty) / Math.max(t.plannedQty, 1e-9));

/** Done fraction (0 to 1) of every task; a group is the duration-weighted average of the tasks under it, cancelled ones left out. */
export function taskFractions(tasks: ProgressTask[]) {
  const children = new Map<string, ProgressTask[]>();
  for (const t of tasks) if (t.parentId) children.set(t.parentId, [...(children.get(t.parentId) ?? []), t]);
  const memo = new Map<string, { weight: number; done: number }>();
  const visit = (t: ProgressTask): { weight: number; done: number } => {
    const known = memo.get(t.id);
    if (known) return known;
    const kids = (children.get(t.id) ?? []).map(visit);
    // A cancelled task keeps its own fraction (the work done stands) but weighs nothing in its group.
    const cancelled = !kids.length && t.status === 'cancelled';
    const weight = kids.length ? kids.reduce((s, k) => s + k.weight, 0) : cancelled ? 0 : taskDuration(t);
    const done = kids.length ? kids.reduce((s, k) => s + k.done, 0) : weight * taskFraction(t);
    const r = { weight, done };
    memo.set(t.id, r);
    return r;
  };
  const parents = new Set(children.keys());
  return new Map(tasks.map((t) => { const r = visit(t); return [t.id, parents.has(t.id) ? (r.weight ? r.done / r.weight : 0) : taskFraction(t)] as const; }));
}

// ---------- Views returned by the API ----------
export interface BoqTotals {
  /** What the client pays for the whole BOQ, before GST and after the discount. */
  value: number;
  cost: number;
  gst: number;
  /** Value of the work done so far, before GST. */
  workDone: number;
  /** Billed before GST: bills not rejected or deleted, including those awaiting approval. */
  billed: number;
  /** workDone − billed. */
  unbilled: number;
  progress: number;
}

export interface BoqListRow {
  id: string;
  number: string;
  title: string;
  date: string;
  client: { id: string; name: string } | null;
  status: BoqStatus;
  revision: number;
  itemCount: number;
  totals: BoqTotals;
}

export interface BoqItemView {
  id: string;
  version: number;
  sectionId: string | null;
  code: string | null;
  name: string;
  description: string | null;
  unit: string;
  nos: number | null;
  length: number | null;
  width: number | null;
  height: number | null;
  quantity: number;
  unitCost: number;
  markupPct: number;
  saleRate: number;
  gstRate: number;
  hsn: string | null;
  costCodeId: string | null;
  components: { kind: BoqComponentKind; name: string; unit: string | null; quantity: number; rate: number }[];
  /** Before GST, after the BOQ discount. */
  amount: number;
  links: { taskId: string; name: string; quantity: number; progress: number }[];
  /** Quantity done: from the linked tasks, or measured. */
  doneQty: number;
  measured: boolean;
  billedQty: number;
}

export interface BoqMilestoneView {
  id: string;
  name: string;
  pct: number | null;
  /** Before GST. */
  amount: number;
  gstRate: number;
  hsn: string | null;
  dueDate: string | null;
  invoice: { id: string; number: string | null } | null;
}

export interface BoqDetail extends Omit<BoqListRow, 'itemCount'> {
  version: number;
  discountPct: number;
  retentionPct: number;
  terms: string | null;
  notes: string | null;
  agreedAt: string | null;
  /** The company and the client are in different states, by their GST numbers. */
  interState: boolean;
  sections: { id: string; name: string }[];
  items: BoqItemView[];
  milestones: BoqMilestoneView[];
  revisions: { revision: number; value: number; note: string | null; agreedAt: string; agreedBy: string | null }[];
}

export interface BoqInvoiceRow {
  id: string;
  number: string | null;
  kind: InvoiceKind;
  date: string;
  subtotal: number;
  total: number;
  retention: number;
  retentionReleased: boolean;
  received: number;
  dueNow: number;
  approvalStatus: 'pending' | 'approved' | 'rejected';
}

export const PROFORMA_STATUSES = ['open', 'converted', 'cancelled'] as const;
export type ProformaStatus = (typeof PROFORMA_STATUSES)[number];
export const PROFORMA_STATUS_LABELS: Record<ProformaStatus, string> = { open: 'Not converted', converted: 'Converted', cancelled: 'Cancelled' };
/** Made from a BOQ (its quantities or milestones), or typed line by line. */
export type ProformaKind = InvoiceKind | 'custom';

export interface ProformaRow {
  id: string;
  version: number;
  number: string;
  kind: ProformaKind;
  date: string;
  status: ProformaStatus;
  subtotal: number;
  total: number;
  /** The invoice it became. */
  invoiceId: string | null;
  invoiceNumber: string | null;
  client: { id: string; name: string } | null;
  project: { id: string; name: string };
  boq: { id: string; number: string } | null;
}

/** A proforma with no BOQ behind it. Converting it makes an ordinary sales invoice with the same lines. */
export const proformaSchema = z.object({
  number: optionalText(30),
  date: requiredDate,
  clientId: z.uuid('Pick the client'),
  items: z.array(transactionItemSchema).min(1, 'Add at least one item').max(200),
  gstRate,
  interState,
  notes: optionalText(1000),
});
export type ProformaInput = z.input<typeof proformaSchema>;
export type ProformaBody = z.output<typeof proformaSchema>;

export const proformaListQuerySchema = z.object({ status: z.enum(PROFORMA_STATUSES).optional(), clientId: z.uuid().optional() });

/** A saved bill with what the form needs to open it again. */
export interface BoqInvoiceDetail {
  id: string;
  version: number;
  number: string | null;
  kind: InvoiceKind;
  date: string;
  clientId: string;
  client: { name: string; gstin: string | null; address: string | null };
  approvalStatus: 'pending' | 'approved' | 'rejected';
  interState: boolean;
  retentionPct: number;
  retention: number;
  retentionReleasedAt: string | null;
  deductionNote: string | null;
  notes: string | null;
  totals: Omit<InvoiceTotals, 'lines'>;
  received: number;
  dueNow: number;
  lines: {
    boqItemId: string | null;
    milestoneId: string | null;
    description: string;
    code: string | null;
    hsn: string | null;
    unit: string | null;
    rate: number;
    discount: number;
    gstRate: number;
    boqQty: number | null;
    /** Billed on earlier bills, on this one, and in all. */
    previousQty: number | null;
    quantity: number;
    cumulativeQty: number | null;
    amount: number;
  }[];
}
