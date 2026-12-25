import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import {
  addDaysIso,
  crewPunchSchema,
  dailySheetQuerySchema,
  dayDate,
  daysInRange,
  dayStatus,
  holidaySchema,
  isoDay,
  monthRange,
  rosterCopySchema,
  rosterRangeQuerySchema,
  rosterSaveSchema,
  shiftSchema,
  STAFF_STATUS_CODES,
  STAFF_STATUSES,
  staffAttendanceSaveSchema,
  staffProfileSchema,
  teamMonthQuerySchema,
  weekday,
  weekOffSchema,
  type StaffStatus,
} from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../common/audit.service.js';
import { num } from '../common/assert.js';
import { CurrentMember, projectAccessWhere, RequirePermission, type MemberContext } from '../common/request-context.js';
import { assertMembers, assertProjects, loadCalendar } from './calendar.js';
import { todayIso } from '../common/today.js';

const uuid = { schema: z.uuid() };
const yearQuery = z.object({ year: z.coerce.number().int().min(2000).max(2100).optional() });
const fmtTime = (d: Date | null) => (d ? d.toISOString() : null);

/** Company-wide people view: directory, shifts, roster, daily staff attendance, register and setup. */
@Controller('companies/:companyId/team')
export class TeamController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ---------- Staff directory ----------

  @Get('staff')
  @RequirePermission('teamSchedule', 'view')
  async staff(@CurrentMember() member: MemberContext) {
    const today = todayIso();
    const [members, entries, roster, cal] = await Promise.all([
      this.prisma.companyMember.findMany({
        where: { companyId: member.companyId, status: 'active' },
        include: {
          user: { select: { name: true, email: true, phone: true } },
          role: { select: { id: true, name: true } },
          branch: { select: { id: true, name: true } },
          department: { select: { id: true, name: true } },
        },
        orderBy: { user: { name: 'asc' } },
      }),
      this.prisma.staffAttendance.findMany({ where: { companyId: member.companyId, date: dayDate(today) }, include: { project: { select: { id: true, name: true } } } }),
      this.prisma.rosterEntry.findMany({
        where: { companyId: member.companyId, date: dayDate(today) },
        include: { project: { select: { id: true, name: true } }, shift: { select: { id: true, name: true } } },
      }),
      loadCalendar(this.prisma, member.companyId, today, today),
    ]);
    const entryBy = new Map(entries.map((e) => [e.memberId, e]));
    const rosterBy = new Map(roster.map((r) => [r.memberId, r]));
    return members.map((m) => {
      const e = entryBy.get(m.id);
      const r = rosterBy.get(m.id);
      return {
        id: m.id,
        name: m.user.name,
        email: m.user.email,
        phone: m.user.phone,
        role: m.role,
        designation: m.designation,
        staffType: m.staffType,
        branch: m.branch,
        department: m.department,
        joiningDate: m.joiningDate ? isoDay(m.joiningDate) : null,
        today: {
          status: dayStatus(e, today, cal),
          punchIn: fmtTime(e?.punchIn ?? null),
          punchOut: fmtTime(e?.punchOut ?? null),
          project: e?.project ?? r?.project ?? null,
          shift: r?.shift ?? null,
        },
      };
    });
  }

  @Patch('staff/:memberId')
  @RequirePermission('teamSchedule', 'edit')
  async updateStaff(
    @CurrentMember() member: MemberContext,
    @Param('memberId', uuid) memberId: string,
    @Body({ schema: staffProfileSchema }) body: z.output<typeof staffProfileSchema>,
  ) {
    await assertMembers(this.prisma, member.companyId, [memberId]);
    if (body.branchId && !(await this.prisma.branch.count({ where: { id: body.branchId, companyId: member.companyId, deletedAt: null } }))) {
      throw new BadRequestException({ message: 'Pick a valid branch', errors: [{ path: 'branchId', message: 'Pick a valid branch' }] });
    }
    if (body.departmentId && !(await this.prisma.department.count({ where: { id: body.departmentId, companyId: member.companyId, deletedAt: null } }))) {
      throw new BadRequestException({ message: 'Pick a valid department', errors: [{ path: 'departmentId', message: 'Pick a valid department' }] });
    }
    await this.prisma.companyMember.update({ where: { id: memberId }, data: body });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'staff', entityId: memberId, action: 'update', changes: body });
    return { ok: true };
  }

  // ---------- Shifts ----------

  /** Any member may read shifts (roster and punch screens show them). */
  @Get('shifts')
  shifts(@CurrentMember() member: MemberContext) {
    return this.prisma.shift.findMany({ where: { companyId: member.companyId, deletedAt: null }, orderBy: { startTime: 'asc' } });
  }

  @Post('shifts')
  @RequirePermission('teamSchedule', 'edit')
  async createShift(@CurrentMember() member: MemberContext, @Body({ schema: shiftSchema }) body: z.output<typeof shiftSchema>) {
    const shift = await this.prisma.shift.create({ data: { ...body, companyId: member.companyId } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'shift', entityId: shift.id, action: 'create', changes: body });
    return shift;
  }

  @Patch('shifts/:shiftId')
  @RequirePermission('teamSchedule', 'edit')
  async updateShift(@CurrentMember() member: MemberContext, @Param('shiftId', uuid) shiftId: string, @Body({ schema: shiftSchema }) body: z.output<typeof shiftSchema>) {
    await this.findShift(member, shiftId);
    return this.prisma.shift.update({ where: { id: shiftId }, data: body });
  }

  @Delete('shifts/:shiftId')
  @RequirePermission('teamSchedule', 'edit')
  @HttpCode(204)
  async deleteShift(@CurrentMember() member: MemberContext, @Param('shiftId', uuid) shiftId: string) {
    await this.findShift(member, shiftId);
    await this.prisma.shift.update({ where: { id: shiftId }, data: { deletedAt: new Date() } });
  }

  // ---------- Roster ----------

  @Get('roster')
  @RequirePermission('teamSchedule', 'view')
  async roster(@CurrentMember() member: MemberContext, @Query({ schema: rosterRangeQuerySchema }) q: z.output<typeof rosterRangeQuerySchema>) {
    const [members, entries, cal] = await Promise.all([
      this.prisma.companyMember.findMany({
        where: { companyId: member.companyId, status: 'active' },
        include: { user: { select: { name: true } } },
        orderBy: { user: { name: 'asc' } },
      }),
      this.prisma.rosterEntry.findMany({
        where: { companyId: member.companyId, date: { gte: dayDate(q.from), lte: dayDate(q.to) } },
        include: { project: { select: { id: true, name: true, color: true } }, shift: { select: { id: true, name: true, startTime: true, endTime: true } } },
      }),
      loadCalendar(this.prisma, member.companyId, q.from, q.to),
    ]);
    return {
      days: daysInRange(q.from, q.to).map((d) => ({ date: d, weekday: weekday(d), holiday: cal.holidays.get(d) ?? null, weekOff: cal.weekOffDays.includes(weekday(d)) })),
      members: members.map((m) => ({ id: m.id, name: m.user.name, designation: m.designation, staffType: m.staffType })),
      entries: entries.map((e) => ({ memberId: e.memberId, date: isoDay(e.date), project: e.project, shift: e.shift, note: e.note })),
    };
  }

  @Put('roster')
  @RequirePermission('teamSchedule', 'create')
  async saveRoster(@CurrentMember() member: MemberContext, @Body({ schema: rosterSaveSchema }) body: z.output<typeof rosterSaveSchema>) {
    await assertMembers(this.prisma, member.companyId, body.entries.map((e) => e.memberId));
    await assertProjects(this.prisma, member, body.entries.map((e) => (e.clear ? null : e.projectId)));
    const shiftIds = [...new Set(body.entries.map((e) => e.shiftId).filter(Boolean))] as string[];
    if (shiftIds.length && (await this.prisma.shift.count({ where: { id: { in: shiftIds }, companyId: member.companyId, deletedAt: null } })) !== shiftIds.length) {
      throw new BadRequestException('Pick a valid shift');
    }
    await this.prisma.$transaction(
      body.entries.map((e) =>
        e.clear
          ? this.prisma.rosterEntry.deleteMany({ where: { memberId: e.memberId, date: dayDate(e.date) } })
          : this.prisma.rosterEntry.upsert({
              where: { memberId_date: { memberId: e.memberId, date: dayDate(e.date) } },
              create: { companyId: member.companyId, memberId: e.memberId, date: dayDate(e.date), projectId: e.projectId, shiftId: e.shiftId, note: e.note, createdById: member.userId },
              update: { projectId: e.projectId, shiftId: e.shiftId, note: e.note },
            }),
      ),
    );
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'roster', action: 'save', changes: { count: body.entries.length } });
    return { saved: body.entries.length };
  }

  /** Copies the week before `weekStart` into the week starting there, leaving days already planned alone. */
  @Post('roster/copy-week')
  @RequirePermission('teamSchedule', 'create')
  async copyWeek(@CurrentMember() member: MemberContext, @Body({ schema: rosterCopySchema }) body: z.output<typeof rosterCopySchema>) {
    const from = addDaysIso(body.weekStart, -7);
    const [source, existing] = await Promise.all([
      this.prisma.rosterEntry.findMany({ where: { companyId: member.companyId, date: { gte: dayDate(from), lte: dayDate(addDaysIso(from, 6)) } } }),
      this.prisma.rosterEntry.findMany({
        where: { companyId: member.companyId, date: { gte: dayDate(body.weekStart), lte: dayDate(addDaysIso(body.weekStart, 6)) } },
        select: { memberId: true, date: true },
      }),
    ]);
    const taken = new Set(existing.map((e) => `${e.memberId}|${isoDay(e.date)}`));
    const data = source
      .map((e) => ({ ...e, target: addDaysIso(isoDay(e.date), 7) }))
      .filter((e) => !taken.has(`${e.memberId}|${e.target}`))
      .map((e) => ({ companyId: member.companyId, memberId: e.memberId, date: dayDate(e.target), projectId: e.projectId, shiftId: e.shiftId, note: e.note, createdById: member.userId }));
    if (data.length) await this.prisma.rosterEntry.createMany({ data, skipDuplicates: true });
    return { copied: data.length };
  }

  // ---------- Daily staff attendance ----------

  @Get('attendance')
  @RequirePermission('teamSchedule', 'view')
  async daily(@CurrentMember() member: MemberContext, @Query({ schema: dailySheetQuerySchema }) q: z.output<typeof dailySheetQuerySchema>) {
    const date = dayDate(q.date);
    const [members, entries, roster, leaves, cal, labour] = await Promise.all([
      this.prisma.companyMember.findMany({
        where: {
          companyId: member.companyId,
          status: 'active',
          ...(q.branchId ? { branchId: q.branchId } : {}),
          ...(q.staffType ? { staffType: q.staffType } : {}),
        },
        include: { user: { select: { name: true } }, role: { select: { name: true } } },
        orderBy: { user: { name: 'asc' } },
      }),
      this.prisma.staffAttendance.findMany({ where: { companyId: member.companyId, date }, include: { project: { select: { id: true, name: true } } } }),
      this.prisma.rosterEntry.findMany({
        where: { companyId: member.companyId, date },
        include: { project: { select: { id: true, name: true } }, shift: { select: { id: true, name: true, startTime: true, endTime: true } } },
      }),
      this.prisma.leaveRequest.findMany({
        where: { companyId: member.companyId, status: 'approved', fromDate: { lte: date }, toDate: { gte: date } },
        include: { leaveType: { select: { name: true, code: true } } },
      }),
      loadCalendar(this.prisma, member.companyId, q.date, q.date),
      // Named labour workers on project Attendance, per project the viewer can open.
      this.prisma.attendance.groupBy({
        by: ['projectId', 'status'],
        where: { companyId: member.companyId, date, project: { deletedAt: null, ...projectAccessWhere(member) } },
        _count: { _all: true },
      }),
    ]);
    const entryBy = new Map(entries.map((e) => [e.memberId, e]));
    const rosterBy = new Map(roster.map((r) => [r.memberId, r]));
    const leaveBy = new Map(leaves.map((l) => [l.memberId, l]));

    let rows = members.map((m) => {
      const e = entryBy.get(m.id);
      const r = rosterBy.get(m.id);
      const l = leaveBy.get(m.id);
      return {
        member: { id: m.id, name: m.user.name, designation: m.designation, staffType: m.staffType, roleName: m.role.name },
        status: dayStatus(e, q.date, cal),
        marked: !!e,
        source: e?.source ?? null,
        punchIn: fmtTime(e?.punchIn ?? null),
        punchOut: fmtTime(e?.punchOut ?? null),
        overtimeHours: e ? num(e.overtimeHours)! : 0,
        note: e?.note ?? null,
        project: e?.project ?? r?.project ?? null,
        rosterProject: r?.project ?? null,
        shift: r?.shift ?? null,
        leave: l ? { id: l.id, name: l.leaveType.name, code: l.leaveType.code, halfDay: l.halfDay } : null,
      };
    });
    if (q.projectId) rows = rows.filter((r) => r.project?.id === q.projectId);

    const count = (s: StaffStatus) => rows.filter((r) => r.status === s).length;
    const projectIds = [...new Set(labour.map((l) => l.projectId))];
    const projects = await this.prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } });
    return {
      date: q.date,
      holiday: cal.holidays.get(q.date) ?? null,
      weekOff: cal.weekOffDays.includes(weekday(q.date)),
      rows,
      totals: {
        people: rows.length,
        ...Object.fromEntries(STAFF_STATUSES.map((s) => [s, count(s)])),
        unmarked: rows.filter((r) => !r.status).length,
        punchedIn: rows.filter((r) => r.punchIn && !r.punchOut).length,
      },
      labour: projects
        .map((p) => {
          const c = (s: string) => labour.find((l) => l.projectId === p.id && l.status === s)?._count._all ?? 0;
          return { project: p, present: c('present'), halfDay: c('half_day'), absent: c('absent') };
        })
        .sort((a, b) => b.present - a.present),
    };
  }

  @Put('attendance')
  @RequirePermission('teamSchedule', 'create')
  async saveDaily(@CurrentMember() member: MemberContext, @Body({ schema: staffAttendanceSaveSchema }) body: z.output<typeof staffAttendanceSaveSchema>) {
    if (body.date > todayIso()) throw new BadRequestException('Attendance can’t be marked for a future date');
    const ids = body.entries.map((e) => e.memberId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('Each person can appear once');
    await assertMembers(this.prisma, member.companyId, ids);
    await assertProjects(this.prisma, member, body.entries.map((e) => (e.status ? e.projectId : null)));
    const date = dayDate(body.date);
    await this.prisma.$transaction(
      body.entries.map((e) => {
        if (!e.status) return this.prisma.staffAttendance.deleteMany({ where: { memberId: e.memberId, date } });
        const overtimeHours = ['present', 'half_day'].includes(e.status) ? e.overtimeHours : 0;
        return this.prisma.staffAttendance.upsert({
          where: { memberId_date: { memberId: e.memberId, date } },
          create: { companyId: member.companyId, memberId: e.memberId, date, status: e.status, projectId: e.projectId, overtimeHours, note: e.note, source: 'manual', markedById: member.userId },
          update: { status: e.status, projectId: e.projectId, overtimeHours, note: e.note, markedById: member.userId },
        });
      }),
    );
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'staff_attendance', action: 'mark', changes: { date: body.date, count: body.entries.length } });
    return this.daily(member, { date: body.date });
  }

  /** A supervisor punches a crew in or out now (today). */
  @Post('attendance/punch')
  @RequirePermission('teamSchedule', 'create')
  @HttpCode(200)
  async crewPunch(@CurrentMember() member: MemberContext, @Body({ schema: crewPunchSchema }) body: z.output<typeof crewPunchSchema>) {
    await assertMembers(this.prisma, member.companyId, body.memberIds);
    await assertProjects(this.prisma, member, [body.projectId]);
    const date = dayDate(todayIso());
    const now = new Date();
    const existing = await this.prisma.staffAttendance.findMany({ where: { memberId: { in: body.memberIds }, date } });
    const byMember = new Map(existing.map((e) => [e.memberId, e]));
    const skipped: string[] = [];
    let done = 0;
    for (const memberId of new Set(body.memberIds)) {
      const e = byMember.get(memberId);
      if (body.action === 'in') {
        if (e?.punchIn || (e && !['present', 'half_day', 'absent'].includes(e.status))) {
          skipped.push(memberId);
          continue;
        }
        await this.prisma.staffAttendance.upsert({
          where: { memberId_date: { memberId, date } },
          create: { companyId: member.companyId, memberId, date, status: 'present', projectId: body.projectId, punchIn: now, source: 'punch', markedById: member.userId },
          update: { status: 'present', punchIn: now, projectId: body.projectId ?? e?.projectId ?? null, source: 'punch', markedById: member.userId },
        });
      } else {
        if (!e?.punchIn || e.punchOut) {
          skipped.push(memberId);
          continue;
        }
        await this.prisma.staffAttendance.update({ where: { id: e.id }, data: { punchOut: now, markedById: member.userId } });
      }
      done++;
    }
    const names = skipped.length
      ? (await this.prisma.companyMember.findMany({ where: { id: { in: skipped } }, select: { user: { select: { name: true } } } })).map((m) => m.user.name)
      : [];
    return { done, skipped: names };
  }

  // ---------- Monthly register ----------

  @Get('register')
  @RequirePermission('teamSchedule', 'view')
  async register(@CurrentMember() member: MemberContext, @Query({ schema: teamMonthQuerySchema }) q: z.output<typeof teamMonthQuerySchema>) {
    const { from, to } = monthRange(q.month);
    const today = todayIso();
    const [members, entries, cal] = await Promise.all([
      this.prisma.companyMember.findMany({
        where: { companyId: member.companyId, status: 'active' },
        include: { user: { select: { name: true } } },
        orderBy: { user: { name: 'asc' } },
      }),
      this.prisma.staffAttendance.findMany({ where: { companyId: member.companyId, date: { gte: dayDate(from), lte: dayDate(to) } } }),
      loadCalendar(this.prisma, member.companyId, from, to),
    ]);
    const days = daysInRange(from, to);
    const entryBy = new Map(entries.map((e) => [`${e.memberId}|${isoDay(e.date)}`, e]));
    const rows = members.map((m) => {
      const totals = { present: 0, halfDay: 0, paidLeave: 0, unpaidLeave: 0, absent: 0, weekOff: 0, holiday: 0, unmarked: 0, overtimeHours: 0 };
      const statuses = days.map((d) => {
        const e = entryBy.get(`${m.id}|${d}`);
        const s = dayStatus(e, d, cal);
        if (e) totals.overtimeHours += Number(e.overtimeHours);
        if (s === 'present') totals.present++;
        else if (s === 'half_day') totals.halfDay++;
        else if (s === 'paid_leave') totals.paidLeave++;
        else if (s === 'unpaid_leave') totals.unpaidLeave++;
        else if (s === 'absent') totals.absent++;
        else if (s === 'week_off') totals.weekOff++;
        else if (s === 'holiday') totals.holiday++;
        else if (d <= today) totals.unmarked++;
        return s;
      });
      return { member: { id: m.id, name: m.user.name, designation: m.designation }, statuses, totals };
    });
    return {
      month: q.month,
      days: days.map((d) => ({ date: d, weekday: weekday(d), holiday: cal.holidays.get(d) ?? null, weekOff: cal.weekOffDays.includes(weekday(d)) })),
      rows,
    };
  }

  @Get('register/export')
  @RequirePermission('teamSchedule', 'view')
  async registerExport(
    @CurrentMember() member: MemberContext,
    @Query({ schema: teamMonthQuerySchema }) q: z.output<typeof teamMonthQuerySchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const reg = await this.register(member, q);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(`Muster roll ${q.month}`);
    ws.columns = [
      { header: 'Name', key: 'name', width: 24 },
      { header: 'Designation', key: 'designation', width: 18 },
      ...reg.days.map((d) => ({ header: d.date.slice(8), key: d.date, width: 4.5 })),
      { header: 'P', key: 'present', width: 5 },
      { header: 'H', key: 'halfDay', width: 5 },
      { header: 'PL', key: 'paidLeave', width: 5 },
      { header: 'UL', key: 'unpaidLeave', width: 5 },
      { header: 'A', key: 'absent', width: 5 },
      { header: 'WO', key: 'weekOff', width: 5 },
      { header: 'HO', key: 'holiday', width: 5 },
      { header: 'OT hrs', key: 'overtimeHours', width: 8 },
    ];
    ws.getRow(1).font = { bold: true };
    for (const r of reg.rows) {
      ws.addRow({
        name: r.member.name,
        designation: r.member.designation,
        ...Object.fromEntries(reg.days.map((d, i) => [d.date, r.statuses[i] ? STAFF_STATUS_CODES[r.statuses[i]!] : ''])),
        ...r.totals,
      });
    }
    ws.views = [{ state: 'frozen', xSplit: 2, ySplit: 1 }];
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(buffer, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="muster-roll-${q.month}.xlsx"`,
    });
  }

  // ---------- Setup: holidays and week-offs ----------

  /** Any member may read the calendar (leave and punch screens use it). */
  @Get('holidays')
  async holidays(@CurrentMember() member: MemberContext, @Query({ schema: yearQuery }) q: z.output<typeof yearQuery>) {
    const year = q.year ?? Number(todayIso().slice(0, 4));
    const rows = await this.prisma.holiday.findMany({
      where: { companyId: member.companyId, date: { gte: dayDate(`${year}-01-01`), lte: dayDate(`${year}-12-31`) } },
      orderBy: { date: 'asc' },
    });
    return rows.map((h) => ({ id: h.id, date: isoDay(h.date), name: h.name, weekday: weekday(isoDay(h.date)) }));
  }

  @Post('holidays')
  @RequirePermission('teamSchedule', 'edit')
  async addHoliday(@CurrentMember() member: MemberContext, @Body({ schema: holidaySchema }) body: z.output<typeof holidaySchema>) {
    const h = await this.prisma.holiday.create({ data: { companyId: member.companyId, date: dayDate(body.date), name: body.name } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'holiday', entityId: h.id, action: 'create', changes: body });
    return { id: h.id };
  }

  @Patch('holidays/:holidayId')
  @RequirePermission('teamSchedule', 'edit')
  async updateHoliday(@CurrentMember() member: MemberContext, @Param('holidayId', uuid) holidayId: string, @Body({ schema: holidaySchema }) body: z.output<typeof holidaySchema>) {
    await this.findHoliday(member, holidayId);
    await this.prisma.holiday.update({ where: { id: holidayId }, data: { date: dayDate(body.date), name: body.name } });
    return { id: holidayId };
  }

  @Delete('holidays/:holidayId')
  @RequirePermission('teamSchedule', 'edit')
  @HttpCode(204)
  async deleteHoliday(@CurrentMember() member: MemberContext, @Param('holidayId', uuid) holidayId: string) {
    await this.findHoliday(member, holidayId);
    await this.prisma.holiday.delete({ where: { id: holidayId } });
  }

  /** Ongoing projects the member can open: the project pickers on Today and Roster (no Projects permission needed). */
  @Get('projects')
  @RequirePermission('teamSchedule', 'view')
  async projects(@CurrentMember() member: MemberContext) {
    return this.prisma.project.findMany({
      where: { companyId: member.companyId, deletedAt: null, status: 'ongoing', ...projectAccessWhere(member) },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  @Get('settings')
  async settings(@CurrentMember() member: MemberContext) {
    const c = await this.prisma.company.findUniqueOrThrow({ where: { id: member.companyId }, select: { weekOffDays: true } });
    return { weekOffDays: c.weekOffDays };
  }

  @Patch('settings/week-off')
  @RequirePermission('teamSchedule', 'edit')
  async setWeekOff(@CurrentMember() member: MemberContext, @Body({ schema: weekOffSchema }) body: z.output<typeof weekOffSchema>) {
    const weekOffDays = [...new Set(body.weekOffDays)].sort((a, b) => a - b);
    await this.prisma.company.update({ where: { id: member.companyId }, data: { weekOffDays } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'company', entityId: member.companyId, action: 'week_off', changes: { weekOffDays } });
    return { weekOffDays };
  }

  private async findShift(member: MemberContext, shiftId: string) {
    const s = await this.prisma.shift.findFirst({ where: { id: shiftId, companyId: member.companyId, deletedAt: null } });
    if (!s) throw new NotFoundException('Shift not found');
    return s;
  }

  private async findHoliday(member: MemberContext, holidayId: string) {
    const h = await this.prisma.holiday.findFirst({ where: { id: holidayId, companyId: member.companyId } });
    if (!h) throw new NotFoundException('Holiday not found');
    return h;
  }
}
