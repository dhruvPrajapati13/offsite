import { Prisma } from '../generated/prisma/client.js';

type Db = Pick<Prisma.TransactionClient, '$executeRaw' | '$queryRaw'>;

/**
 * Locks held until the transaction ends. Take them before reading what you are about to check, and in this order
 * when several are needed: stock, then a document series, then transaction rows.
 */
export async function lockKey(tx: Db, key: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

/** One stock change at a time on a project, so two people can't both take the last of a material. */
export const lockStock = (tx: Db, projectId: string) => lockKey(tx, `stock:${projectId}`);

/** One labour attendance change, or contractor bill made from it, at a time in a company. Taken before any other lock. */
export const lockLabour = (tx: Db, companyId: string) => lockKey(tx, `labour:${companyId}`);

/** Locks bills and payments whose totals or settlements are about to be checked. */
export async function lockTransactions(tx: Db, ids: string[]) {
  const sorted = [...new Set(ids)].sort();
  if (!sorted.length) return;
  await tx.$queryRaw`SELECT "id" FROM "Transaction" WHERE "id" IN (${Prisma.join(sorted.map((id) => Prisma.sql`${id}::uuid`))}) ORDER BY "id" FOR UPDATE`;
}

export async function lockApprovalRequest(tx: Db, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "ApprovalRequest" WHERE "id" = ${id}::uuid FOR UPDATE`;
}
