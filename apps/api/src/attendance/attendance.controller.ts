import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { attendanceMarkSchema, attendanceRangeSchema, projectWorkersSchema, round2, wageFor, workerSchema } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { claimVersion } from '../common/unit-of-work.js';
import { WorkflowService } from '../common/workflow.service.js';
import { AuditService } from '../common/audit.service.js';
import { isoDate, num } from '../common/assert.js';
import { CurrentMember, RequirePermission, type MemberContext } from '../common/request-context.js';
import { lockLabour } from '../common/locks.js';
import { todayDate } from '../common/today.js';
import { getAccessibleProject, sectionMember } from '../common/project-access.js';

const uuid = { schema: z.uuid() };
const dateQuery = z.object({ date: z.iso.date('Pick a date') });
const searchQuery = z.object({ search: z.string().trim().max(100).optional() });

/**
 * Labour attendance. Workers are company-wide (usually supplied by a labour contractor party) and are
 * added to the projects they work on. Each worker has at most one entry per day, on one project.
 */
@Controller('companies/:companyId')
export class AttendanceController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly workflow: WorkflowService,
  ) {}

  // ---------- Workers ----------

  @Get('workers')
  @RequirePermission('teamSchedule', 'view')
  async workers(@CurrentMember() member: MemberContext, @Query({ schema: searchQuery }) q: z.output<typeof searchQuery>) {
    const rows = await this.prisma.worker.findMany({
      where: {
        companyId: member.companyId,
        deletedAt: null,
        ...(q.search ? { name: { contains: q.search, mode: 'insensitive' } } : {}),
      },
      include: { contractor: { select: { id: true, name: true } }, _count: { select: { projects: true } } },
      orderBy: { name: 'asc' },
    });
    return rows.map((w) => ({ ...this.workerDto(w), projectCount: w._count.projects }));
  }

  @Post('workers')
  @RequirePermission('teamSchedule', 'create')
  async createWorker(@CurrentMember() member: MemberContext, @Body({ schema: workerSchema }) body: z.output<typeof workerSchema>) {
    const { projectId, ...data } = body;
    await this.assertContractor(member, data.partyId);
    if (projectId) {
      sectionMember(member, projectId, 'attendance');
      await getAccessibleProject(this.prisma, member, projectId);
    }
    const worker = await this.prisma.worker.create({
      data: { ...data, companyId: member.companyId, ...(projectId ? { projects: { create: { projectId } } } : {}) },
      include: { contractor: { select: { id: true, name: true } } },
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'worker', entityId: worker.id, action: 'create', changes: body });
    return this.workerDto(worker);
  }

  @Patch('workers/:workerId')
  @RequirePermission('teamSchedule', 'edit')
  async updateWorker(
    @CurrentMember() member: MemberContext,
    @Param('workerId', uuid) workerId: string,
    @Body({ schema: workerSchema }) body: z.output<typeof workerSchema>,
  ) {
    const { projectId: _ignored, ...data } = body;
    await this.findWorker(member, workerId);
    await this.assertContractor(member, data.partyId);
    await claimVersion(this.prisma, 'worker', workerId);
    const worker = await this.prisma.worker.update({
      where: { id: workerId },
      data,
      include: { contractor: { select: { id: true, name: true } } },
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'worker', entityId: workerId, action: 'update', changes: data });
    return this.workerDto(worker);
  }

  @Delete('workers/:workerId')
  @RequirePermission('teamSchedule', 'delete')
  @HttpCode(204)
  async removeWorker(@CurrentMember() member: MemberContext, @Param('workerId', uuid) workerId: string) {
    await this.findWorker(member, workerId);
    // Attendance history stays for wages already earned.
    await this.prisma.$transaction([
      this.prisma.worker.update({ where: { id: workerId }, data: { deletedAt: new Date() } }),
      this.prisma.projectWorker.deleteMany({ where: { workerId } }),
    ]);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'worker', entityId: workerId, action: 'delete' });
  }

  // ---------- Workers on a project ----------

  @Get('projects/:projectId/workers')
  @RequirePermission('teamSchedule', 'view')
  async projectWorkers(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    const rows = await this.prisma.projectWorker.findMany({
      where: { projectId, worker: { deletedAt: null } },
      include: { worker: { include: { contractor: { select: { id: true, name: true } } } } },
    });
    return rows.map((r) => this.workerDto(r.worker)).sort((a, b) => a.name.localeCompare(b.name));
  }

  @Post('projects/:projectId/workers')
  @RequirePermission('teamSchedule', 'create')
  @HttpCode(204)
  async addProjectWorkers(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Body({ schema: projectWorkersSchema }) body: z.output<typeof projectWorkersSchema>,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    const ids = [...new Set(body.workerIds)];
    const valid = await this.prisma.worker.count({ where: { id: { in: ids }, companyId: member.companyId, deletedAt: null } });
    if (valid !== ids.length) throw new BadRequestException('One or more workers were not found');
    await this.prisma.projectWorker.createMany({ data: ids.map((workerId) => ({ projectId, workerId })), skipDuplicates: true });
  }

  @Delete('projects/:projectId/workers/:workerId')
  @RequirePermission('teamSchedule', 'edit')
  @HttpCode(204)
  async removeProjectWorker(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('workerId', uuid) workerId: string,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.prisma.projectWorker.deleteMany({ where: { projectId, workerId } });
  }

  // ---------- Daily attendance ----------

  /** The project's workers with their entry for the day, and where else they were marked that day. */
  @Get('projects/:projectId/attendance')
  @RequirePermission('teamSchedule', 'view')
  async day(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Query({ schema: dateQuery }) q: z.output<typeof dateQuery>,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    const date = new Date(q.date);
    const links = await this.prisma.projectWorker.findMany({
      where: { projectId, worker: { deletedAt: null } },
      include: { worker: { include: { contractor: { select: { id: true, name: true } } } } },
    });
    const entries = await this.prisma.attendance.findMany({
      where: { date, workerId: { in: links.map((l) => l.workerId) } },
      include: { project: { select: { id: true, name: true } }, task: { select: { id: true, name: true } } },
    });
    // Workers since removed from the project but marked here on this day still show.
    const here = await this.prisma.attendance.findMany({
      where: { projectId, date, workerId: { notIn: links.map((l) => l.workerId) } },
      include: { worker: { include: { contractor: { select: { id: true, name: true } } } }, project: { select: { id: true, name: true } }, task: { select: { id: true, name: true } } },
    });
    const byWorker = new Map([...entries, ...here].map((e) => [e.workerId, e]));
    const workers = [...links.map((l) => l.worker), ...here.map((h) => h.worker)];
    const rows = workers
      .map((w) => {
        const e = byWorker.get(w.id);
        const elsewhere = e && e.projectId !== projectId ? e.project : null;
        return {
          worker: this.workerDto(w),
          status: e && !elsewhere ? e.status : null,
          overtimeHours: e && !elsewhere ? num(e.overtimeHours)! : 0,
          wage: e && !elsewhere ? num(e.wage)! : 0,
          task: e && !elsewhere ? e.task : null,
          markedElsewhere: elsewhere,
          /** On a labour contractor's bill: can't be changed until that bill is deleted. */
          billed: !!e && !elsewhere && !!e.settlementId,
        };
      })
      .sort((a, b) => a.worker.name.localeCompare(b.worker.name));
    const mine = rows.filter((r) => r.status);
    return {
      date: q.date,
      rows,
      totals: {
        workers: rows.length,
        present: mine.filter((r) => r.status === 'present').length,
        halfDay: mine.filter((r) => r.status === 'half_day').length,
        absent: mine.filter((r) => r.status === 'absent').length,
        unmarked: rows.filter((r) => !r.status && !r.markedElsewhere).length,
        wages: round2(mine.reduce((s, r) => s + r.wage, 0)),
      },
    };
  }

  @Put('projects/:projectId/attendance')
  @RequirePermission('teamSchedule', 'create')
  async mark(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Body({ schema: attendanceMarkSchema }) body: z.output<typeof attendanceMarkSchema>,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    if (body.date > todayDate()) throw new BadRequestException('Attendance can’t be marked for a future date');
    await this.workflow.assertDate(member, body.date);
    const ids = [...new Set(body.entries.map((e) => e.workerId))];
    if (ids.length !== body.entries.length) throw new BadRequestException('Each worker can appear once');
    const workers = await this.prisma.worker.findMany({
      where: { id: { in: ids }, companyId: member.companyId, OR: [{ projects: { some: { projectId } } }, { attendance: { some: { projectId, date: body.date } } }] },
    });
    if (workers.length !== ids.length) throw new BadRequestException('Add the worker to this project before marking attendance');
    const byId = new Map(workers.map((w) => [w.id, w]));
    const taskIds = [...new Set(body.entries.map((e) => e.taskId).filter((t): t is string => !!t))];
    if ((await this.prisma.task.count({ where: { id: { in: taskIds }, projectId, deletedAt: null, children: { none: { deletedAt: null } } } })) !== taskIds.length) {
      throw new BadRequestException('Pick tasks of this project that aren’t groups');
    }

    await this.prisma.$transaction(async (tx) => {
      // One attendance change or contractor bill at a time in the company.
      await lockLabour(tx, member.companyId);
      const clash = await tx.attendance.findFirst({
        where: { date: body.date, workerId: { in: body.entries.filter((e) => e.status).map((e) => e.workerId) }, projectId: { not: projectId } },
        include: { worker: { select: { name: true } }, project: { select: { name: true } } },
      });
      if (clash) throw new BadRequestException(`${clash.worker.name} is already marked on ${clash.project.name} for this day`);
      const billed = new Map(
        (await tx.attendance.findMany({ where: { projectId, date: body.date, workerId: { in: ids }, settlementId: { not: null } } })).map((a) => [a.workerId, a]),
      );
      for (const e of body.entries) {
        const paid = billed.get(e.workerId);
        if (paid) {
          if (e.status === paid.status && (e.status === 'absent' || e.overtimeHours === Number(paid.overtimeHours)) && (e.taskId === undefined || e.taskId === paid.taskId)) continue;
          throw new BadRequestException(`${byId.get(e.workerId)!.name}’s day is already on a contractor bill. Delete that bill first to change it`);
        }
        if (!e.status) {
          await tx.attendance.deleteMany({ where: { workerId: e.workerId, date: body.date, projectId } });
          continue;
        }
        const w = byId.get(e.workerId)!;
        const overtimeHours = e.status === 'absent' ? 0 : e.overtimeHours;
        const wage = wageFor(e.status, Number(w.dailyWage), overtimeHours, Number(w.overtimeRate));
        const task = e.status === 'absent' ? { taskId: null } : e.taskId === undefined ? {} : { taskId: e.taskId };
        await tx.attendance.upsert({
          where: { workerId_date: { workerId: e.workerId, date: body.date } },
          create: { companyId: member.companyId, projectId, workerId: e.workerId, date: body.date, status: e.status, overtimeHours, wage, markedById: member.userId, ...task },
          update: { status: e.status, overtimeHours, wage, markedById: member.userId, ...task },
        });
      }
    });
    await this.audit.log({
      companyId: member.companyId,
      userId: member.userId,
      entity: 'attendance',
      entityId: projectId,
      action: 'mark',
      changes: { date: isoDate(body.date), count: body.entries.length },
    });
    return this.day(member, projectId, { date: isoDate(body.date)! });
  }

  /** Days and wages per worker and per labour contractor over a date range. */
  @Get('projects/:projectId/attendance/summary')
  @RequirePermission('teamSchedule', 'view')
  async summary(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Query({ schema: attendanceRangeSchema }) q: z.output<typeof attendanceRangeSchema>,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    const entries = await this.prisma.attendance.findMany({
      where: { projectId, date: { gte: new Date(q.from), lte: new Date(q.to) } },
      include: { worker: { include: { contractor: { select: { id: true, name: true } } } } },
      orderBy: { date: 'asc' },
    });
    type Acc = { worker: ReturnType<AttendanceController['workerDto']>; present: number; halfDay: number; absent: number; overtimeHours: number; wages: number };
    const perWorker = new Map<string, Acc>();
    const perDay = new Map<string, number>();
    for (const e of entries) {
      const a = perWorker.get(e.workerId) ?? { worker: this.workerDto(e.worker), present: 0, halfDay: 0, absent: 0, overtimeHours: 0, wages: 0 };
      if (e.status === 'present') a.present++;
      else if (e.status === 'half_day') a.halfDay++;
      else a.absent++;
      a.overtimeHours = round2(a.overtimeHours + Number(e.overtimeHours));
      a.wages = round2(a.wages + Number(e.wage));
      perWorker.set(e.workerId, a);
      const day = isoDate(e.date)!;
      if (e.status !== 'absent') perDay.set(day, (perDay.get(day) ?? 0) + (e.status === 'half_day' ? 0.5 : 1));
    }
    const workers = [...perWorker.values()].sort((a, b) => a.worker.name.localeCompare(b.worker.name));
    const contractors = new Map<string, { id: string | null; name: string; workers: number; manDays: number; wages: number }>();
    for (const w of workers) {
      const key = w.worker.contractor?.id ?? 'direct';
      const c = contractors.get(key) ?? { id: w.worker.contractor?.id ?? null, name: w.worker.contractor?.name ?? 'Direct (no contractor)', workers: 0, manDays: 0, wages: 0 };
      c.workers++;
      c.manDays += w.present + w.halfDay / 2;
      c.wages = round2(c.wages + w.wages);
      contractors.set(key, c);
    }
    return {
      from: q.from,
      to: q.to,
      workers,
      contractors: [...contractors.values()].sort((a, b) => b.wages - a.wages),
      daily: [...perDay.entries()].map(([date, manDays]) => ({ date, manDays })),
      totals: {
        manDays: workers.reduce((s, w) => s + w.present + w.halfDay / 2, 0),
        overtimeHours: round2(workers.reduce((s, w) => s + w.overtimeHours, 0)),
        wages: round2(workers.reduce((s, w) => s + w.wages, 0)),
      },
    };
  }

  private workerDto(w: {
    id: string;
    version: number;
    name: string;
    phone: string | null;
    trade: string | null;
    dailyWage: { toString(): string };
    overtimeRate: { toString(): string };
    contractor?: { id: string; name: string } | null;
  }) {
    return {
      id: w.id,
      version: w.version,
      name: w.name,
      phone: w.phone,
      trade: w.trade,
      dailyWage: num(w.dailyWage)!,
      overtimeRate: num(w.overtimeRate)!,
      contractor: w.contractor ?? null,
    };
  }

  private async findWorker(member: MemberContext, workerId: string) {
    const w = await this.prisma.worker.findFirst({ where: { id: workerId, companyId: member.companyId, deletedAt: null } });
    if (!w) throw new NotFoundException('Worker not found');
    return w;
  }

  private async assertContractor(member: MemberContext, partyId: string | null) {
    if (!partyId) return;
    const ok = await this.prisma.party.count({ where: { id: partyId, companyId: member.companyId, deletedAt: null, type: 'labour_contractor' } });
    if (!ok) throw new BadRequestException({ message: 'Pick a labour contractor', errors: [{ path: 'partyId', message: 'Pick a labour contractor' }] });
  }
}
