import { partyBalanceEffect, round2, type TransactionKind } from '@offsite/shared';
import type { Prisma } from '../generated/prisma/client.js';

/** Transactions that count in balances and totals: not deleted and approved. */
export const POSTED = { deletedAt: null, approvalStatus: 'approved' } satisfies Prisma.TransactionWhereInput;

/**
 * Entries that move the company's own money. Petty cash leaves the company when it's given to staff, so what they
 * later spend from it is a cost but not money out again.
 */
export const COMPANY_MONEY = { chargedToPartyId: null } satisfies Prisma.TransactionWhereInput;
export const isCompanyMoney = (t: { chargedToPartyId: string | null }) => t.chargedToPartyId === null;

/** Entries that can change a party's balance: theirs, and what they spent from their petty cash. */
export const touchesParty = (partyId: string) => ({ OR: [{ partyId }, { chargedToPartyId: partyId }] }) satisfies Prisma.TransactionWhereInput;

/** What an entry does to this party's balance (positive = they owe the company more). */
export function effectOnParty(partyId: string, t: { type: string; partyId: string | null; chargedToPartyId: string | null }, total: number) {
  const direct = t.partyId === partyId ? partyBalanceEffect(t.type as TransactionKind, total) : 0;
  return round2(direct - (t.chargedToPartyId === partyId ? total : 0));
}

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
/** ₹1,84,582.50 for titles and notifications. */
export const formatInr = (n: number) => inr.format(n);
