import { BadRequestException } from '@nestjs/common';
import { normalizePhone, STAFF_PARTY_TYPES, type PartyType } from '@offsite/shared';
import type { Prisma } from '../generated/prisma/client.js';

type Db = Pick<Prisma.TransactionClient, 'companyMember' | 'party'>;

/**
 * Staff and worker parties are linked to a company member (a login) by mobile number, so that person sees
 * the petty cash they hold and is told when they are given some. The last 10 digits are compared.
 */
export async function memberIdForPhone(db: Db, companyId: string, phone: string | null | undefined): Promise<string | null> {
  const wanted = normalizePhone(phone);
  if (!wanted) return null;
  const members = await db.companyMember.findMany({
    where: { companyId, status: 'active', user: { phone: { not: null } } },
    select: { id: true, user: { select: { phone: true } } },
    orderBy: { createdAt: 'asc' },
  });
  return members.find((m) => normalizePhone(m.user.phone) === wanted)?.id ?? null;
}

/** The member a party should be linked to (only staff and workers are): the one picked, or else by mobile number. */
export async function partyMemberId(db: Db, companyId: string, party: { type: PartyType; phone: string | null; memberId: string | null }) {
  if (!STAFF_PARTY_TYPES.includes(party.type)) return null;
  if (!party.memberId) return memberIdForPhone(db, companyId, party.phone);
  if (!(await db.companyMember.count({ where: { id: party.memberId, companyId, status: 'active' } }))) {
    const message = 'Pick a current team member';
    throw new BadRequestException({ message, errors: [{ path: 'memberId', message }] });
  }
  return party.memberId;
}

/** After a member joins (or comes back) with a mobile number: links the staff and worker parties with that number. */
export async function linkPartiesToMember(db: Db, companyId: string, memberId: string, phone: string | null | undefined) {
  const wanted = normalizePhone(phone);
  if (!wanted) return 0;
  const parties = await db.party.findMany({
    where: { companyId, deletedAt: null, type: { in: [...STAFF_PARTY_TYPES] }, phone: { not: null } },
    select: { id: true, phone: true, memberId: true },
  });
  const ids = parties.filter((p) => p.memberId !== memberId && normalizePhone(p.phone) === wanted).map((p) => p.id);
  if (ids.length) await db.party.updateMany({ where: { id: { in: ids } }, data: { memberId } });
  return ids.length;
}
