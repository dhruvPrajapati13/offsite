import { ForbiddenException } from '@nestjs/common';
import type { TransactionKind } from '@offsite/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { MemberContext } from './request-context.js';

/** For what only the office enters: sales, proformas and write-offs. */
export function assertNotSiteStaff(member: MemberContext) {
  if (member.siteStaff) throw new ForbiddenException('Supervisors can add site expenses, and money they paid or received themselves');
}

/** A Supervisor's own entries: bills and expenses of the site, payments out of their own pocket, and money handed to them. */
export async function assertSiteStaffEntry(prisma: PrismaService, member: MemberContext, body: { type: TransactionKind; partyId: string | null; chargedToPartyId: string | null }) {
  if (!member.siteStaff || body.type === 'purchase' || body.type === 'expense') return;
  const mine = body.type === 'payment_out' ? body.chargedToPartyId : body.type === 'party_payment' ? body.partyId : null;
  if (mine && (await prisma.party.count({ where: { id: mine, companyId: member.companyId, memberId: member.id, deletedAt: null } }))) return;
  assertNotSiteStaff(member);
}
