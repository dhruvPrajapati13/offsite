/**
 * Milestone 2: project work. Parties, transactions (with CGST + SGST), to-dos, tasks,
 * labour attendance and drawings. Schemas validate on the API and in the web forms.
 */
import { z } from 'zod';
import { optionalDate, optionalText, trimmed } from './schemas.js';

/** Accepts "YYYY-MM-DD" or a full ISO timestamp (what a parsed form Date serialises to); stored as a date. */
export const requiredDate = z
  .union([z.iso.date('Pick a date'), z.iso.datetime('Pick a date')], 'Pick a date')
  .transform((v) => new Date(v.length === 10 ? v : v.slice(0, 10)));
export const optionalId = z
  .union([z.uuid(), z.literal(''), z.null()])
  .optional()
  .transform((v) => v || null);
export const attachmentIds = z.array(z.uuid()).max(10, 'Attach up to 10 files').default([]);

/** A number typed into a form (string or number), required, within a range. */
export const amount = (min: number, max: number, label = 'a number') =>
  z.union([z.number(), z.string()]).transform((v, ctx) => {
    const n = typeof v === 'number' ? v : v.trim() === '' ? Number.NaN : Number(v.replace(/,/g, ''));
    if (Number.isNaN(n)) {
      ctx.addIssue({ code: 'custom', message: `Enter ${label}` });
      return z.NEVER;
    }
    if (n < min || n > max) {
      ctx.addIssue({ code: 'custom', message: min > 0 && n <= 0 ? 'Must be more than 0' : `Enter a value between ${min} and ${max}` });
      return z.NEVER;
    }
    return n;
  });

/** Rounds to paise (2 decimals) without floating-point drift. */
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

// ---------- Parties ----------
/** Front and back of a card. */
const identityFileIds = z.array(z.uuid()).max(2, 'Attach up to 2 files').default([]);
export const PARTY_TYPES = ['client', 'vendor', 'subcontractor', 'labour_contractor', 'staff', 'worker', 'other'] as const;
export type PartyType = (typeof PARTY_TYPES)[number];
export const PARTY_TYPE_LABELS: Record<PartyType, string> = {
  client: 'Client',
  vendor: 'Material supplier',
  subcontractor: 'Contractor',
  labour_contractor: 'Labour contractor',
  staff: 'Staff',
  worker: 'Worker',
  other: 'Other',
};
/** What a party is, for display: a staff party with a company role (Supervisor, HR, ...) shows the role. */
export const partyTypeLabel = (p: { type: PartyType; role?: { name: string } | null }) => p.role?.name ?? PARTY_TYPE_LABELS[p.type];
/** Parties paid petty cash or salary: a payment in or out with them says which. */
export const STAFF_PARTY_TYPES: readonly PartyType[] = ['staff', 'worker'];
export const STAFF_PAYMENT_TYPES = ['petty_cash', 'salary'] as const;
export type StaffPaymentType = (typeof STAFF_PAYMENT_TYPES)[number];
export const STAFF_PAYMENT_TYPE_LABELS: Record<StaffPaymentType, string> = { petty_cash: 'Petty cash', salary: 'Salary' };

export const partySchema = z.object({
  type: z.enum(PARTY_TYPES, 'Pick a party type'),
  name: trimmed(150).min(2, 'Enter a name'),
  /** Party ID. Empty: the next number in the company (or, when editing, the one it has). */
  code: optionalText(20),
  departmentId: optionalId,
  joiningDate: optionalDate,
  aadhaar: z
    .union([z.string(), z.null()])
    .optional()
    .transform((v, ctx) => {
      const digits = (v ?? '').replace(/[\s-]/g, '');
      if (digits && !/^\d{12}$/.test(digits)) {
        ctx.addIssue({ code: 'custom', message: 'Aadhaar has 12 digits' });
        return z.NEVER;
      }
      return digits || null;
    }),
  pan: z
    .union([z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, 'PAN looks like ABCDE1234F'), z.literal(''), z.null()])
    .optional()
    .transform((v) => v || null),
  /** Scans of the Aadhaar and PAN cards (uploaded first, like other attachments). */
  aadhaarFileIds: identityFileIds,
  panFileIds: identityFileIds,
  phone: optionalText(30),
  email: z.union([z.email('Enter a valid email'), z.literal(''), z.null()]).optional().transform((v) => v || null),
  gstin: z
    .union([z.string().trim().toUpperCase().regex(/^[0-9A-Z]{15}$/, 'GSTIN has 15 letters and digits'), z.literal(''), z.null()])
    .optional()
    .transform((v) => v || null),
  address: optionalText(500),
  /** Staff only: their role in the company (one of the roles in Settings). */
  roleId: optionalId,
  /** Staff and workers: the team member (login) they are. When empty, matched by mobile number. */
  memberId: optionalId,
  /**
   * Balance brought forward, same sign as the computed balance: positive = they owe the company
   * (for suppliers, staff and workers: advance paid), negative = the company owes them.
   */
  openingBalance: z
    .union([z.number(), z.string(), z.null()])
    .optional()
    .transform((v, ctx) => {
      const n = v === null || v === undefined || (typeof v === 'string' && v.trim() === '') ? 0 : Number(String(v).replace(/,/g, ''));
      if (Number.isNaN(n) || Math.abs(n) > 1e12) {
        ctx.addIssue({ code: 'custom', message: 'Enter an amount' });
        return z.NEVER;
      }
      return round2(n);
    }),
});
export type PartyInput = z.input<typeof partySchema>;

/** Where a party stands, from its balance (positive = they owe the company). */
export const PARTY_STATUSES = ['advance_paid', 'to_pay', 'to_receive', 'advance_received', 'settled'] as const;
export type PartyStatus = (typeof PARTY_STATUSES)[number];
export const PARTY_STATUS_LABELS: Record<PartyStatus, string> = {
  advance_paid: 'Advance paid',
  to_pay: 'To pay',
  to_receive: 'To receive',
  advance_received: 'Advance received',
  settled: 'Settled',
};

/**
 * Clients normally owe the company (to receive) and money they pay first is an advance received.
 * Everyone else is normally owed (to pay) and money paid to them first is an advance paid.
 */
export function partyStatus(balance: number, type: PartyType): PartyStatus {
  if (Math.abs(balance) < 0.005) return 'settled';
  if (type === 'client') return balance > 0 ? 'to_receive' : 'advance_received';
  return balance > 0 ? 'advance_paid' : 'to_pay';
}

/** The last 10 digits of a mobile number (drops +91, spaces and dashes), or null when there aren't 10. */
export function normalizePhone(phone: string | null | undefined): string | null {
  const digits = (phone ?? '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : null;
}

export const partyActiveSchema = z.object({ active: z.boolean() });
export const projectPartySchema = z.object({ partyId: z.uuid('Pick a party') });

// ---------- Transactions ----------
/** Entries people add by hand. */
export const TRANSACTION_TYPES = ['payment_in', 'payment_out', 'purchase', 'expense', 'sales_invoice', 'debit_note', 'credit_note', 'party_payment'] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number];
/** Entries Offsite posts itself: salaries from a paid payroll run, and salary advances. */
export const SYSTEM_TRANSACTION_TYPES = ['salary', 'salary_advance'] as const;
export type SystemTransactionType = (typeof SYSTEM_TRANSACTION_TYPES)[number];
/** Entries the Material section posts: returns to a vendor, and transfers out to another project (for information). */
export const MATERIAL_TRANSACTION_TYPES = ['material_return', 'material_transfer'] as const;
export type MaterialTransactionType = (typeof MATERIAL_TRANSACTION_TYPES)[number];
/** What is left on a bill and will never be paid: on a purchase bill (payable) or a sales invoice (receivable). */
export const WRITE_OFF_TYPES = ['write_off_payable', 'write_off_receivable'] as const;
export type WriteOffType = (typeof WRITE_OFF_TYPES)[number];
export const WRITE_OFF_KINDS = ['rounding', 'discount', 'bad_debt'] as const;
export type WriteOffKind = (typeof WRITE_OFF_KINDS)[number];
export const WRITE_OFF_KIND_LABELS: Record<WriteOffKind, string> = { rounding: 'Rounding', discount: 'Discount', bad_debt: 'Bad debt' };
/** Rounding is for paise and a few rupees; anything larger is a discount or a bad debt. */
export const MAX_ROUNDING = 10;
/** Notes to a party that correct a bill: a debit note lowers a purchase bill, a credit note a sales invoice. */
export const NOTE_TYPES: readonly TransactionKind[] = ['debit_note', 'credit_note'];
export type TransactionKind = TransactionType | SystemTransactionType | MaterialTransactionType | WriteOffType;
export const ALL_TRANSACTION_TYPES = [...TRANSACTION_TYPES, ...SYSTEM_TRANSACTION_TYPES, ...MATERIAL_TRANSACTION_TYPES, ...WRITE_OFF_TYPES] as const satisfies readonly TransactionKind[];
export const TRANSACTION_TYPE_LABELS: Record<TransactionKind, string> = {
  payment_in: 'Payment in',
  payment_out: 'Payment out',
  purchase: 'Purchase bill',
  expense: 'Expense',
  sales_invoice: 'Sales invoice',
  salary: 'Salary',
  salary_advance: 'Salary advance',
  material_return: 'Material return',
  material_transfer: 'Material transfer out',
  debit_note: 'Debit note',
  credit_note: 'Credit note',
  party_payment: 'Party to party',
  write_off_payable: 'Write-off (payable)',
  write_off_receivable: 'Write-off (receivable)',
};
/**
 * What an entry is called on screen. A purchase bill is named after what it is for, a sales invoice for stock is a
 * material sale; everything else goes by its type.
 */
export function transactionLabel(t: { type: TransactionKind; isMaterial?: boolean; workOrderId?: string | null; equipment?: unknown }): string {
  if (t.type === 'purchase') return t.isMaterial ? 'Material purchase' : t.workOrderId ? 'Subcontract bill' : t.equipment ? 'Equipment expense' : 'Other expense';
  if (t.type === 'sales_invoice' && t.isMaterial) return 'Material sale';
  if (t.type === 'expense') return 'Site expense';
  return TRANSACTION_TYPE_LABELS[t.type];
}
/** Money that left a bank/cash account. */
export const MONEY_OUT_TYPES: readonly TransactionKind[] = ['payment_out', 'expense', 'salary', 'salary_advance'];
/** Money that came into a bank/cash account. */
export const MONEY_IN_TYPES: readonly TransactionKind[] = ['payment_in'];
/** Payments and notes carry a number of their own (PAY-1, DN-1, CN-1, ...). */
export const NUMBER_PREFIXES: Partial<Record<TransactionKind, string>> = {
  payment_in: 'PAY-', payment_out: 'PAY-', debit_note: 'DN-', credit_note: 'CN-', party_payment: 'PP-', expense: 'RE-', write_off_payable: 'JV-', write_off_receivable: 'JV-',
};
/** Always numbered. An expense gets a receipt number only when a Supervisor enters it. */
export const NUMBERED_TYPES: readonly TransactionType[] = ['payment_in', 'payment_out', 'debit_note', 'credit_note', 'party_payment'];
export const PAYMENT_NUMBER_PREFIX = 'PAY-';
/** Bills carry line items; the others are a single amount. */
export const ITEMISED_TYPES: readonly TransactionType[] = ['purchase', 'sales_invoice', 'debit_note', 'credit_note'];
/** Types that must name a party. */
export const PARTY_REQUIRED_TYPES: readonly TransactionType[] = ['payment_in', 'payment_out', 'purchase', 'sales_invoice', 'debit_note', 'credit_note', 'party_payment'];
/** Types that can be with "Others": people not kept as parties, e.g. one-day workers. Bills always name a party. */
export const OTHER_PARTY_TYPES: readonly TransactionType[] = ['payment_in', 'payment_out', 'expense'];
export const OTHER_PARTY_LABEL = 'Others';
/**
 * How an entry counts as cost. A payment out to Others is an expense: no bill can ever follow it, so it would
 * otherwise never be counted. Payments to a party are left as they are: their bills are the cost.
 */
export const costKind = <T extends string>(t: { type: T; otherParty: boolean }): T | 'expense' => (t.type === 'payment_out' && t.otherParty ? 'expense' : t.type);
/** The party's name, "Others", or null when the entry has no party. */
export const partyDisplayName = (t: { party?: { name: string } | null; otherParty?: boolean }) => t.party?.name ?? (t.otherParty ? OTHER_PARTY_LABEL : null);
/** Types that can be paid out of the petty cash a staff or worker party holds. */
export const PETTY_CASH_SPEND_TYPES: readonly TransactionType[] = ['expense', 'payment_out'];
/** Types where GST applies. */
export const GST_TYPES: readonly TransactionType[] = ['purchase', 'expense', 'sales_invoice', 'debit_note', 'credit_note'];
/** What adds to a project's cost (+1) or takes from it (-1). Payments settle bills already counted; see costKind for Others. */
export const COST_SIGNS: Partial<Record<TransactionKind, 1 | -1>> = { purchase: 1, expense: 1, salary: 1, material_return: -1, debit_note: -1, write_off_payable: -1 };
/** What adds to income (+1) or takes from it (-1). */
export const INCOME_SIGNS: Partial<Record<TransactionKind, 1 | -1>> = { sales_invoice: 1, credit_note: -1, write_off_receivable: -1 };
export const COST_TYPES = Object.keys(COST_SIGNS) as TransactionKind[];
export const INCOME_TYPES = Object.keys(INCOME_SIGNS) as TransactionKind[];

/** 12% and 28% are older rates, kept for bills already entered. */
export const GST_RATES = [0, 5, 12, 18, 28, 40] as const;

/** GST is IGST between states and CGST + SGST (half each) within one. */
export function taxSplit(tax: number, interState: boolean) {
  const half = round2(tax / 2);
  return interState ? { cgst: 0, sgst: 0, igst: round2(tax) } : { cgst: half, sgst: half, igst: 0 };
}

/** Whether two GST numbers are from different states (their first two digits). Unknown when either is missing: no. */
export function isInterState(a: string | null | undefined, b: string | null | undefined) {
  const [x, y] = [a, b].map((g) => /^\d{2}/.exec(g?.trim() ?? '')?.[0]);
  return !!x && !!y && x !== y;
}
export const PAYMENT_MODES = ['cash', 'bank_transfer', 'upi', 'cheque', 'card'] as const;
export const PAYMENT_MODE_LABELS: Record<(typeof PAYMENT_MODES)[number], string> = {
  cash: 'Cash',
  bank_transfer: 'Bank transfer',
  upi: 'UPI',
  cheque: 'Cheque',
  card: 'Card',
};

/** Ways to pay that always go through one of the company's bank accounts. */
export const BANK_MODES: readonly string[] = ['bank_transfer', 'cheque'];
/** Entries that move the company's own money through an account. */
export const ACCOUNT_MOVING_TYPES: readonly TransactionKind[] = ['payment_in', 'payment_out', 'expense'];
/** Whether an entry must name the bank account. Money from petty cash moves no account. */
export const needsBankAccount = (t: { type: TransactionKind; paymentMode?: string | null; chargedToPartyId?: string | null }) =>
  ACCOUNT_MOVING_TYPES.includes(t.type) && !t.chargedToPartyId && BANK_MODES.includes(t.paymentMode ?? '');

export const transactionItemSchema = z.object({
  description: trimmed(200).min(1, 'Describe the item'),
  quantity: amount(0.001, 1e9, 'a quantity'),
  unit: optionalText(20),
  rate: amount(0, 1e11, 'a rate'),
});

/** Empty counts as 0; may be negative (round-off). */
const money = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((v, ctx) => {
    const n = v === null || v === undefined || (typeof v === 'string' && v.trim() === '') ? 0 : Number(String(v).replace(/,/g, ''));
    if (Number.isNaN(n) || Math.abs(n) > 1e12) {
      ctx.addIssue({ code: 'custom', message: 'Enter an amount' });
      return z.NEVER;
    }
    return round2(n);
  });

const transactionFields = {
  type: z.enum(TRANSACTION_TYPES),
  /** Payment number (payments in and out). Empty: the next one (or, when editing, the one it has). */
  number: optionalText(30),
  date: requiredDate,
  partyId: optionalId,
  /** "Others" instead of a party: no name, and no balance is kept. */
  otherParty: z.boolean().default(false),
  paymentMode: z.union([z.enum(PAYMENT_MODES), z.literal(''), z.null()]).optional().transform((v) => v || null),
  reference: optionalText(60),
  notes: optionalText(1000),
  /** Entered amount for payments and expenses (before GST). Ignored for itemised types. */
  amount: z.union([z.number(), z.string(), z.null()]).optional(),
  gstRate: z.coerce
    .number()
    .refine((r) => (GST_RATES as readonly number[]).includes(r), 'Pick a GST rate')
    .default(0),
  /** true: IGST; false: CGST + SGST; not given: decided from the two GST numbers. */
  interState: z.boolean().nullish().transform((v) => v ?? null),
  items: z.array(transactionItemSchema).max(200).default([]),
  /** Bank or cash account the money moved through (payments and expenses). */
  accountId: optionalId,
  /** Expenses and purchase bills for a machine in the equipment register. */
  equipmentId: optionalId,
  /** Payment in/out with a staff or worker party: petty cash or salary (petty cash when not given). */
  staffPaymentType: z.union([z.enum(STAFF_PAYMENT_TYPES), z.literal(''), z.null()]).optional().transform((v) => v || null),
  /**
   * Who paid, when it wasn't the company: the staff or worker party whose petty cash an expense or payment out came
   * from, or the party that paid the other one directly (party to party).
   */
  chargedToPartyId: optionalId,
  /** The date on a cheque. */
  chequeDate: optionalDate,
  /** Bills and invoices: when they are to be paid. */
  dueDate: optionalDate,
  /** Equipment: the days it is charged for. */
  periodFrom: optionalDate,
  periodTo: optionalDate,
  /** Expenses and purchase bills: the task they are for. */
  taskId: optionalId,
  /** Purchase bills. See computeTransactionTotals. */
  charges: money.refine((n) => n >= 0, 'Enter an amount'),
  discount: money.refine((n) => n >= 0, 'Enter an amount'),
  deduction: money.refine((n) => n >= 0, 'Enter an amount'),
  roundOff: money.refine((n) => Math.abs(n) <= 10, 'Round-off is at most ₹10'),
  /** New purchase bills: paid at once from `accountId`. Saved as a payment of its own that settles the bill. */
  paidAmount: money.refine((n) => n >= 0, 'Enter an amount'),
  /** The bills of the party it settles, and how much of each: a payment out settles purchase bills, a payment in sales invoices. */
  settlements: z.array(z.object({ billId: z.uuid(), amount: amount(0.01, 1e12, 'an amount') })).max(100).default([]),
  attachmentIds,
};

function checkTransaction(
  t: {
    type: TransactionType;
    partyId: string | null;
    otherParty: boolean;
    chargedToPartyId?: string | null;
    items: unknown[];
    amount?: number | string | null;
    gstRate: number;
    settlements?: { billId: string; amount: number | string }[];
    date: Date;
    dueDate: Date | null;
    periodFrom: Date | null;
    periodTo: Date | null;
    charges: number;
    discount: number;
    deduction: number;
    roundOff: number;
    paidAmount: number;
    accountId: string | null;
  },
  ctx: z.RefinementCtx,
) {
  if (t.otherParty && !OTHER_PARTY_TYPES.includes(t.type)) {
    ctx.addIssue({ code: 'custom', path: ['partyId'], message: 'A bill needs a named party, not Others' });
  } else if (t.otherParty && t.partyId) {
    ctx.addIssue({ code: 'custom', path: ['partyId'], message: 'Pick a party or Others, not both' });
  } else if (PARTY_REQUIRED_TYPES.includes(t.type) && !t.partyId && !t.otherParty) {
    ctx.addIssue({ code: 'custom', path: ['partyId'], message: 'Pick a party' });
  }
  const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (t.type === 'party_payment') {
    if (!t.chargedToPartyId) issue('chargedToPartyId', 'Pick the party that paid');
    else if (t.chargedToPartyId === t.partyId) issue('chargedToPartyId', 'Pick two different parties');
  } else if (t.chargedToPartyId) {
    if (!PETTY_CASH_SPEND_TYPES.includes(t.type)) {
      ctx.addIssue({ code: 'custom', path: ['chargedToPartyId'], message: 'Only an expense or a payment out can be paid from petty cash' });
    } else if (t.chargedToPartyId === t.partyId) {
      ctx.addIssue({ code: 'custom', path: ['chargedToPartyId'], message: 'Pick someone other than the party being paid' });
    }
  }
  if (ITEMISED_TYPES.includes(t.type)) {
    if (!t.items.length) ctx.addIssue({ code: 'custom', path: ['items'], message: 'Add at least one item' });
  } else {
    const n = t.amount === null || t.amount === undefined || t.amount === '' ? Number.NaN : Number(t.amount);
    if (!(n > 0) || n > 1e12) ctx.addIssue({ code: 'custom', path: ['amount'], message: 'Enter an amount more than 0' });
  }
  if (!GST_TYPES.includes(t.type) && t.gstRate !== 0) {
    ctx.addIssue({ code: 'custom', path: ['gstRate'], message: 'Payments carry no GST' });
  }
  if (t.dueDate && (t.type === 'purchase' || t.type === 'sales_invoice') && t.dueDate < t.date) issue('dueDate', 'Pick a due date on or after the bill’s');
  if (t.periodFrom && t.periodTo && t.periodTo < t.periodFrom) issue('periodTo', '“To” must be on or after “From”');
  if (t.type === 'purchase') {
    if ((t.discount || t.deduction) && computeTransactionTotals({ ...t, items: t.items as { quantity: number; rate: number }[] }).total <= 0) issue(t.discount ? 'discount' : 'deduction', 'That leaves nothing to pay');
    if (t.paidAmount > 0 && !t.accountId) issue('accountId', 'Pick the account you paid from');
  } else if (t.charges || t.discount || t.deduction || t.roundOff || t.paidAmount) {
    issue('type', 'Only a purchase bill has charges, discounts, deductions and an amount paid with it');
  }
  const settlements = t.settlements ?? [];
  if (settlements.length) {
    if (!SETTLES[t.type]) ctx.addIssue({ code: 'custom', path: ['settlements'], message: 'Only a payment or a note settles bills' });
    else if (NOTE_TYPES.includes(t.type) && settlements.length > 1) ctx.addIssue({ code: 'custom', path: ['settlements'], message: 'A note corrects one bill' });
    else {
      const settled = round2(settlements.reduce((s, x) => s + (Number(x.amount) || 0), 0));
      // A note's total is known once its GST is worked out; the API checks it.
      // Party to party settles bills on both sides, so the API checks each side.
      if (!NOTE_TYPES.includes(t.type) && t.type !== 'party_payment' && settled > round2(Number(t.amount) || 0)) ctx.addIssue({ code: 'custom', path: ['settlements'], message: 'Bills settled can’t add up to more than the payment' });
      if (new Set(settlements.map((x) => x.billId)).size !== settlements.length) ctx.addIssue({ code: 'custom', path: ['settlements'], message: 'Each bill can be picked once' });
    }
  }
}

export type BillType = 'purchase' | 'sales_invoice';
/**
 * The kinds of bill a payment, note or write-off settles. One party paying another settles what the company owes the one
 * who received, and what the one who paid owes the company.
 */
export const SETTLES: Partial<Record<TransactionKind, readonly BillType[]>> = {
  payment_out: ['purchase'],
  payment_in: ['sales_invoice'],
  debit_note: ['purchase'],
  credit_note: ['sales_invoice'],
  party_payment: ['purchase', 'sales_invoice'],
  write_off_payable: ['purchase'],
  write_off_receivable: ['sales_invoice'],
};

/** Sets which of a party's payments and notes settle a bill, and how much of each. Write-offs stay as they are. */
export const billSettlementsSchema = z.object({
  settlements: z
    .array(z.object({ paymentId: z.uuid(), amount: amount(0.01, 1e12, 'an amount') }))
    .max(200)
    .refine((xs) => new Set(xs.map((x) => x.paymentId)).size === xs.length, 'Each payment can be picked once'),
});
export type BillSettlementsInput = z.input<typeof billSettlementsSchema>;

/** Writes off what is left on a bill, or part of it. */
export const writeOffSchema = z.object({
  billId: z.uuid('Pick a bill'),
  kind: z.enum(WRITE_OFF_KINDS),
  date: requiredDate,
  amount: amount(0.01, 1e12, 'an amount'),
  notes: optionalText(1000),
});

export const BILL_PAYMENT_STATUSES = ['unpaid', 'partly_paid', 'paid'] as const;
export type BillPaymentStatus = (typeof BILL_PAYMENT_STATUSES)[number];
export const BILL_PAYMENT_STATUS_LABELS: Record<BillPaymentStatus, string> = { unpaid: 'Unpaid', partly_paid: 'Partly paid', paid: 'Paid' };

/** Paid once nothing is due; partly paid once something is settled. */
export function billPaymentStatus(total: number, settled: number): BillPaymentStatus {
  const due = round2(total - settled);
  if (due <= 0) return 'paid';
  return settled > 0 ? 'partly_paid' : 'unpaid';
}

/** A transaction on a project (the project comes from the URL). */
export const transactionSchema = z.object(transactionFields).superRefine(checkTransaction);

/** A transaction entered from company Finance: on a project, or company-level (office) when projectId is empty. */
export const companyTransactionSchema = z.object({ ...transactionFields, projectId: optionalId }).superRefine(checkTransaction);
export type CompanyTransactionInput = z.input<typeof companyTransactionSchema>;

export interface TransactionTotals {
  items: { amount: number }[];
  subtotal: number;
  cgst: number;
  sgst: number;
  igst: number;
  charges: number;
  discount: number;
  deduction: number;
  roundOff: number;
  total: number;
}

/**
 * Subtotal, GST (CGST and SGST in halves, or IGST between states) and total, rounded to paise. A purchase bill then adds
 * charges and round-off and takes off its discount and deduction, as a material bill does (computeMaterialBill).
 */
export function computeTransactionTotals(t: {
  type: TransactionType;
  amount?: number | string | null;
  gstRate?: number | string | null;
  items?: { quantity: number | string; rate: number | string }[];
  interState?: boolean | null;
  charges?: number | string | null;
  discount?: number | string | null;
  deduction?: number | string | null;
  roundOff?: number | string | null;
}): TransactionTotals {
  const itemised = ITEMISED_TYPES.includes(t.type);
  const items = itemised ? (t.items ?? []).map((i) => ({ amount: round2((Number(i.quantity) || 0) * (Number(i.rate) || 0)) })) : [];
  const subtotal = itemised ? round2(items.reduce((s, i) => s + i.amount, 0)) : round2(Number(t.amount) || 0);
  const rate = GST_TYPES.includes(t.type) ? Number(t.gstRate) || 0 : 0;
  const { cgst, sgst, igst } = taxSplit((subtotal * rate) / 100, !!t.interState);
  const extra = (v: number | string | null | undefined) => (t.type === 'purchase' ? round2(Number(String(v ?? '').replace(/,/g, '')) || 0) : 0);
  const [charges, discount, deduction, roundOff] = [t.charges, t.discount, t.deduction, t.roundOff].map(extra);
  return { items, subtotal, cgst, sgst, igst, charges, discount, deduction, roundOff, total: round2(subtotal + cgst + sgst + igst + charges - discount - deduction + roundOff) };
}

/**
 * How a transaction moves a party's balance on a project. Positive means the party owes the company
 * (to receive), negative means the company owes the party (to pay).
 * Sales invoices, payments out, material returns, debit notes and write-offs of a payable raise it; payments in, purchase
 * bills, credit notes and write-offs of a receivable lower it. Expenses are paid on the spot. Party to party raises the
 * balance of the one who received; what it does to the one who paid is `chargedToPartyId` (effectOnParty in the API).
 */
export function partyBalanceEffect(type: TransactionKind, total: number): number {
  switch (type) {
    case 'sales_invoice':
    case 'payment_out':
    case 'material_return':
    case 'debit_note':
    case 'party_payment':
    case 'write_off_payable':
      return total;
    case 'payment_in':
    case 'purchase':
    case 'credit_note':
    case 'write_off_receivable':
      return -total;
    default:
      return 0;
  }
}

export const APPROVAL_FILTERS = ['approved', 'pending', 'rejected'] as const;
/** The one set of filters for transactions: the list, its totals and its export all follow them. */
export const transactionListQuerySchema = z.object({
  type: z.enum(ALL_TRANSACTION_TYPES).optional(),
  partyId: z.uuid().optional(),
  /** Category: the kind of party. */
  partyType: z.enum(PARTY_TYPES).optional(),
  /** The user who entered it. */
  createdById: z.uuid().optional(),
  paymentMode: z.enum(PAYMENT_MODES).optional(),
  accountId: z.uuid().optional(),
  status: z.enum(APPROVAL_FILTERS).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});

// ---------- Tasks ----------
export const taskProgressSchema = z.object({
  date: requiredDate,
  quantity: amount(0.001, 1e9, 'the quantity done'),
  note: optionalText(1000),
  attachmentIds,
});
export type TaskProgressInput = z.input<typeof taskProgressSchema>;

/** Whole days from a to b (date-only values). */
export function daysBetween(a: Date, b: Date) {
  return Math.round((Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate()) - Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate())) / 86_400_000);
}

// ---------- Labour attendance ----------
export const TRADES = ['Mason', 'Helper', 'Carpenter', 'Bar bender', 'Electrician', 'Plumber', 'Painter', 'Welder', 'Tile fitter', 'Other'] as const;

export const workerSchema = z.object({
  name: trimmed(100).min(2, 'Enter the worker’s name'),
  phone: optionalText(30),
  trade: optionalText(40),
  partyId: optionalId,
  dailyWage: amount(0, 1e6, 'the daily wage'),
  overtimeRate: z
    .union([z.number(), z.string(), z.null()])
    .optional()
    .transform((v, ctx) => {
      if (v === null || v === undefined || v === '') return 0;
      const n = Number(v);
      if (Number.isNaN(n) || n < 0 || n > 1e5) {
        ctx.addIssue({ code: 'custom', message: 'Enter an hourly rate' });
        return z.NEVER;
      }
      return n;
    }),
  /** When creating from a project, also add the worker to it. */
  projectId: optionalId,
});
export type WorkerInput = z.input<typeof workerSchema>;

export const projectWorkersSchema = z.object({ workerIds: z.array(z.uuid()).min(1, 'Pick at least one worker').max(500) });

export const ATTENDANCE_STATUSES = ['present', 'half_day', 'absent'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];
export const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = { present: 'Present', half_day: 'Half day', absent: 'Absent' };

export const attendanceMarkSchema = z.object({
  date: requiredDate,
  entries: z
    .array(
      z.object({
        workerId: z.uuid(),
        /** null clears the day's entry for this worker. */
        status: z.enum(ATTENDANCE_STATUSES).nullable(),
        overtimeHours: z.coerce.number().min(0, 'Overtime can’t be negative').max(16, 'At most 16 hours').default(0),
        /** The task worked on; left as it was when not sent. */
        taskId: z.uuid().nullable().optional(),
      }),
    )
    .min(1)
    .max(500),
});

/** Day's pay: full wage present, half on a half day, none absent, plus overtime hours × rate. */
export function wageFor(status: AttendanceStatus, dailyWage: number, overtimeHours: number, overtimeRate: number) {
  const base = status === 'present' ? dailyWage : status === 'half_day' ? dailyWage / 2 : 0;
  return round2(base + (status === 'absent' ? 0 : overtimeHours * overtimeRate));
}

export const attendanceRangeSchema = z
  .object({ from: z.iso.date(), to: z.iso.date() })
  .refine((r) => r.to >= r.from, { message: '“To” must be on or after “From”', path: ['to'] })
  .refine((r) => daysBetween(new Date(r.from), new Date(r.to)) <= 92, { message: 'Pick up to 3 months', path: ['to'] });

// ---------- Drawings ----------
export const DRAWING_CATEGORIES = ['architectural', 'structural', 'mep', 'interior', 'landscape', 'other'] as const;
export const DRAWING_CATEGORY_LABELS: Record<(typeof DRAWING_CATEGORIES)[number], string> = {
  architectural: 'Architectural',
  structural: 'Structural',
  mep: 'MEP',
  interior: 'Interior',
  landscape: 'Landscape',
  other: 'Other',
};

/** Sent as multipart fields with the file; names are strings. */
export const drawingSchema = z.object({
  name: trimmed(150).min(2, 'Enter a drawing name'),
  category: z.enum(DRAWING_CATEGORIES).default('architectural'),
  notes: optionalText(1000),
});
export const drawingVersionSchema = z.object({ notes: optionalText(1000) });
export const drawingReviewSchema = z.object({
  status: z.enum(['approved', 'rejected']),
  note: optionalText(1000),
});
export const drawingCommentSchema = z.object({
  body: trimmed(2000).min(1, 'Write a comment'),
  x: z.number().min(0).max(1).nullable().optional().transform((v) => v ?? null),
  y: z.number().min(0).max(1).nullable().optional().transform((v) => v ?? null),
});
