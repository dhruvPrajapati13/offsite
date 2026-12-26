import { MATERIAL_TRANSACTION_TYPES, partyBalanceEffect, round2, transactionLabel, type TransactionKind } from '@offsite/shared';
import type { Prisma } from '../generated/prisma/client.js';

/** Transactions that count in balances and totals: not deleted and approved. */
export const POSTED = { deletedAt: null, approvalStatus: 'approved' } satisfies Prisma.TransactionWhereInput;

/**
 * Entries that move the company's own money. Petty cash leaves the company when it's given to staff, so what they
 * later spend from it is a cost but not money out again. Nor is one party paying another.
 */
export const COMPANY_MONEY = { chargedToPartyId: null } satisfies Prisma.TransactionWhereInput;
export const isCompanyMoney = (t: { chargedToPartyId: string | null }) => t.chargedToPartyId === null;

/** What an entry needs loaded for `entryLabel`: whether any of its lines is a material. */
export const LABEL_ITEMS = { select: { materialId: true }, where: { materialId: { not: null } }, take: 1 } satisfies Prisma.TransactionInclude['items'];

/** An entry's name on screen, from its row: "Material purchase", "Subcontract bill", "Payment in", ... */
export const entryLabel = (t: { type: string; workOrderId: string | null; equipmentId: string | null; items: { materialId: string | null }[] }) =>
  transactionLabel({
    type: t.type as TransactionKind,
    isMaterial: t.items.some((i) => i.materialId) || (MATERIAL_TRANSACTION_TYPES as readonly string[]).includes(t.type),
    workOrderId: t.workOrderId,
    equipment: t.equipmentId,
  });

/** Entries that can change a party's balance: theirs, and what they paid (from petty cash, or straight to another party). */
export const touchesParty = (partyId: string) => ({ OR: [{ partyId }, { chargedToPartyId: partyId }] }) satisfies Prisma.TransactionWhereInput;

/** What an entry does to this party's balance (positive = they owe the company more). */
export function effectOnParty(partyId: string, t: { type: string; partyId: string | null; chargedToPartyId: string | null }, total: number) {
  const direct = t.partyId === partyId ? partyBalanceEffect(t.type as TransactionKind, total) : 0;
  return round2(direct - (t.chargedToPartyId === partyId ? total : 0));
}

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
/** ₹1,84,582.50 for titles and notifications. */
export const formatInr = (n: number) => inr.format(n);
