import type { Prisma } from '../generated/prisma/client.js';

/** Transactions that count in balances and totals: not deleted and approved. */
export const POSTED = { deletedAt: null, approvalStatus: 'approved' } satisfies Prisma.TransactionWhereInput;

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
/** ₹1,84,582.50 for titles and notifications. */
export const formatInr = (n: number) => inr.format(n);
