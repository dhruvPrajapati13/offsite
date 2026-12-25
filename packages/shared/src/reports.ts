/** Milestone 4: report catalogue, filters and result shapes (shared by the API and the Reports pages). */
import { z } from 'zod';

export const REPORT_GROUPS = ['sales', 'boq', 'payments', 'progress', 'purchase', 'parties', 'materials', 'team'] as const;
export type ReportGroup = (typeof REPORT_GROUPS)[number];
export const REPORT_GROUP_LABELS: Record<ReportGroup, string> = {
  sales: 'Sales',
  boq: 'BOQ & client billing',
  payments: 'Payments',
  progress: 'Progress & tasks',
  purchase: 'Purchase & expense',
  parties: 'Party balances',
  materials: 'Materials & inventory',
  team: 'Team & payroll',
};

/** Filters a report can take. `dateRange` = from/to; `asOf` uses `to` as the cut-off date. */
export const REPORT_FILTERS = ['dateRange', 'asOf', 'month', 'project', 'party', 'account', 'member'] as const;
export type ReportFilterKey = (typeof REPORT_FILTERS)[number];

export type ReportColumnType = 'text' | 'money' | 'number' | 'date' | 'percent';

export interface ReportColumn {
  key: string;
  label: string;
  type: ReportColumnType;
  /** Summed into the totals row. */
  total?: boolean;
}

export type ReportCell = string | number | null;

export interface ReportCatalogueItem {
  key: string;
  group: ReportGroup;
  title: string;
  description: string;
  filters: ReportFilterKey[];
  /** Filters that must be chosen before the report can run (e.g. the party for a statement). */
  required: ReportFilterKey[];
}

export interface ReportResult {
  key: string;
  title: string;
  group: ReportGroup;
  columns: ReportColumn[];
  rows: Record<string, ReportCell>[];
  totals: Record<string, ReportCell> | null;
  notes: string[];
  /** The filters actually used, with defaults filled in. */
  filters: ReportQuery;
  /** One line describing the filters, for print and Excel. */
  filterSummary: string;
  companyName: string;
  generatedAt: string;
}

const isoDate = z.iso.date();
const optionalUuid = z
  .union([z.uuid(), z.literal('')])
  .optional()
  .transform((v) => v || undefined);

export const reportQuerySchema = z
  .object({
    from: isoDate.optional(),
    to: isoDate.optional(),
    month: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Pick a month')
      .optional(),
    projectId: optionalUuid,
    partyId: optionalUuid,
    accountId: optionalUuid,
    memberId: optionalUuid,
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { message: '“To” must be on or after “From”', path: ['to'] });
export type ReportQuery = z.output<typeof reportQuerySchema>;

/** Date range presets used by the Reports filter row (Indian financial year runs April–March). */
export function reportRangePreset(preset: 'this_month' | 'last_month' | 'this_quarter' | 'this_fy' | 'last_fy', today = new Date()) {
  const y = today.getFullYear();
  const m = today.getMonth(); // 0-based
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const last = (yy: number, mm: number) => new Date(yy, mm + 1, 0);
  switch (preset) {
    case 'this_month':
      return { from: iso(new Date(y, m, 1)), to: iso(last(y, m)) };
    case 'last_month':
      return { from: iso(new Date(y, m - 1, 1)), to: iso(last(y, m - 1)) };
    case 'this_quarter': {
      const q = Math.floor(m / 3) * 3;
      return { from: iso(new Date(y, q, 1)), to: iso(last(y, q + 2)) };
    }
    case 'this_fy': {
      const start = m >= 3 ? y : y - 1;
      return { from: iso(new Date(start, 3, 1)), to: iso(new Date(start + 1, 2, 31)) };
    }
    case 'last_fy': {
      const start = (m >= 3 ? y : y - 1) - 1;
      return { from: iso(new Date(start, 3, 1)), to: iso(new Date(start + 1, 2, 31)) };
    }
  }
}

/** Ageing buckets for receivables and payables, by days since the document date. */
export const AGEING_BUCKETS = [
  { key: 'd0_30', label: '0–30 days', min: 0, max: 30 },
  { key: 'd31_60', label: '31–60 days', min: 31, max: 60 },
  { key: 'd61_90', label: '61–90 days', min: 61, max: 90 },
  { key: 'd90_plus', label: 'Over 90 days', min: 91, max: Infinity },
] as const;

/**
 * Ages an outstanding balance FIFO: payments clear the oldest charges first; what's left of each charge
 * is aged by its date. `charges` and `payments` are positive amounts.
 */
export function ageOutstanding(
  charges: { date: string; amount: number }[],
  paymentsTotal: number,
  asOf: string,
): Record<(typeof AGEING_BUCKETS)[number]['key'], number> & { total: number } {
  const out = { d0_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, total: 0 };
  let paid = paymentsTotal;
  const asOfMs = Date.parse(`${asOf}T00:00:00Z`);
  for (const c of [...charges].sort((a, b) => a.date.localeCompare(b.date))) {
    const cleared = Math.min(paid, c.amount);
    paid -= cleared;
    const left = Math.round((c.amount - cleared) * 100) / 100;
    if (left <= 0) continue;
    const age = Math.max(0, Math.round((asOfMs - Date.parse(`${c.date}T00:00:00Z`)) / 86_400_000));
    const bucket = AGEING_BUCKETS.find((b) => age >= b.min && age <= b.max)!;
    out[bucket.key] = Math.round((out[bucket.key] + left) * 100) / 100;
    out.total = Math.round((out.total + left) * 100) / 100;
  }
  return out;
}
