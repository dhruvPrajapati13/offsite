import type { Prisma } from '../generated/prisma/client.js';
import { hasPermission, type MemberContext } from './request-context.js';

/**
 * A payment between two people reads from each one's side, whatever their role: whoever gives sees a payment out,
 * whoever receives sees a payment in. The entry is stored once, as the person who made it entered it; to the team
 * member on the other end (the party linked to their login) it reads the other way round. Totals and reports
 * always use the stored type.
 */
const OPPOSITE = { payment_in: 'payment_out', payment_out: 'payment_in' } as const;
type PaymentType = keyof typeof OPPOSITE;
const isPayment = (type: string): type is PaymentType => type in OPPOSITE;

/** What someone without finance "view" may see: entries they made, payments between them and the company, and spending from their petty cash. */
export const ownEntries = (member: MemberContext) =>
  ({
    OR: [
      { createdById: member.userId },
      { type: { in: ['payment_in', 'payment_out', 'party_payment'] }, party: { memberId: member.id } },
      { chargedTo: { memberId: member.id } },
    ],
  }) satisfies Prisma.TransactionWhereInput;

/** Filter by type, as the type reads to this member. */
export function typeFilter(member: MemberContext, type: Prisma.TransactionWhereInput['type'] & string): Prisma.TransactionWhereInput {
  if (!isPayment(type)) return { type };
  return {
    OR: [
      { type, OR: [{ createdById: member.userId }, { partyId: null }, { party: { memberId: null } }, { party: { memberId: { not: member.id } } }] },
      { type: OPPOSITE[type], party: { memberId: member.id }, AND: [{ OR: [{ createdById: null }, { createdById: { not: member.userId } }] }] },
    ],
  };
}

/** How an entry reads to this member. */
export function seenBy(member: MemberContext, t: { type: string; createdById: string | null; party: { memberId: string | null } | null }) {
  const others = t.createdById !== member.userId;
  return {
    /** Set when this member is on the other end of the payment: the type from their side. */
    myType: others && isPayment(t.type) && t.party?.memberId === member.id ? OPPOSITE[t.type] : null,
    /** Someone else's entry, and they can't see the books: shown because it's their money, but not theirs to change. */
    viewOnly: others && !hasPermission(member, 'finance', 'view'),
  };
}
