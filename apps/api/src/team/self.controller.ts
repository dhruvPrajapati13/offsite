import { BadRequestException, Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { dayDate, daysInRange, dayStatus, isoDay, monthRange, punchInSchema, teamMonthQuerySchema, weekday } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { num } from '../common/assert.js';
import { CurrentMember, projectAccessWhere, type MemberContext } from '../common/request-context.js';
import { assertProjects, loadCalendar, minutesOf, todayIso } from './calendar.js';

/**
 * Each member's own day: punch in and out with a button (no location or photo), and their month.
 * No module permission is needed.
 */
@Controller('companies/:companyId/team/me')
export class SelfController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('today')
  async today(@CurrentMember() member: MemberContext) {
    const today = todayIso();
    const date = dayDate(today);
    const [entry, roster, cal, projects] = await Promise.all([
      this.prisma.staffAttendance.findUnique({ where: { memberId_date: { memberId: member.id, date } }, include: { project: { select: { id: true, name: true } } } }),
      this.prisma.rosterEntry.findUnique({
        where: { memberId_date: { memberId: member.id, date } },
        include: { project: { select: { id: true, name: true } }, shift: { select: { id: true, name: true, startTime: true, endTime: true } } },
      }),
      loadCalendar(this.prisma, member.companyId, today, today),
      this.prisma.project.findMany({
        where: { companyId: member.companyId, deletedAt: null, status: 'ongoing', ...projectAccessWhere(member) },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
    ]);
    const onLeave = !!entry && ['paid_leave', 'unpaid_leave'].includes(entry.status);
    return {
      date: today,
      status: dayStatus(entry, today, cal),
      holiday: cal.holidays.get(today) ?? null,
      punchIn: entry?.punchIn?.toISOString() ?? null,
      punchOut: entry?.punchOut?.toISOString() ?? null,
      overtimeHours: entry ? num(entry.overtimeHours)! : 0,
      project: entry?.project ?? roster?.project ?? null,
      roster: roster ? { project: roster.project, shift: roster.shift } : null,
      canPunchIn: !onLeave && !entry?.punchIn,
      canPunchOut: !!entry?.punchIn && !entry.punchOut,
      projects,
    };
  }

  @Post('punch-in')
  @HttpCode(200)
  async punchIn(@CurrentMember() member: MemberContext, @Body({ schema: punchInSchema }) body: z.output<typeof punchInSchema>) {
    const date = dayDate(todayIso());
    const [entry, roster] = await Promise.all([
      this.prisma.staffAttendance.findUnique({ where: { memberId_date: { memberId: member.id, date } } }),
      this.prisma.rosterEntry.findUnique({ where: { memberId_date: { memberId: member.id, date } } }),
    ]);
    if (entry?.punchIn) throw new BadRequestException('You have already punched in today');
    if (entry && ['paid_leave', 'unpaid_leave'].includes(entry.status)) throw new BadRequestException('You are on leave today');
    const projectId = body.projectId ?? roster?.projectId ?? null;
    await assertProjects(this.prisma, member, [projectId]);
    const now = new Date();
    await this.prisma.staffAttendance.upsert({
      where: { memberId_date: { memberId: member.id, date } },
      create: { companyId: member.companyId, memberId: member.id, date, status: 'present', projectId, punchIn: now, source: 'punch', markedById: member.userId },
      update: { status: 'present', projectId, punchIn: now, source: 'punch', markedById: member.userId },
    });
    return this.today(member);
  }

  /** Punching out after more than the rostered shift (start to end) records the extra as overtime, in half hours. */
  @Post('punch-out')
  @HttpCode(200)
  async punchOut(@CurrentMember() member: MemberContext) {
    const date = dayDate(todayIso());
    const entry = await this.prisma.staffAttendance.findUnique({ where: { memberId_date: { memberId: member.id, date } } });
    if (!entry?.punchIn) throw new BadRequestException('Punch in first');
    if (entry.punchOut) throw new BadRequestException('You have already punched out today');
    const now = new Date();
    const roster = await this.prisma.rosterEntry.findUnique({ where: { memberId_date: { memberId: member.id, date } }, include: { shift: true } });
    let overtimeHours = Number(entry.overtimeHours);
    if (roster?.shift) {
      let shiftMinutes = minutesOf(roster.shift.endTime) - minutesOf(roster.shift.startTime);
      if (shiftMinutes <= 0) shiftMinutes += 24 * 60;
      const worked = (now.getTime() - entry.punchIn.getTime()) / 60_000;
      const extra = Math.floor(((worked - shiftMinutes) / 60) * 2) / 2;
      if (extra > 0) overtimeHours = Math.min(16, extra);
    }
    await this.prisma.staffAttendance.update({ where: { id: entry.id }, data: { punchOut: now, overtimeHours } });
    return this.today(member);
  }

  @Get('attendance')
  async month(@CurrentMember() member: MemberContext, @Query({ schema: teamMonthQuerySchema }) q: z.output<typeof teamMonthQuerySchema>) {
    const { from, to } = monthRange(q.month);
    const [entries, cal] = await Promise.all([
      this.prisma.staffAttendance.findMany({
        where: { memberId: member.id, date: { gte: dayDate(from), lte: dayDate(to) } },
        include: { project: { select: { id: true, name: true } } },
      }),
      loadCalendar(this.prisma, member.companyId, from, to),
    ]);
    const byDate = new Map(entries.map((e) => [isoDay(e.date), e]));
    const days = daysInRange(from, to).map((d) => {
      const e = byDate.get(d);
      return {
        date: d,
        weekday: weekday(d),
        status: dayStatus(e, d, cal),
        holiday: cal.holidays.get(d) ?? null,
        punchIn: e?.punchIn?.toISOString() ?? null,
        punchOut: e?.punchOut?.toISOString() ?? null,
        project: e?.project ?? null,
      };
    });
    const count = (s: string) => days.filter((d) => d.status === s).length;
    return {
      month: q.month,
      days,
      totals: { present: count('present'), halfDay: count('half_day'), paidLeave: count('paid_leave'), unpaidLeave: count('unpaid_leave'), absent: count('absent') },
    };
  }
}
