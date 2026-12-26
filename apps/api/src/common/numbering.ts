import { BadRequestException } from '@nestjs/common';
import { PAYMENT_NUMBER_PREFIX } from '@offsite/shared';
import type { Prisma } from '../generated/prisma/client.js';
import { lockKey } from './locks.js';

type Db = Pick<Prisma.TransactionClient, '$queryRaw' | '$executeRaw' | 'party' | 'transaction' | 'documentNumber'>;
const taken = (path: string, message: string) => new BadRequestException({ message, errors: [{ path, message }] });

/** The next free Party ID: one above the highest whole-number ID in the company. */
export async function nextPartyCode(db: Db, companyId: string) {
  const [row] = await db.$queryRaw<{ n: number }[]>`
    SELECT COALESCE(MAX(CASE WHEN "code" ~ '^[0-9]{1,8}$' THEN "code"::int END), 0) + 1 AS n FROM "Party" WHERE "companyId" = ${companyId}::uuid`;
  return String(row.n);
}

/** The next free payment, note or write-off number, e.g. PAY-12. Payments in and out share one series per company. */
export async function nextPaymentNumber(db: Db, companyId: string, prefix = PAYMENT_NUMBER_PREFIX) {
  const pattern = `^${prefix}[0-9]{1,8}$`;
  const [row] = await db.$queryRaw<{ n: number }[]>`
    SELECT COALESCE(MAX(CASE WHEN "number" ~* ${pattern} THEN SUBSTRING("number" FROM '[0-9]+$')::int END), 0) + 1 AS n
    FROM "Transaction" WHERE "companyId" = ${companyId}::uuid`;
  return `${prefix}${row.n}`;
}

/** Held until the transaction ends, so two people saving at once never get the same number. */
const lock = (tx: Db, series: string, companyId: string) => lockKey(tx, `${series}:${companyId}`);

export type DocSeries = 'MR' | 'GRN' | 'DC' | 'MRET' | 'INV' | 'PI' | 'BOQ' | 'PO' | 'WO' | 'PR';

/**
 * The number a new document gets: the one typed if it's free, else the next in its series (GRN-12 after GRN-11).
 * Run inside the transaction that saves the document.
 */
export async function claimDocNumber(tx: Db, companyId: string, series: DocSeries, typed: string | null, path = 'number') {
  await lock(tx, `doc-${series}`, companyId);
  let number = typed;
  if (number) {
    const used = await tx.documentNumber.count({ where: { companyId, series, key: number.toLowerCase() } });
    if (used) throw taken(path, `Number ${number} is already used`);
  } else {
    const pattern = `^${series.toLowerCase()}-[0-9]{1,8}$`;
    const [row] = await tx.$queryRaw<{ n: number }[]>`
      SELECT COALESCE(MAX(CASE WHEN "key" ~ ${pattern} THEN SUBSTRING("key" FROM '[0-9]+$')::int END), 0) + 1 AS n
      FROM "DocumentNumber" WHERE "companyId" = ${companyId}::uuid AND "series" = ${series}`;
    number = `${series}-${row.n}`;
  }
  await tx.documentNumber.create({ data: { companyId, series, key: number.toLowerCase(), number } });
  return number;
}

/** The number of a sales invoice being edited: kept, or changed to a free one (the old one can then be used again). */
export async function changeInvoiceNumber(tx: Db, companyId: string, invoice: { id: string; reference: string | null }, typed: string | null) {
  if (invoice.reference && (!typed || typed === invoice.reference)) return invoice.reference;
  const old = invoice.reference;
  await lock(tx, 'doc-INV', companyId);
  const shared = old ? await tx.transaction.count({ where: { companyId, type: 'sales_invoice', id: { not: invoice.id }, reference: { equals: old, mode: 'insensitive' } } }) : 1;
  if (!shared) await tx.documentNumber.deleteMany({ where: { companyId, series: 'INV', key: old!.toLowerCase() } });
  return claimDocNumber(tx, companyId, 'INV', typed, 'reference');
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
export async function claimPaymentNumber(tx: Db, companyId: string, typed: string | null, transactionId?: string, prefix = PAYMENT_NUMBER_PREFIX) {
  await lock(tx, 'payment', companyId);
  if (!typed) return nextPaymentNumber(tx, companyId, prefix);
  const used = await tx.transaction.count({
    where: { companyId, number: { equals: typed, mode: 'insensitive' }, ...(transactionId ? { id: { not: transactionId } } : {}) },
  });
  if (used) throw taken('number', `${prefix === PAYMENT_NUMBER_PREFIX ? 'Payment number' : 'Number'} ${typed} is already used`);
  return typed;
}
