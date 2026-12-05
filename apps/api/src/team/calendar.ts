import { BadRequestException } from '@nestjs/common';
import { dayDate, isoDay, type DayStatusCalendar } from '@offsite/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { projectAccessWhere, type MemberContext } from '../common/request-context.js';
import type { Prisma } from '../generated/prisma/client.js';

type Db = Pick<PrismaService, 'holiday' | 'company'> | Prisma.TransactionClient;

/** Today's date ("YYYY-MM-DD") in the server's local time, like the rest of the app. */
export function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Holidays (by date, with names) and weekly off days for a date range. */
export async function loadCalendar(db: Db, companyId: string, from: string, to: string): Promise<DayStatusCalendar & { holidays: Map<string, string> }> {
  const [holidays, company] = await Promise.all([
    db.holiday.findMany({ where: { companyId, date: { gte: dayDate(from), lte: dayDate(to) } } }),
    db.company.findUniqueOrThrow({ where: { id: companyId }, select: { weekOffDays: true } }),
  ]);
  return { holidays: new Map(holidays.map((h) => [isoDay(h.date), h.name])), weekOffDays: company.weekOffDays };
}

/** Throws unless every project id is one the member can open. */
export async function assertProjects(prisma: PrismaService, member: MemberContext, ids: (string | null | undefined)[]) {
  const unique = [...new Set(ids.filter(Boolean))] as string[];
  if (!unique.length) return;
  const ok = await prisma.project.count({ where: { id: { in: unique }, companyId: member.companyId, deletedAt: null, ...projectAccessWhere(member) } });
  if (ok !== unique.length) throw new BadRequestException({ message: 'Pick a project you can access', errors: [{ path: 'projectId', message: 'Pick a project you can access' }] });
}

/** Throws unless every member id is an active member of the company. */
export async function assertMembers(prisma: PrismaService, companyId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  const ok = await prisma.companyMember.count({ where: { id: { in: unique }, companyId, status: 'active' } });
  if (ok !== unique.length) throw new BadRequestException('One or more people are not active members of this company');
}

/** "09:30" → minutes after midnight. */
export const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
