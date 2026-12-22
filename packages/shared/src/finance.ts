/**
 * Milestone 3: company Finance. Bank and cash accounts, transfers between them, payment requests,
 * and the company-wide transaction list. Schemas validate on the API and in the web forms.
 */
import { z } from 'zod';
import { bankAccountField, parseMoney } from './validation.js';
import { optionalDate, optionalText, trimmed } from './schemas.js';
import { amount, PAYMENT_MODES, SYSTEM_TRANSACTION_TYPES, TRANSACTION_TYPES } from './site.js';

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
  accountNumber: bankAccountField,
  ifsc: z
    .union([z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'IFSC looks like HDFC0001234'), z.literal(''), z.null()])
    .optional()
    .transform((v) => v || null),
  /** Balance on the day you start using Offsite. May be negative (overdraft). */
  openingBalance: z
    .union([z.number(), z.string(), z.null()])
    .optional()
    .transform((v, ctx) => {
      if (v === null || v === undefined || v === '') return 0;
      const n = parseMoney(v);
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
    amount: amount(0.01, 1e12, 'an amount', parseMoney),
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
export const financeTransactionQuerySchema = z.object({
  type: z.enum([...TRANSACTION_TYPES, ...SYSTEM_TRANSACTION_TYPES]).optional(),
  partyId: z.uuid().optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  /** A project id, or "company" for office entries only. */
  projectId: z.union([z.uuid(), z.literal('company')]).optional(),
  status: z.enum(['approved', 'pending', 'rejected']).optional(),
  accountId: z.uuid().optional(),
});
export type FinanceTransactionQuery = z.input<typeof financeTransactionQuerySchema>;

// ---------- Payment requests ----------
export const PAYMENT_REQUEST_STATUSES = ['pending', 'approved', 'rejected', 'paid'] as const;
export type PaymentRequestStatus = (typeof PAYMENT_REQUEST_STATUSES)[number];
export const PAYMENT_REQUEST_STATUS_LABELS: Record<PaymentRequestStatus, string> = {
  pending: 'Awaiting approval',
  approved: 'Approved, to pay',
  rejected: 'Rejected',
  paid: 'Paid',
};

export const paymentRequestSchema = z
  .object({
    amount: amount(1, 1e12, 'an amount', parseMoney),
    purpose: trimmed(300).min(3, 'Say what the money is for'),
    projectId: optionalId,
    partyId: optionalId,
    /** "Others" instead of a party, e.g. one-day workers. */
    otherParty: z.boolean().default(false),
    costCodeId: optionalId,
    /** The material purchase bill this payment is for (same party). */
    billId: optionalId,
    neededBy: optionalDate,
    attachmentIds: z.array(z.uuid()).max(10, 'Attach up to 10 files').default([]),
  })
  .refine((r) => !(r.otherParty && r.partyId), { message: 'Pick a party or Others, not both', path: ['partyId'] });
export type PaymentRequestInput = z.input<typeof paymentRequestSchema>;

export const paymentRequestQuerySchema = z.object({
  status: z.enum(PAYMENT_REQUEST_STATUSES).optional(),
  projectId: z.union([z.uuid(), z.literal('company')]).optional(),
});

/** Paying an approved request records the payment from an account. */
export const markPaidSchema = z.object({
  date: requiredDate,
  accountId: z.uuid('Pick the account you paid from'),
  paymentMode: z.union([z.enum(PAYMENT_MODES), z.literal(''), z.null()]).optional().transform((v) => v || null),
  reference: optionalText(60),
});
export type MarkPaidInput = z.input<typeof markPaidSchema>;
