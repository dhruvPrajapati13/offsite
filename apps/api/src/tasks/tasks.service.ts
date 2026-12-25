import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { z } from 'zod';
import {
  countTasks, dayDate, daysBetween, earliestStart, forecastEnd, hasLoop, inTreeOrder, isoDay, MAX_TASK_LEVELS, OPEN_TASK_STATUSES, replan, resourceUse, rollUpTasks, round2, taskDuration,
  taskFraction, workingDuration,
  type delayLogSchema, type PlanTask, type replanSchema, type TaskLink, type taskProgressSchema, type taskResourcesSchema, type TaskRollup, type taskSchema, type taskStatusSchema, type TreeTask,
} from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { claimVersion } from '../common/unit-of-work.js';
import { lockKey } from '../common/locks.js';
import { WorkflowService } from '../common/workflow.service.js';
import { AuditService } from '../common/audit.service.js';
import { todayDate, todayIso } from '../common/today.js';
import { isoDate, num } from '../common/assert.js';
import { memberNames, userNames } from '../common/names.js';
import { hasPermission, type MemberContext } from '../common/request-context.js';
import { getAccessibleProject } from '../common/project-access.js';
import { AttachmentsService } from '../files/attachments.service.js';
import { NotificationsService } from '../approvals/notifications.service.js';
import { assertAssignable } from '../common/assignable.js';
import { loadCalendar } from '../team/calendar.js';
import type { Prisma } from '../generated/prisma/client.js';

type TaskRow = Prisma.TaskGetPayload<object>;
type TaskBody = z.output<typeof taskSchema>;
type Db = Pick<PrismaService, 'task' | 'project'>;

const fieldError = (path: string, message: string) => new BadRequestException({ message, errors: [{ path, message }] });
const showDay = (d: Date) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d);
/** Far enough ahead for any schedule. */
const FAR = '2100-01-01';

export const treeTask = (t: Pick<TaskRow, 'id' | 'parentId' | 'startDate' | 'endDate' | 'plannedQty' | 'doneQty' | 'status' | 'actualStart' | 'actualEnd'>): TreeTask => ({ ...t, plannedQty: Number(t.plannedQty), doneQty: Number(t.doneQty) });
const planTask = (t: TaskRow): PlanTask => ({ id: t.id, parentId: t.parentId, startDate: isoDay(t.startDate), endDate: isoDay(t.endDate), status: t.status, actualStart: isoDate(t.actualStart), actualEnd: isoDate(t.actualEnd) });

/**
 * Project progress = duration-weighted average of the tasks that hold work, cancelled ones left out. Called after any
 * task change. With no tasks, the project's stored progress is left alone.
 */
export async function recomputeProjectProgress(prisma: Db, projectId: string) {
  const tasks = (await prisma.task.findMany({ where: { projectId, deletedAt: null } })).map(treeTask);
  if (!tasks.length) return;
  const parents = new Set(tasks.map((t) => t.parentId).filter(Boolean));
  const leaves = tasks.filter((t) => !parents.has(t.id) && t.status !== 'cancelled');
  const weight = leaves.reduce((s, t) => s + taskDuration(t), 0);
  const done = leaves.reduce((s, t) => s + taskDuration(t) * taskFraction(t), 0);
  await prisma.project.update({ where: { id: projectId }, data: { progress: weight ? round2((done / weight) * 100) : 0 } });
}

@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly workflow: WorkflowService,
    private readonly attachments: AttachmentsService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------- Reading ----------

  /** Every task of a project in tree order, with its links, dates, progress, status, forecast and baseline. */
  async list(member: MemberContext, projectId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    const rows = await this.rows(projectId);
    const today = todayIso();
    const [names, links, baseline, calendar, todos, delays] = await Promise.all([
      memberNames(this.prisma, rows.map((r) => r.assigneeId)),
      this.links(projectId),
      this.prisma.taskBaseline.findFirst({ where: { projectId, isPrimary: true }, include: { items: true } }),
      this.calendar(member.companyId, rows),
      this.prisma.todo.groupBy({ by: ['taskId'], where: { projectId, deletedAt: null, status: 'open', taskId: { not: null }, isPrivate: false }, _count: { _all: true } }),
      this.prisma.taskDelay.groupBy({ by: ['taskId'], where: { task: { projectId, deletedAt: null }, kind: 'delay' }, _sum: { days: true } }),
    ]);
    const rolled = rollUpTasks(rows.map(treeTask), today);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const base = new Map(baseline?.items.map((i) => [i.taskId, i]));
    const waits = new Map<string, TaskLink[]>();
    for (const l of links) waits.set(l.taskId, [...(waits.get(l.taskId) ?? []), l]);
    const todoCount = new Map(todos.map((t) => [t.taskId, t._count._all]));
    const delayDays = new Map(delays.map((d) => [d.taskId, d._sum.days ?? 0]));

    const view = (t: TaskRow) => {
      const r = rolled.get(t.id)!;
      const own = waits.get(t.id) ?? [];
      const live = own.filter((l) => rolled.get(l.dependsOnId)!.status !== 'cancelled');
      const earliest = live.map((l) => earliestStart(l, rolled.get(l.dependsOnId)!, calendar)).sort().at(-1) ?? null;
      const b = base.get(t.id);
      const expectedEnd = r.actualEnd ?? (r.delayDays > 0 ? today : r.endDate);
      return {
        id: t.id,
        version: t.version,
        parentId: t.parentId,
        name: t.name,
        ...r,
        durationDays: daysBetween(dayDate(r.startDate), dayDate(r.endDate)) + 1,
        workingDays: workingDuration(r.startDate, r.endDate, calendar),
        unit: t.unit,
        plannedQty: num(t.plannedQty)!,
        doneQty: num(t.doneQty)!,
        /** Everything planned is done, but nobody has marked it completed. */
        readyToComplete: !r.isGroup && r.progress >= 100 && OPEN_TASK_STATUSES.includes(r.status),
        forecastEnd: r.isGroup ? null : forecastEnd(r, today, calendar),
        assignee: t.assigneeId ? { id: t.assigneeId, name: names.get(t.assigneeId) ?? 'Removed member' } : null,
        dependencies: own.map((l) => ({ taskId: l.dependsOnId, name: byId.get(l.dependsOnId)!.name, type: l.type, offsetDays: l.offsetDays })),
        /** First day its links allow, and whether it is planned (not started yet) before that. */
        earliestStart: earliest,
        dependencyConflict: !!earliest && !r.actualStart && r.status !== 'cancelled' && r.startDate < earliest,
        /** Days later (or, when negative, earlier) than the primary baseline. */
        baseline: b && r.status !== 'cancelled' ? { startDate: isoDay(b.startDate), endDate: isoDay(b.endDate), slipDays: daysBetween(b.endDate, dayDate(expectedEnd)) } : null,
        openTodos: todoCount.get(t.id) ?? 0,
        loggedDelayDays: delayDays.get(t.id) ?? 0,
      };
    };
    return {
      tasks: inTreeOrder(rows).map(view),
      summary: countTasks(rolled.values()),
      baseline: baseline ? { id: baseline.id, name: baseline.name, createdAt: baseline.createdAt } : null,
      calendar: { weekOffDays: calendar.weekOffDays, holidays: [...calendar.holidays.keys()] },
    };
  }

  /** What a task needs and used, its delays, BOQ items, and what waits for it. */
  async detail(member: MemberContext, projectId: string, taskId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.find(member, projectId, taskId);
    const [rows, resources, used, days, delays, items, next] = await Promise.all([
      this.rows(projectId),
      this.prisma.taskResource.findMany({ where: { taskId }, orderBy: { sort: 'asc' }, include: { material: { select: { name: true, unit: true } } } }),
      this.prisma.materialEntryLine.findMany({
        where: { entry: { taskId, type: 'used', deletedAt: null } },
        select: { materialId: true, quantity: true, material: { select: { name: true, unit: true } } },
      }),
      this.prisma.attendance.findMany({ where: { taskId, status: { not: 'absent' } }, select: { status: true, worker: { select: { trade: true } } } }),
      this.prisma.taskDelay.findMany({ where: { taskId }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] }),
      hasPermission(member, 'boq', 'view') ? this.prisma.taskBoqItem.findMany({ where: { taskId }, include: { item: { select: { name: true, unit: true } } } }) : [],
      this.prisma.taskDependency.findMany({ where: { dependsOnId: taskId, task: { deletedAt: null } }, include: { task: { select: { name: true } } } }),
    ]);
    const progress = rollUpTasks(rows.map(treeTask), todayIso()).get(taskId)!.progress;

    const materials = new Map<string, { name: string; unit: string; quantity: number }>();
    for (const u of used) {
      const m = materials.get(u.materialId) ?? { ...u.material, quantity: 0 };
      m.quantity += Number(u.quantity);
      materials.set(u.materialId, m);
    }
    const trade = (t: string | null) => t?.trim().toLowerCase() || '';
    const planned = new Set(resources.filter((r) => r.kind === 'labour' && r.trade).map((r) => trade(r.trade)));
    const manDays = (match: (t: string) => boolean) => days.filter((d) => match(trade(d.worker.trade))).reduce((s, d) => s + (d.status === 'half_day' ? 0.5 : 1), 0);

    const lines = resources.map((r) => {
      const actual = r.kind === 'material' ? materials.get(r.materialId!)?.quantity ?? 0 : r.trade ? manDays((t) => t === trade(r.trade)) : manDays((t) => !planned.has(t));
      return {
        id: r.id as string | null,
        kind: r.kind,
        materialId: r.materialId,
        trade: r.trade,
        name: r.kind === 'material' ? r.material!.name : r.trade ?? 'Labour',
        unit: r.kind === 'material' ? r.material!.unit : 'man-days',
        ...resourceUse(Number(r.quantity), progress, round2(actual * 10) / 10),
      };
    });
    // Used on the task without being planned.
    for (const [materialId, m] of materials) {
      if (!resources.some((r) => r.materialId === materialId)) lines.push({ id: null, kind: 'material', materialId, trade: null, name: m.name, unit: m.unit, ...resourceUse(0, progress, m.quantity) });
    }
    if (!resources.some((r) => r.kind === 'labour' && !r.trade)) {
      const rest = manDays((t) => !planned.has(t));
      if (rest) lines.push({ id: null, kind: 'labour', materialId: null, trade: null, name: planned.size ? 'Other labour' : 'Labour', unit: 'man-days', ...resourceUse(0, progress, rest) });
    }

    const [names, files] = await Promise.all([userNames(this.prisma, delays.map((d) => d.createdById)), this.attachments.listFor('task_delay', delays.map((d) => d.id))]);
    return {
      resources: lines,
      delays: delays.map((d) => ({
        id: d.id,
        kind: d.kind,
        category: d.category,
        date: isoDate(d.date),
        days: d.days,
        reason: d.reason,
        createdByName: names.get(d.createdById) ?? 'Unknown',
        isMine: d.createdById === member.userId,
        attachments: files.get(d.id) ?? [],
      })),
      boqItems: items.map((i) => ({ id: i.boqItemId, name: i.item.name, quantity: Number(i.quantity), unit: i.item.unit })),
      waitedOnBy: next.map((n) => ({ taskId: n.taskId, name: n.task.name, type: n.type, offsetDays: n.offsetDays })),
    };
  }

  // ---------- Tasks ----------

  async create(member: MemberContext, projectId: string, body: TaskBody) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.lock(projectId);
    await this.validate(member, projectId, body, null);
    const { dependencies, ...data } = body;
    const sort = await this.prisma.task.count({ where: { projectId } });
    const task = await this.prisma.task.create({
      data: { ...data, companyId: member.companyId, projectId, sort, createdById: member.userId, waitsFor: { create: dependencies.map(({ taskId, ...d }) => ({ ...d, dependsOnId: taskId })) } },
    });
    await recomputeProjectProgress(this.prisma, projectId);
    await this.notifyAssignee(member, projectId, task.id, body.name, body.assigneeId);
    await this.log(member, task.id, 'create', body);
    return { id: task.id };
  }

  async update(member: MemberContext, projectId: string, taskId: string, body: TaskBody) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.lock(projectId);
    const before = await this.find(member, projectId, taskId);
    await this.validate(member, projectId, body, taskId);
    await claimVersion(this.prisma, 'task', taskId);
    const { dependencies, ...data } = body;
    // More was planned after it was completed: there is work left again.
    const reopened = before.status === 'completed' && Number(before.doneQty) < body.plannedQty;
    await this.prisma.taskDependency.deleteMany({ where: { taskId } });
    await this.prisma.task.update({
      where: { id: taskId },
      data: { ...data, ...(reopened ? { status: 'ongoing', actualEnd: null } : {}), waitsFor: { create: dependencies.map(({ taskId: id, ...d }) => ({ ...d, dependsOnId: id })) } },
    });
    if (before.assigneeId !== body.assigneeId) await this.notifyAssignee(member, projectId, taskId, body.name, body.assigneeId);
    await recomputeProjectProgress(this.prisma, projectId);
    await this.log(member, taskId, 'update', body);
    return { id: taskId };
  }

  async remove(member: MemberContext, projectId: string, taskId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.lock(projectId);
    await this.find(member, projectId, taskId);
    const ids = under(await this.rows(projectId), taskId);
    const linked = await this.prisma.taskBoqItem.findFirst({ where: { taskId: { in: ids } }, select: { item: { select: { name: true } } } });
    if (linked) throw new BadRequestException(`This task carries out the BOQ item “${linked.item.name}”. Take it off the item first`);
    await this.prisma.taskDependency.deleteMany({ where: { OR: [{ taskId: { in: ids } }, { dependsOnId: { in: ids } }] } });
    await this.prisma.task.updateMany({ where: { id: { in: ids } }, data: { deletedAt: new Date() } });
    await recomputeProjectProgress(this.prisma, projectId);
    await this.log(member, taskId, 'delete');
  }

  /** Moves a task to another status, with the actual dates that go with it. */
  async setStatus(member: MemberContext, projectId: string, taskId: string, body: z.output<typeof taskStatusSchema>) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.lock(projectId);
    const task = await this.find(member, projectId, taskId);
    await this.assertNotGroup(taskId, 'A group’s status comes from its tasks');
    if (body.status === task.status && !body.date) throw fieldError('status', 'The task already has this status');
    if (body.date && body.date > todayDate()) throw fieldError('date', 'Can’t be in the future');
    const span = await this.prisma.taskProgress.aggregate({ where: { taskId }, _min: { date: true }, _max: { date: true } });
    const data: Prisma.TaskUpdateInput = { status: body.status };

    if (body.status === 'not_started') {
      if (Number(task.doneQty) > 0) throw fieldError('status', 'Progress is recorded on this task. Remove those entries first');
      data.actualStart = null;
      data.actualEnd = null;
    } else if (body.status === 'ongoing') {
      const start = body.date ?? task.actualStart;
      if (!start) throw fieldError('date', 'Pick the day work started');
      if (span._min.date && start > span._min.date) throw fieldError('date', `Progress is recorded from ${showDay(span._min.date)}`);
      if (body.date) await this.workflow.assertDate(member, body.date);
      data.actualStart = start;
      data.actualEnd = null;
    } else if (body.status === 'completed') {
      const left = Math.round((Number(task.plannedQty) - Number(task.doneQty)) * 1000) / 1000;
      if (left > 0) throw fieldError('status', `${left} ${task.unit} of the plan is left. Record it as progress, or lower the planned quantity`);
      if (!body.date) throw fieldError('date', 'Pick the day work finished');
      const start = task.actualStart ?? span._min.date ?? body.date;
      if (body.date < start) throw fieldError('date', `Work started on ${showDay(start)}`);
      if (span._max.date && body.date < span._max.date) throw fieldError('date', `Progress is recorded up to ${showDay(span._max.date)}`);
      await this.workflow.assertDate(member, body.date);
      data.actualStart = start;
      data.actualEnd = body.date;
    } else {
      data.actualEnd = null;
    }
    await claimVersion(this.prisma, 'task', taskId);
    await this.prisma.task.update({ where: { id: taskId }, data });
    if (body.status === 'needs_revision' && task.assigneeId && task.assigneeId !== member.id) {
      await this.notifications.notify(member.companyId, [task.assigneeId], { type: 'task_revision', title: `Needs revision: ${task.name}`, body: body.comment, link: taskLink(member, projectId, taskId) });
    }
    await recomputeProjectProgress(this.prisma, projectId);
    await this.log(member, taskId, 'status', body);
    return { id: taskId };
  }

  // ---------- Progress ----------

  async progress(member: MemberContext, projectId: string, taskId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.find(member, projectId, taskId);
    const entries = await this.prisma.taskProgress.findMany({ where: { taskId }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] });
    const [names, files] = await Promise.all([
      userNames(this.prisma, entries.map((e) => e.createdById)),
      this.attachments.listFor('task_progress', entries.map((e) => e.id)),
    ]);
    return entries.map((e) => ({
      id: e.id,
      date: isoDate(e.date),
      quantity: num(e.quantity)!,
      note: e.note,
      createdByName: names.get(e.createdById) ?? 'Unknown',
      isMine: e.createdById === member.userId,
      createdAt: e.createdAt,
      attachments: files.get(e.id) ?? [],
    }));
  }

  /** Records work done. The first entry starts the task; reaching the plan only makes it ready to be completed. */
  async addProgress(member: MemberContext, projectId: string, taskId: string, body: z.output<typeof taskProgressSchema>) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.lock(projectId);
    const task = await this.find(member, projectId, taskId);
    await this.assertNotGroup(taskId, 'Record progress on the sub-tasks of a group');
    if (!OPEN_TASK_STATUSES.includes(task.status)) {
      const why = { on_hold: 'on hold', cancelled: 'cancelled', completed: 'completed' }[task.status as 'on_hold' | 'cancelled' | 'completed'];
      throw new BadRequestException(`This task is ${why}. Change it to Ongoing before recording progress`);
    }
    if (body.date > todayDate()) throw fieldError('date', 'Progress can’t be recorded for a future date');
    await this.workflow.assertDate(member, body.date);
    const left = Math.round((Number(task.plannedQty) - Number(task.doneQty)) * 1000) / 1000;
    if (body.quantity > left && (await this.workflow.controls(member.companyId)).progressAbovePlan === 'block') {
      throw fieldError('quantity', `Only ${Math.max(0, left)} ${task.unit} of the plan is left`);
    }
    const entry = await this.prisma.taskProgress.create({ data: { taskId, date: body.date, quantity: body.quantity, note: body.note, createdById: member.userId } });
    await this.prisma.task.update({
      where: { id: taskId },
      data: {
        doneQty: { increment: body.quantity },
        ...(task.status === 'not_started' ? { status: 'ongoing' } : {}),
        ...(!task.actualStart || body.date < task.actualStart ? { actualStart: body.date } : {}),
      },
    });
    await this.attachments.claim(body.attachmentIds, { companyId: member.companyId, projectId, userId: member.userId }, { type: 'task_progress', id: entry.id });
    await recomputeProjectProgress(this.prisma, projectId);
    await this.log(member, taskId, 'progress', body);
    return { ok: true, readyToComplete: body.quantity >= left };
  }

  async removeProgress(member: MemberContext, projectId: string, taskId: string, entryId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.lock(projectId);
    const task = await this.find(member, projectId, taskId);
    const entry = await this.prisma.taskProgress.findFirst({ where: { id: entryId, taskId } });
    if (!entry) throw new NotFoundException('Entry not found');
    if (!hasPermission(member, 'project', 'delete') && entry.createdById !== member.userId) throw new ForbiddenException('Only the person who recorded this can remove it');
    await this.workflow.assertDate(member, entry.date);
    await this.prisma.taskProgress.delete({ where: { id: entryId } });
    const left = Number(task.doneQty) - Number(entry.quantity);
    await this.prisma.task.update({
      where: { id: taskId },
      data: { doneQty: { decrement: entry.quantity }, ...(task.status === 'completed' && left < Number(task.plannedQty) ? { status: 'ongoing', actualEnd: null } : {}) },
    });
    await this.attachments.removeFor('task_progress', [entryId]);
    await recomputeProjectProgress(this.prisma, projectId);
    await this.log(member, taskId, 'progress_delete', { entryId });
  }

  // ---------- Resources and delays ----------

  async setResources(member: MemberContext, projectId: string, taskId: string, body: z.output<typeof taskResourcesSchema>) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.find(member, projectId, taskId);
    await this.assertNotGroup(taskId, 'Plan resources on the sub-tasks of a group');
    const keys = body.resources.map((r) => (r.kind === 'material' ? r.materialId : `labour:${r.trade?.toLowerCase() ?? ''}`));
    const twice = keys.findIndex((k, i) => keys.indexOf(k) !== i);
    if (twice >= 0) throw fieldError(`resources.${twice}.${body.resources[twice].kind === 'material' ? 'materialId' : 'trade'}`, 'Already in the list');
    const ids = body.resources.filter((r) => r.kind === 'material').map((r) => r.materialId!);
    if ((await this.prisma.material.count({ where: { id: { in: ids }, companyId: member.companyId, deletedAt: null } })) !== ids.length) throw fieldError('resources', 'Pick materials of this company');
    await this.prisma.taskResource.deleteMany({ where: { taskId } });
    await this.prisma.taskResource.createMany({
      data: body.resources.map((r, sort) => ({ taskId, kind: r.kind, quantity: r.quantity, sort, materialId: r.kind === 'material' ? r.materialId : null, trade: r.kind === 'labour' ? r.trade : null })),
    });
    await this.log(member, taskId, 'resources', { resources: body.resources.length });
    return this.detail(member, projectId, taskId);
  }

  async addDelay(member: MemberContext, projectId: string, taskId: string, body: z.output<typeof delayLogSchema>) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.find(member, projectId, taskId);
    if (body.date > todayDate()) throw fieldError('date', 'Can’t be in the future');
    await this.workflow.assertDate(member, body.date);
    const { attachmentIds, ...data } = body;
    const delay = await this.prisma.taskDelay.create({ data: { ...data, taskId, createdById: member.userId } });
    await this.attachments.claim(attachmentIds, { companyId: member.companyId, projectId, userId: member.userId }, { type: 'task_delay', id: delay.id });
    await this.log(member, taskId, 'delay', data);
    return this.detail(member, projectId, taskId);
  }

  async removeDelay(member: MemberContext, projectId: string, taskId: string, delayId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.find(member, projectId, taskId);
    const delay = await this.prisma.taskDelay.findFirst({ where: { id: delayId, taskId } });
    if (!delay) throw new NotFoundException('Entry not found');
    if (!hasPermission(member, 'project', 'delete') && delay.createdById !== member.userId) throw new ForbiddenException('Only the person who recorded this can remove it');
    await this.workflow.assertDate(member, delay.date);
    await this.prisma.taskDelay.delete({ where: { id: delayId } });
    await this.attachments.removeFor('task_delay', [delayId]);
    await this.log(member, taskId, 'delay_delete', { reason: delay.reason });
  }

  // ---------- Baselines and replanning ----------

  async baselines(member: MemberContext, projectId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    const rows = await this.prisma.taskBaseline.findMany({ where: { projectId }, orderBy: { createdAt: 'desc' }, include: { _count: { select: { items: true } } } });
    const names = await userNames(this.prisma, rows.map((r) => r.createdById));
    return rows.map((r) => ({ id: r.id, name: r.name, isPrimary: r.isPrimary, createdAt: r.createdAt, createdByName: r.createdById ? names.get(r.createdById) ?? null : null, tasks: r._count.items }));
  }

  async addBaseline(member: MemberContext, projectId: string, name: string | null) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.lock(projectId);
    const id = await this.saveBaseline(member, projectId, name ?? `Baseline, ${showDay(todayDate())}`);
    return { id };
  }

  async makePrimary(member: MemberContext, projectId: string, baselineId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.lock(projectId);
    const b = await this.findBaseline(projectId, baselineId);
    await this.prisma.taskBaseline.updateMany({ where: { projectId, isPrimary: true }, data: { isPrimary: false } });
    await this.prisma.taskBaseline.update({ where: { id: baselineId }, data: { isPrimary: true } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'baseline', entityId: baselineId, action: 'primary', changes: { name: b.name } });
    return { id: baselineId };
  }

  async removeBaseline(member: MemberContext, projectId: string, baselineId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.lock(projectId);
    const b = await this.findBaseline(projectId, baselineId);
    await this.prisma.taskBaseline.delete({ where: { id: baselineId } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'baseline', entityId: baselineId, action: 'delete', changes: { name: b.name } });
  }

  async previewReplan(member: MemberContext, projectId: string, body: z.output<typeof replanSchema>) {
    await getAccessibleProject(this.prisma, member, projectId);
    const { rows, changes, end } = await this.planned(member, projectId, body);
    const byId = new Map(rows.map((r) => [r.id, r]));
    return {
      changes: inTreeOrder(rows).flatMap((r) => {
        const c = changes.find((x) => x.id === r.id);
        return c ? [{ ...c, name: r.name, group: r.parentId ? byId.get(r.parentId)?.name ?? null : null }] : [];
      }),
      projectEnd: end,
    };
  }

  /** Applies a replan. The dates must be the ones the person saw in the preview. */
  async applyReplan(member: MemberContext, projectId: string, body: z.output<typeof replanSchema>) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.lock(projectId);
    const { changes } = await this.planned(member, projectId, body);
    if (body.expected) {
      const seen = new Map(body.expected.map((e) => [e.id, `${e.startDate} ${e.endDate}`]));
      if (seen.size !== changes.length || changes.some((c) => seen.get(c.id) !== `${c.to.startDate} ${c.to.endDate}`)) {
        throw new ConflictException({ statusCode: 409, code: 'STALE', message: 'The schedule changed since this preview. Check the new preview, then apply it.' });
      }
    }
    if (body.saveBaseline) await this.saveBaseline(member, projectId, `Replan, ${showDay(todayDate())}`);
    for (const c of changes) {
      await this.prisma.task.update({ where: { id: c.id }, data: { startDate: dayDate(c.to.startDate), endDate: dayDate(c.to.endDate), version: { increment: 1 } } });
      await this.log(member, c.id, 'replan');
    }
    // Durations weigh the progress, so moving dates can change it.
    await recomputeProjectProgress(this.prisma, projectId);
    await this.audit.log({
      companyId: member.companyId, userId: member.userId, entity: 'project', entityId: projectId, action: 'replan',
      changes: { tasksMoved: changes.length, savedBaseline: body.saveBaseline, usedActualDates: body.pushActuals, followedLinks: body.byDependencies },
    });
    return { moved: changes.length };
  }

  private async planned(member: MemberContext, projectId: string, steps: { pushActuals: boolean; byDependencies: boolean }) {
    const rows = await this.rows(projectId);
    const links = await this.links(projectId);
    if (steps.byDependencies && hasLoop(rows, links)) throw new BadRequestException('Some tasks wait for each other in a loop. Remove one of those links first');
    const calendar = await this.calendar(member.companyId, rows);
    const changes = replan(rows.map(planTask), links, calendar, todayIso(), steps);
    const moved = new Map(changes.map((c) => [c.id, c.to]));
    const last = (after: boolean) => {
      const at = rollUpTasks(rows.map((r) => ({ ...treeTask(r), ...(after && moved.has(r.id) ? { startDate: dayDate(moved.get(r.id)!.startDate), endDate: dayDate(moved.get(r.id)!.endDate) } : {}) })), todayIso());
      return [...at.values()].filter((r) => r.status !== 'cancelled').map((r) => r.endDate).sort().at(-1) ?? null;
    };
    return { rows, changes, end: { from: last(false), to: last(true) } };
  }

  private async saveBaseline(member: MemberContext, projectId: string, name: string) {
    const rows = await this.rows(projectId);
    if (!rows.length) throw new BadRequestException('Add tasks before saving a baseline');
    const rolled: Map<string, TaskRollup> = rollUpTasks(rows.map(treeTask), todayIso());
    await this.prisma.taskBaseline.updateMany({ where: { projectId, isPrimary: true }, data: { isPrimary: false } });
    const b = await this.prisma.taskBaseline.create({
      data: {
        companyId: member.companyId, projectId, name, createdById: member.userId,
        items: { createMany: { data: rows.map((r) => ({ taskId: r.id, startDate: dayDate(rolled.get(r.id)!.startDate), endDate: dayDate(rolled.get(r.id)!.endDate) })) } },
      },
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'baseline', entityId: b.id, action: 'create', changes: { name } });
    return b.id;
  }

  // ---------- Helpers ----------

  /** One change to a project's tasks at a time: links, groups and dates are checked against each other. */
  private lock(projectId: string) {
    return lockKey(this.prisma, `tasks:${projectId}`);
  }
  private rows(projectId: string) {
    return this.prisma.task.findMany({ where: { projectId, deletedAt: null }, orderBy: [{ sort: 'asc' }, { startDate: 'asc' }, { createdAt: 'asc' }] });
  }
  private links(projectId: string): Promise<TaskLink[]> {
    return this.prisma.taskDependency.findMany({
      where: { task: { projectId, deletedAt: null }, dependsOn: { deletedAt: null } },
      select: { taskId: true, dependsOnId: true, type: true, offsetDays: true },
    });
  }
  private calendar(companyId: string, rows: { startDate: Date; actualStart: Date | null }[]) {
    const days = rows.flatMap((r) => [r.startDate, r.actualStart]).filter((d): d is Date => !!d);
    const first = days.length ? isoDay(new Date(Math.min(...days.map((d) => d.getTime())))) : todayIso();
    return loadCalendar(this.prisma, companyId, first < todayIso() ? first : todayIso(), FAR);
  }
  private async log(member: MemberContext, taskId: string, action: string, changes?: unknown) {
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'task', entityId: taskId, action, changes });
  }
  private async notifyAssignee(member: MemberContext, projectId: string, taskId: string, name: string, assigneeId: string | null) {
    if (!assigneeId || assigneeId === member.id) return;
    await this.notifications.notify(member.companyId, [assigneeId], { type: 'task_assigned', title: `Task for you: ${name}`, link: taskLink(member, projectId, taskId) });
  }
  private async assertNotGroup(taskId: string, message: string) {
    if (await this.prisma.task.count({ where: { parentId: taskId, deletedAt: null } })) throw new BadRequestException(message);
  }
  private async find(member: MemberContext, projectId: string, taskId: string) {
    const task = await this.prisma.task.findFirst({ where: { id: taskId, projectId, companyId: member.companyId, deletedAt: null } });
    if (!task) throw new NotFoundException('Task not found');
    return task;
  }
  private async findBaseline(projectId: string, id: string) {
    const b = await this.prisma.taskBaseline.findFirst({ where: { id, projectId } });
    if (!b) throw new NotFoundException('Baseline not found');
    return b;
  }

  /** Groups go at most MAX_TASK_LEVELS deep; links stay within the project and never go round in a loop. */
  private async validate(member: MemberContext, projectId: string, body: TaskBody, selfId: string | null) {
    await assertAssignable(this.prisma, member, projectId, body.assigneeId);
    const rows = await this.rows(projectId);
    const byId = new Map(rows.map((r) => [r.id, r]));
    if (body.parentId) {
      const parent = byId.get(body.parentId);
      if (!parent) throw fieldError('parentId', 'Pick a group from this project');
      const inside = selfId ? under(rows, selfId) : [];
      if (inside.includes(parent.id)) throw fieldError('parentId', 'A task can’t go inside itself');
      if (Number(parent.doneQty) > 0) throw fieldError('parentId', 'That task already has progress recorded, so it can’t become a group');
      if (parent.status === 'cancelled' && !rows.some((r) => r.parentId === parent.id)) throw fieldError('parentId', 'That task is cancelled');
      const level = (id: string): number => (byId.get(id)?.parentId ? 1 + level(byId.get(id)!.parentId!) : 1);
      const below = selfId ? Math.max(...inside.map(level)) - level(selfId) : 0;
      if (level(parent.id) + 1 + below > MAX_TASK_LEVELS) throw fieldError('parentId', `Tasks can go ${MAX_TASK_LEVELS} levels deep at most`);
    }
    body.dependencies.forEach((d, i) => {
      if (d.taskId === selfId) throw fieldError(`dependencies.${i}.taskId`, 'A task can’t wait for itself');
      if (!byId.has(d.taskId)) throw fieldError(`dependencies.${i}.taskId`, 'Pick a task from this project');
    });
    const self = selfId ?? 'new';
    const links = [...(await this.links(projectId)).filter((l) => l.taskId !== self), ...body.dependencies.map((d) => ({ ...d, taskId: self, dependsOnId: d.taskId }))];
    const tree = [...rows.filter((r) => r.id !== self), { id: self, parentId: body.parentId }];
    if (hasLoop(tree, links)) {
      const before = rows.length && hasLoop(rows, await this.links(projectId));
      if (!before) throw fieldError(body.dependencies.length ? 'dependencies' : 'parentId', 'That would make the tasks wait for each other in a loop');
    }
  }
}

const taskLink = (member: MemberContext, projectId: string, taskId: string) => `/c/${member.companyId}/p/${projectId}/task?open=${taskId}`;

/** A task and everything inside it. */
function under(rows: { id: string; parentId: string | null }[], id: string): string[] {
  return [id, ...rows.filter((r) => r.parentId === id).flatMap((r) => under(rows, r.id))];
}
