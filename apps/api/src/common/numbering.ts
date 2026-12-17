import { BadRequestException } from '@nestjs/common';
import { PAYMENT_NUMBER_PREFIX } from '@offsite/shared';
import type { Prisma } from '../generated/prisma/client.js';

type Db = Pick<Prisma.TransactionClient, '$queryRaw' | '$executeRaw' | 'party' | 'transaction'>;
const taken = (path: string, message: string) => new BadRequestException({ message, errors: [{ path, message }] });

/** The next free Party ID: one above the highest whole-number ID in the company. */
export async function nextPartyCode(db: Db, companyId: string) {
  const [row] = await db.$queryRaw<{ n: number }[]>`
    SELECT COALESCE(MAX(CASE WHEN "code" ~ '^[0-9]{1,8}$' THEN "code"::int END), 0) + 1 AS n FROM "Party" WHERE "companyId" = ${companyId}::uuid`;
  return String(row.n);
}

/** The next free payment number, e.g. PAY-12. Payments in and out share one series per company. */
export async function nextPaymentNumber(db: Db, companyId: string) {
  const pattern = `^${PAYMENT_NUMBER_PREFIX}[0-9]{1,8}$`;
  const [row] = await db.$queryRaw<{ n: number }[]>`
    SELECT COALESCE(MAX(CASE WHEN "number" ~* ${pattern} THEN SUBSTRING("number" FROM '[0-9]+$')::int END), 0) + 1 AS n
    FROM "Transaction" WHERE "companyId" = ${companyId}::uuid`;
  return `${PAYMENT_NUMBER_PREFIX}${row.n}`;
}

/** Held until the transaction ends, so two people saving at once never get the same number. */
async function lock(tx: Db, series: string, companyId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${series}:${companyId}`}, 0))`;
}

/** The Party ID to save: the one typed if it's free, else the next one. Run inside a transaction. */
export async function claimPartyCode(tx: Db, companyId: string, typed: string | null, partyId?: string) {
  await lock(tx, 'party', companyId);
  if (!typed) return nextPartyCode(tx, companyId);
  const other = await tx.party.findFirst({
    where: { companyId, code: { equals: typed, mode: 'insensitive' }, ...(partyId ? { id: { not: partyId } } : {}) },
    select: { name: true, deletedAt: true },
  });
  if (other) throw taken('code', `Party ID ${typed} is already used by ${other.name}${other.deletedAt ? ' (deleted)' : ''}`);
  return typed;
}

/** The payment number to save: the one typed if it's free, else the next one. Run inside a transaction. */
export async function claimPaymentNumber(tx: Db, companyId: string, typed: string | null, transactionId?: string) {
  await lock(tx, 'payment', companyId);
  if (!typed) return nextPaymentNumber(tx, companyId);
  const used = await tx.transaction.count({
    where: { companyId, number: { equals: typed, mode: 'insensitive' }, ...(transactionId ? { id: { not: transactionId } } : {}) },
  });
  if (used) throw taken('number', `Payment number ${typed} is already used`);
  return typed;
}
