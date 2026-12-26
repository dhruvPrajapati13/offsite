/**
 * Milestone 3: company Finance. Bank and cash accounts, transfers between them, payment requests,
 * and the company-wide transaction list. Schemas validate on the API and in the web forms.
 */
import { z } from 'zod';
import { optionalDate, optionalText, trimmed } from './schemas.js';
import { maybe } from './fields.js';
import { amount, BANK_MODES, PAYMENT_MODES, transactionListQuerySchema, type PartyType } from './site.js';

const requiredDate = z
  .union([z.iso.date('Pick a date'), z.iso.datetime('Pick a date')], 'Pick a date')
  .transform((v) => new Date(v.length === 10 ? v : v.slice(0, 10)));
const optionalId = z
  .union([z.uuid(), z.literal(''), z.null()])
  .optional()
  .transform((v) => v || null);

// ---------- Accounts ----------
export const ACCOUNT_TYPES = ['bank', 'cash'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];
export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = { bank: 'Bank account', cash: 'Cash' };

export const accountSchema = z.object({
  name: trimmed(80).min(2, 'Name the account'),
  type: z.enum(ACCOUNT_TYPES, 'Pick bank or cash'),
  bankName: optionalText(80),
  accountNumber: optionalText(30),
  ifsc: z
    .union([z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'IFSC looks like HDFC0001234'), z.literal(''), z.null()])
    .optional()
    .transform((v) => v || null),
  /** Whose name it is in. */
  holderName: optionalText(120),
  /** The branch's address. */
  bankAddress: optionalText(300),
  iban: z
    .union([z.string().transform((v) => v.replace(/\s/g, '').toUpperCase()).pipe(z.string().regex(/^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/, 'IBAN looks like GB29NWBK60161331926819')), z.literal(''), z.null()])
    .optional()
    .transform((v) => v || null),
  upiId: z
    .union([z.string().trim().regex(/^[\w.-]{2,}@[a-zA-Z]{2,}$/, 'UPI ID looks like name@bank'), z.literal(''), z.null()])
    .optional()
    .transform((v) => v || null),
  /** How far below zero the bank lets it go. Empty: no overdraft agreed. */
  overdraftLimit: maybe(0, 1e13, 'Enter an amount'),
  /** Balance on the day you start using Offsite. May be negative (overdraft). */
  openingBalance: z
    .union([z.number(), z.string(), z.null()])
    .optional()
    .transform((v, ctx) => {
      if (v === null || v === undefined || v === '') return 0;
      const n = Number(String(v).replace(/,/g, ''));
      if (Number.isNaN(n) || Math.abs(n) > 1e13) {
        ctx.addIssue({ code: 'custom', message: 'Enter an amount' });
        return z.NEVER;
      }
      return n;
    }),
});
export type AccountInput = z.input<typeof accountSchema>;

export const transferSchema = z
  .object({
    fromAccountId: z.uuid('Pick the account money leaves'),
    toAccountId: z.uuid('Pick the account money goes to'),
    amount: amount(0.01, 1e12, 'an amount'),
    date: requiredDate,
    reference: optionalText(60),
    notes: optionalText(500),
  })
  .refine((t) => t.fromAccountId !== t.toAccountId, { message: 'Pick two different accounts', path: ['toAccountId'] });
export type TransferInput = z.input<typeof transferSchema>;

export const dateRangeQuerySchema = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});

// ---------- Company transactions ----------
/** The filters of a project's Transactions, plus the project. */
export const financeTransactionQuerySchema = transactionListQuerySchema.extend({
  /** A project id, or "company" for office entries only. */
  projectId: z.union([z.uuid(), z.literal('company')]).optional(),
});

// ---------- Payment requests ----------
export const PAYMENT_REQUEST_STATUSES = ['pending', 'approved', 'rejected', 'paid'] as const;
export type PaymentRequestStatus = (typeof PAYMENT_REQUEST_STATUSES)[number];
export const PAYMENT_REQUEST_STATUS_LABELS: Record<PaymentRequestStatus, string> = {
  pending: 'Awaiting approval',
  approved: 'Approved, to pay',
  rejected: 'Rejected',
  paid: 'Paid',
};

/** Whether the office has agreed to a request, and whether it has been paid: two different questions. */
export const REQUEST_APPROVAL_LABELS = { pending: 'Awaiting approval', approved: 'Approved', rejected: 'Rejected' } as const;
export const REQUEST_SETTLEMENT_LABELS = { unpaid: 'Not paid', paid: 'Paid' } as const;
export const requestApproval = (s: PaymentRequestStatus): keyof typeof REQUEST_APPROVAL_LABELS => (s === 'paid' ? 'approved' : s);
export const requestSettlement = (s: PaymentRequestStatus): keyof typeof REQUEST_SETTLEMENT_LABELS => (s === 'paid' ? 'paid' : 'unpaid');

/** What a request is for: an advance on an order, a bill, or something with no document behind it. */
export const PAYMENT_REQUEST_KINDS = ['bill', 'order_advance', 'work_order_advance', 'boq_advance', 'labour_advance', 'petty_cash', 'other'] as const;
export type PaymentRequestKind = (typeof PAYMENT_REQUEST_KINDS)[number];
export const PAYMENT_REQUEST_KIND_LABELS: Record<PaymentRequestKind, string> = {
  bill: 'Payment against a bill',
  order_advance: 'Advance on a purchase order',
  work_order_advance: 'Advance on a work order',
  boq_advance: 'Advance for BOQ work',
  labour_advance: 'Advance for labour',
  petty_cash: 'Petty cash',
  other: 'Other',
};
/** The document each kind is raised against. */
export const PAYMENT_REQUEST_SOURCES = { bill: 'billId', order_advance: 'orderId', work_order_advance: 'workOrderId', boq_advance: 'boqId' } as const;
/** Kinds only some parties can be paid for. */
export const PAYMENT_REQUEST_PARTY_TYPES: Partial<Record<PaymentRequestKind, readonly PartyType[]>> = { labour_advance: ['labour_contractor', 'worker'], petty_cash: ['staff', 'worker'] };

export const paymentRequestSchema = z
  .object({
    kind: z.enum(PAYMENT_REQUEST_KINDS).default('other'),
    /** Empty: the next number (PR-1, PR-2, ...). */
    number: optionalText(30),
    amount: amount(1, 1e12, 'an amount'),
    purpose: trimmed(300).min(3, 'Say what the money is for'),
    projectId: optionalId,
    partyId: optionalId,
    /** "Others" instead of a party, e.g. one-day workers. */
    otherParty: z.boolean().default(false),
    costCodeId: optionalId,
    /** The bill, purchase order, work order or BOQ it is for; which one depends on the kind. */
    billId: optionalId,
    orderId: optionalId,
    workOrderId: optionalId,
    boqId: optionalId,
    /** When it is due. */
    neededBy: z.union([z.iso.date('Pick the due date'), z.iso.datetime('Pick the due date')], 'Pick the due date').transform((v) => new Date(v.length === 10 ? v : v.slice(0, 10))),
    /** How the site asks for it to be paid; whoever pays can change it. */
    paymentMode: z.union([z.enum(PAYMENT_MODES), z.literal(''), z.null()]).optional().transform((v) => v || null),
    accountId: optionalId,
    notes: optionalText(1000),
    attachmentIds: z.array(z.uuid()).max(10, 'Attach up to 10 files').default([]),
  })
  .superRefine((r, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (r.otherParty && r.partyId) issue('partyId', 'Pick a party or Others, not both');
    else if (r.kind !== 'other' && !r.partyId) issue('partyId', 'Pick a party');
    for (const [kind, field] of Object.entries(PAYMENT_REQUEST_SOURCES) as [PaymentRequestKind, 'billId' | 'orderId' | 'workOrderId' | 'boqId'][]) {
      if (r.kind === kind && !r[field]) issue(field, { billId: 'Pick the bill', orderId: 'Pick the purchase order', workOrderId: 'Pick the work order', boqId: 'Pick the BOQ' }[field]);
      if (r.kind !== kind && r[field]) issue(field, 'This doesn’t go with what the request is for');
    }
    if (BANK_MODES.includes(r.paymentMode ?? '') && !r.accountId) issue('accountId', 'Pick the bank account to pay from');
  });
export type PaymentRequestInput = z.input<typeof paymentRequestSchema>;

export const paymentRequestQuerySchema = z.object({
  status: z.enum(PAYMENT_REQUEST_STATUSES).optional(),
  kind: z.enum(PAYMENT_REQUEST_KINDS).optional(),
  partyId: z.uuid().optional(),
  projectId: z.union([z.uuid(), z.literal('company')]).optional(),
});

/** Paying an approved request records the payment from an account. */
export const markPaidSchema = z.object({
  date: requiredDate,
  accountId: z.uuid('Pick the account you paid from'),
  paymentMode: z.union([z.enum(PAYMENT_MODES), z.literal(''), z.null()]).optional().transform((v) => v || null),
  reference: optionalText(60),
  chequeDate: optionalDate,
});
export type MarkPaidInput = z.input<typeof markPaidSchema>;
