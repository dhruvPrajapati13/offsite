/**
 * Milestone 3: Payroll. Salary templates, the salary calculator, month attendance summary and pay rules.
 * The API and the seed use these functions, and the web uses them for live previews, so the numbers match.
 */
import { z } from 'zod';
import { optionalDate, optionalText, trimmed } from './schemas.js';
import { PAYMENT_MODES, round2 } from './site.js';

// ---------- Salary templates ----------

export const EARNING_TYPES = ['pct_gross', 'pct_basic', 'fixed', 'remainder'] as const;
export const DEDUCTION_TYPES = ['pct_basic', 'pct_gross', 'fixed'] as const;
export type EarningType = (typeof EARNING_TYPES)[number];
export type DeductionType = (typeof DEDUCTION_TYPES)[number];
export const EARNING_TYPE_LABELS: Record<EarningType, string> = {
  pct_gross: '% of gross',
  pct_basic: '% of basic',
  fixed: 'Fixed ₹',
  remainder: 'Rest of gross',
};
export const DEDUCTION_TYPE_LABELS: Record<DeductionType, string> = {
  pct_basic: '% of basic',
  pct_gross: '% of gross',
  fixed: 'Fixed ₹',
};

const nonNegative = (label: string) => z.coerce.number({ message: `Enter ${label}` }).min(0, `${label} can’t be negative`).max(1e8);
const optionalLimit = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((v, ctx) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    if (Number.isNaN(n) || n <= 0) {
      ctx.addIssue({ code: 'custom', message: 'Enter an amount more than 0, or leave it empty' });
      return z.NEVER;
    }
    return n;
  });

export const earningComponentSchema = z.object({
  name: trimmed(60).min(1, 'Name the earning'),
  type: z.enum(EARNING_TYPES),
  value: nonNegative('a value'),
});
export const deductionComponentSchema = z.object({
  name: trimmed(60).min(1, 'Name the deduction'),
  type: z.enum(DEDUCTION_TYPES),
  value: nonNegative('a value'),
  /** Upper limit on the base the % applies to, e.g. PF on basic up to ₹15,000. */
  baseCap: optionalLimit,
  /** Applies only when the monthly gross is at most this, e.g. ESI up to ₹21,000. */
  maxGross: optionalLimit,
});
export type EarningComponent = z.output<typeof earningComponentSchema>;
export type DeductionComponent = z.output<typeof deductionComponentSchema>;

export const templateComponentsSchema = z
  .object({
    earnings: z.array(earningComponentSchema).min(1, 'Add at least one earning').max(20),
    deductions: z.array(deductionComponentSchema).max(20),
  })
  .refine((c) => c.earnings.filter((e) => e.type === 'remainder').length <= 1, {
    message: 'Only one earning can take the rest of the gross',
    path: ['earnings'],
  })
  .refine((c) => c.earnings[0]?.type !== 'pct_basic' && c.earnings[0]?.type !== 'remainder', {
    message: 'The first earning is the basic: make it a % of gross or a fixed amount',
    path: ['earnings'],
  });
export type TemplateComponents = z.output<typeof templateComponentsSchema>;

export const salaryTemplateSchema = z.object({
  name: trimmed(80).min(2, 'Name the template'),
  isDefault: z.boolean().default(false),
  components: templateComponentsSchema,
});
export type SalaryTemplateInput = z.input<typeof salaryTemplateSchema>;

/** Pre-filled "Standard (PF + ESI)" template. */
export const DEFAULT_TEMPLATE_NAME = 'Standard (PF + ESI)';
export const DEFAULT_TEMPLATE_COMPONENTS: TemplateComponents = {
  earnings: [
    { name: 'Basic', type: 'pct_gross', value: 50 },
    { name: 'HRA', type: 'pct_basic', value: 40 },
    { name: 'Special allowance', type: 'remainder', value: 0 },
  ],
  deductions: [
    { name: 'Provident fund (PF)', type: 'pct_basic', value: 12, baseCap: 15000, maxGross: null },
    { name: 'ESI', type: 'pct_gross', value: 0.75, baseCap: null, maxGross: 21000 },
    { name: 'Professional tax', type: 'fixed', value: 200, baseCap: null, maxGross: null },
  ],
};

export interface PayLine {
  name: string;
  amount: number;
}

/**
 * Splits a salary into earnings and works out template deductions.
 *
 * - The template is applied to `monthlyGross` (the full month), then every earning is scaled by
 *   earnedGross ÷ monthlyGross, so fixed amounts are prorated the same way as percentages.
 * - The first earning is the basic. Earnings are worked out in order: % of gross, fixed, % of basic;
 *   a "remainder" earning takes whatever is left of the gross (never below 0).
 * - Deductions: % of earned basic or earned gross (with an optional cap on that base), or a fixed amount
 *   (only when something was earned). A deduction with maxGross applies only when `eligibilityGross`
 *   (the full monthly salary) is at most that limit.
 */
export function computeSalary(
  components: TemplateComponents,
  p: { monthlyGross: number; earnedGross: number; eligibilityGross?: number },
): { earnings: PayLine[]; deductions: PayLine[]; gross: number; totalDeductions: number } {
  const full = Math.max(0, p.monthlyGross);
  const factor = full > 0 ? Math.max(0, p.earnedGross) / full : 0;
  const amounts: number[] = components.earnings.map(() => 0);
  let basic = 0;
  components.earnings.forEach((e, i) => {
    if (e.type === 'pct_gross') amounts[i] = (full * e.value) / 100;
    if (e.type === 'fixed') amounts[i] = e.value;
    if (i === 0) basic = amounts[i];
  });
  components.earnings.forEach((e, i) => {
    if (e.type === 'pct_basic') amounts[i] = (basic * e.value) / 100;
  });
  const others = amounts.reduce((s, a) => s + a, 0);
  components.earnings.forEach((e, i) => {
    if (e.type === 'remainder') amounts[i] = Math.max(0, full - others);
  });
  const earnings = components.earnings.map((e, i) => ({ name: e.name, amount: round2(amounts[i] * factor) }));
  const gross = round2(earnings.reduce((s, e) => s + e.amount, 0));
  const earnedBasic = earnings[0]?.amount ?? 0;
  const eligibility = p.eligibilityGross ?? full;

  const deductions = components.deductions
    .filter((d) => d.maxGross === null || d.maxGross === undefined || eligibility <= d.maxGross)
    .map((d) => {
      let amount = 0;
      if (d.type === 'fixed') amount = gross > 0 ? d.value : 0;
      else {
        const base = d.type === 'pct_basic' ? earnedBasic : gross;
        const capped = d.baseCap ? Math.min(base, d.baseCap) : base;
        amount = (capped * d.value) / 100;
      }
      return { name: d.name, amount: round2(amount) };
    })
    .filter((d) => d.amount > 0);
  return { earnings, deductions, gross, totalDeductions: round2(deductions.reduce((s, d) => s + d.amount, 0)) };
}

// ---------- Month attendance ----------

export const PAYROLL_DAY_STATUSES = ['present', 'absent', 'half_day', 'paid_leave', 'unpaid_leave', 'week_off', 'holiday'] as const;
export type PayrollDayStatus = (typeof PAYROLL_DAY_STATUSES)[number];

/**
 * A member's status for a day: an explicit attendance entry wins; otherwise a holiday; otherwise a weekly
 * off day; otherwise unmarked. (Team Schedule uses the same rule.)
 */
export function payrollDayStatus(entry: PayrollDayStatus | null | undefined, isHoliday: boolean, isWeekOff: boolean): PayrollDayStatus | 'unmarked' {
  if (entry) return entry;
  if (isHoliday) return 'holiday';
  if (isWeekOff) return 'week_off';
  return 'unmarked';
}

export interface PayrollMonthSummary {
  daysInMonth: number;
  presentDays: number;
  halfDays: number;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  absentDays: number;
  weekOffDays: number;
  holidayDays: number;
  /** Unmarked working days still in the future (when a run is made before the month ends). */
  futureDays: number;
  overtimeHours: number;
  /** Worked days (present, half = 0.5, paid leave) per project id, or "office". */
  projectDays: Record<string, number>;
}

/** "2026-11" → days of that month as YYYY-MM-DD strings. */
export function payrollMonthDays(month: string): string[] {
  const [y, m] = month.split('-').map(Number);
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
}

/** "2026-11" → "November 2026". */
export function payrollMonthLabel(month: string) {
  const [y, m] = month.split('-').map(Number);
  return new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/**
 * Counts a member's month. `entries` maps YYYY-MM-DD to their attendance entry; `today` (YYYY-MM-DD) decides
 * which unmarked days are still to come.
 */
export function summarizePayrollMonth(p: {
  month: string;
  /** source "leave" marks entries written by approved leave. */
  entries: Map<string, { status: PayrollDayStatus; overtimeHours: number; projectId: string | null; source?: string | null }>;
  holidays: Set<string>;
  weekOffDays: number[];
  today: string;
  /** Days before joining are ignored (not paid, not absent). */
  joiningDate?: string | null;
}): PayrollMonthSummary {
  const s: PayrollMonthSummary = {
    daysInMonth: 0,
    presentDays: 0,
    halfDays: 0,
    paidLeaveDays: 0,
    unpaidLeaveDays: 0,
    absentDays: 0,
    weekOffDays: 0,
    holidayDays: 0,
    futureDays: 0,
    overtimeHours: 0,
    projectDays: {},
  };
  const worked = (projectId: string | null, days: number) => {
    const key = projectId ?? 'office';
    s.projectDays[key] = round2((s.projectDays[key] ?? 0) + days);
  };
  for (const iso of payrollMonthDays(p.month)) {
    s.daysInMonth++;
    if (p.joiningDate && iso < p.joiningDate) continue;
    const e = p.entries.get(iso);
    const weekday = new Date(`${iso}T00:00:00Z`).getUTCDay();
    const status = payrollDayStatus(e?.status, p.holidays.has(iso), p.weekOffDays.includes(weekday));
    s.overtimeHours = round2(s.overtimeHours + (e?.overtimeHours ?? 0));
    switch (status) {
      case 'present':
        s.presentDays++;
        worked(e!.projectId, 1);
        break;
      case 'half_day':
        // A half day of approved leave is half worked and half paid leave, so the whole day is paid.
        if (e!.source === 'leave') {
          s.presentDays += 0.5;
          s.paidLeaveDays += 0.5;
          worked(e!.projectId, 1);
        } else {
          s.halfDays++;
          worked(e!.projectId, 0.5);
        }
        break;
      case 'paid_leave':
        s.paidLeaveDays++;
        worked(e!.projectId, 1);
        break;
      case 'unpaid_leave':
        s.unpaidLeaveDays++;
        break;
      case 'absent':
        s.absentDays++;
        break;
      case 'week_off':
        s.weekOffDays++;
        break;
      case 'holiday':
        s.holidayDays++;
        break;
      default:
        if (iso > p.today) s.futureDays++;
        else s.absentDays++;
    }
  }
  return s;
}

// ---------- Pay for one person ----------

export interface PayInput {
  wageType: 'monthly' | 'daily';
  /** Monthly salary, or the daily rate for daily-wage staff. */
  rate: number;
  overtimeRate: number;
  components: TemplateComponents;
  summary: PayrollMonthSummary;
  tds?: number;
  adjustment?: number;
  /** Most that may be recovered against salary advances this month. */
  advanceDue?: number;
}

export interface PayResult {
  payableDays: number;
  earnings: PayLine[];
  deductions: PayLine[];
  gross: number;
  overtimePay: number;
  totalDeductions: number;
  tds: number;
  adjustment: number;
  advanceRecovery: number;
  net: number;
}

/**
 * Pay rules:
 * - Monthly staff: payable days = present + ½ × half days + paid leave + week-offs + holidays + future unmarked
 *   days; unmarked past working days and unpaid leave are unpaid. Earned gross = salary × payable ÷ days in month.
 * - Daily-wage staff: payable days = present + ½ × half days + paid leave (week-offs and holidays unpaid);
 *   gross = daily rate × payable days. The template splits it as if it were the whole month.
 * - A half day written by approved leave (half_day with source "leave") counts as ½ present + ½ paid leave:
 *   a fully paid day.
 * - Overtime = hours × overtime rate, an "Overtime" earning outside the template split.
 * - Net before recovery = gross + overtime − template deductions − TDS + adjustment;
 *   advance recovery = min(advance due, net before recovery); net = net before recovery − recovery.
 */
export function computePay(p: PayInput): PayResult {
  const s = p.summary;
  const worked = s.presentDays + s.halfDays * 0.5 + s.paidLeaveDays;
  const payableDays = p.wageType === 'monthly' ? worked + s.weekOffDays + s.holidayDays + s.futureDays : worked;
  const earnedGross = p.wageType === 'monthly' ? (p.rate * payableDays) / Math.max(1, s.daysInMonth) : p.rate * payableDays;
  const monthlyGross = p.wageType === 'monthly' ? p.rate : earnedGross;
  const salary = computeSalary(p.components, { monthlyGross, earnedGross, eligibilityGross: monthlyGross });
  const overtimePay = round2(s.overtimeHours * p.overtimeRate);
  const tds = round2(p.tds ?? 0);
  const adjustment = round2(p.adjustment ?? 0);
  const beforeRecovery = round2(salary.gross + overtimePay - salary.totalDeductions - tds + adjustment);
  const advanceRecovery = round2(Math.max(0, Math.min(p.advanceDue ?? 0, beforeRecovery)));
  return {
    payableDays: round2(payableDays),
    earnings: overtimePay > 0 ? [...salary.earnings, { name: 'Overtime', amount: overtimePay }] : salary.earnings,
    deductions: salary.deductions,
    gross: salary.gross,
    overtimePay,
    totalDeductions: salary.totalDeductions,
    tds,
    adjustment,
    advanceRecovery,
    net: round2(beforeRecovery - advanceRecovery),
  };
}

/**
 * Splits an amount over keys in proportion to their weights, in paise, so the parts add up exactly
 * (leftover paise go to the largest remainders, ties by key, so the result doesn't depend on key order).
 * With no weights everything goes to `fallback`.
 */
export function allocateByWeight(amount: number, weights: Record<string, number>, fallback = 'office'): Record<string, number> {
  const entries = Object.entries(weights).filter(([, w]) => w > 0);
  if (!entries.length) return { [fallback]: round2(amount) };
  const total = entries.reduce((s, [, w]) => s + w, 0);
  const paise = Math.round(amount * 100);
  const parts = entries.map(([k, w]) => {
    const exact = (paise * w) / total;
    return { k, p: Math.floor(exact), rem: exact - Math.floor(exact) };
  });
  let left = paise - parts.reduce((s, x) => s + x.p, 0);
  const order = [...parts].sort((a, b) => b.rem - a.rem || a.k.localeCompare(b.k));
  for (let i = 0; left > 0; i = (i + 1) % order.length, left--) order[i].p++;
  return Object.fromEntries(parts.map((x) => [x.k, x.p / 100]));
}

// ---------- Indian amount in words ----------

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function twoDigits(n: number) {
  return n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`;
}
function threeDigits(n: number) {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  return [h ? `${ONES[h]} Hundred` : '', rest ? twoDigits(rest) : ''].filter(Boolean).join(' ');
}

/** 152345.5 → "Rupees One Lakh Fifty Two Thousand Three Hundred Forty Five and Fifty Paise Only". */
export function amountInWords(amount: number) {
  const rupees = Math.floor(Math.abs(amount));
  const paise = Math.round((Math.abs(amount) - rupees) * 100);
  const parts: string[] = [];
  const crore = Math.floor(rupees / 1e7);
  const lakh = Math.floor((rupees % 1e7) / 1e5);
  const thousand = Math.floor((rupees % 1e5) / 1e3);
  const rest = rupees % 1000;
  if (crore) parts.push(`${crore >= 100 ? threeDigits(crore) : twoDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rest) parts.push(threeDigits(rest));
  const words = parts.join(' ') || 'Zero';
  return `${amount < 0 ? 'Minus ' : ''}Rupees ${words}${paise ? ` and ${twoDigits(paise)} Paise` : ''} Only`;
}

// ---------- Requests ----------

const monthString = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Pick a month');

export const payrollRunCreateSchema = z.object({ month: monthString, notes: optionalText(500) });

const signedMoney = (label: string) =>
  z
    .union([z.number(), z.string(), z.null()])
    .optional()
    .transform((v, ctx) => {
      if (v === null || v === undefined || v === '') return 0;
      const n = Number(v);
      if (Number.isNaN(n) || Math.abs(n) > 1e8) {
        ctx.addIssue({ code: 'custom', message: `Enter ${label}` });
        return z.NEVER;
      }
      return n;
    });

export const payrollItemUpdateSchema = z.object({
  tds: signedMoney('TDS').refine((n) => n >= 0, 'TDS can’t be negative'),
  adjustment: signedMoney('an adjustment'),
  note: optionalText(500),
});
export type PayrollItemUpdateInput = z.input<typeof payrollItemUpdateSchema>;

export const payrollPaySchema = z.object({
  date: z.iso.date('Pick a date').transform((v) => new Date(v)),
  accountId: z.union([z.uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
  paymentMode: z.enum(PAYMENT_MODES).default('bank_transfer'),
});
export type PayrollPayInput = z.input<typeof payrollPaySchema>;

export const WAGE_TYPES = ['monthly', 'daily'] as const;
export const WAGE_TYPE_LABELS: Record<(typeof WAGE_TYPES)[number], string> = { monthly: 'Monthly salary', daily: 'Daily wage' };

const optionalMoney = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((v, ctx) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    if (Number.isNaN(n) || n < 0 || n > 1e8) {
      ctx.addIssue({ code: 'custom', message: 'Enter an amount' });
      return z.NEVER;
    }
    return n;
  });

export const staffPaySchema = z
  .object({
    wageType: z.enum(WAGE_TYPES),
    monthlySalary: optionalMoney,
    dailyRate: optionalMoney,
    overtimeRate: optionalMoney.transform((v) => v ?? 0),
    salaryTemplateId: z.union([z.uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
    bankName: optionalText(80),
    bankAccount: optionalText(30),
    ifsc: z
      .union([z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'IFSC looks like HDFC0001234'), z.literal(''), z.null()])
      .optional()
      .transform((v) => v || null),
    pan: z
      .union([z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, 'PAN looks like ABCDE1234F'), z.literal(''), z.null()])
      .optional()
      .transform((v) => v || null),
    uan: optionalText(20),
    esiNumber: optionalText(20),
  })
  .superRefine((s, ctx) => {
    if (s.wageType === 'monthly' && !s.monthlySalary) ctx.addIssue({ code: 'custom', path: ['monthlySalary'], message: 'Enter the monthly salary' });
    if (s.wageType === 'daily' && !s.dailyRate) ctx.addIssue({ code: 'custom', path: ['dailyRate'], message: 'Enter the daily rate' });
  });
export type StaffPayInput = z.input<typeof staffPaySchema>;

export const salaryAdvanceSchema = z
  .object({
    memberId: z.uuid('Pick a person'),
    date: z.iso.date('Pick a date').transform((v) => new Date(v)),
    amount: z.coerce.number({ message: 'Enter the amount' }).positive('Must be more than 0').max(1e8),
    monthlyRecovery: z.coerce.number({ message: 'Enter the monthly recovery' }).positive('Must be more than 0').max(1e8),
    accountId: z.union([z.uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
    note: optionalText(500),
  })
  .refine((a) => a.monthlyRecovery <= a.amount, { message: 'Can’t recover more than the advance each month', path: ['monthlyRecovery'] });
export type SalaryAdvanceInput = z.input<typeof salaryAdvanceSchema>;

export const contractorRangeSchema = z
  .object({ from: z.iso.date('Pick a date'), to: z.iso.date('Pick a date') })
  .refine((r) => r.to >= r.from, { message: '“To” must be on or after “From”', path: ['to'] });

export const contractorSettleSchema = z
  .object({ partyId: z.uuid(), projectId: z.uuid(), from: z.iso.date(), to: z.iso.date(), billDate: optionalDate })
  .refine((r) => r.to >= r.from, { message: '“To” must be on or after “From”', path: ['to'] });
