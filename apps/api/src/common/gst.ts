import { isInterState } from '@offsite/shared';
import type { Prisma } from '../generated/prisma/client.js';

type Db = Pick<Prisma.TransactionClient, 'company' | 'party'>;

/** Whether a bill with this party carries IGST: as chosen on the form, else when their GST numbers are from different states. */
export async function resolveInterState(db: Db, companyId: string, partyId: string | null, chosen: boolean | null | undefined) {
  if (chosen !== null && chosen !== undefined) return chosen;
  if (!partyId) return false;
  const [company, party] = await Promise.all([
    db.company.findUnique({ where: { id: companyId }, select: { gstin: true } }),
    db.party.findFirst({ where: { id: partyId, companyId }, select: { gstin: true } }),
  ]);
  return isInterState(company?.gstin, party?.gstin);
}
