import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { daysBetween, round2, taskProgressSchema, taskSchema } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { claimVersion } from '../common/unit-of-work.js';
import { WorkflowService } from '../common/workflow.service.js';
import { AuditService } from '../common/audit.service.js';
import { todayDate } from '../common/today.js';
import { isoDate, num } from '../common/assert.js';
import { memberNames, userNames } from '../common/names.js';
import { CurrentMember, hasPermission, RequirePermission, type MemberContext } from '../common/request-context.js';
import { getAccessibleProject } from '../common/project-access.js';
import { AttachmentsService } from '../files/attachments.service.js';
import { NotificationsService } from '../approvals/notifications.service.js';
import { assertAssignable } from '../common/assignable.js';
import type { Prisma } from '../generated/prisma/client.js';

const uuid = { schema: z.uuid() };
type TaskRow = Prisma.TaskGetPayload<object>;
type TaskBody = z.output<typeof taskSchema>;

const fieldError = (path: string, message: string) => new BadRequestException({ message, errors: [{ path, message }] });

const duration = (t: { startDate: Date; endDate: Date }) => Math.max(1, daysBetween(t.startDate, t.endDate) + 1);
const fraction = (t: TaskRow) => Math.min(1, Number(t.doneQty) / Math.max(Number(t.plannedQty), 1e-9));

/**
 * Project progress = duration-weighted average of leaf-task progress. Called after any task change.
 * With no tasks, the project's stored progress is left alone.
 */
export async function recomputeProjectProgress(prisma: Pick<PrismaService, 'task' | 'project'>, projectId: string) {
  const tasks = await prisma.task.findMany({ where: { projectId, deletedAt: null } });
  const parents = new Set(tasks.map((t) => t.parentId).filter(Boolean));
  const leaves = tasks.filter((t) => !parents.has(t.id));
  if (!leaves.length) return;
  const weight = leaves.reduce((s, t) => s + duration(t), 0);
  const done = leaves.reduce((s, t) => s + duration(t) * fraction(t), 0);
  await prisma.project.update({ where: { id: projectId }, data: { progress: round2((done / weight) * 100) } });
}

@Controller('companies/:companyId/projects/:projectId/tasks')
export class TasksController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly workflow: WorkflowService,
    private readonly attachments: AttachmentsService,
    private readonly notifications: NotificationsService,
  ) {}

  private async notifyAssignee(member: MemberContext, projectId: string, name: string, assigneeId: string | null) {
    if (!assigneeId || assigneeId === member.id) return;
    await this.notifications.notify(member.companyId, [assigneeId], {
      type: 'task_assigned',
      title: `Task for you: ${name}`,
      link: `/c/${member.companyId}/p/${projectId}/task`,
    });
  }

  /** Tasks in display order (groups followed by their children) with computed progress and delay. */
  @Get()
  @RequirePermission('project', 'view')
  async list(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    const rows = await this.prisma.task.findMany({
      where: { projectId, companyId: member.companyId, deletedAt: null },
      orderBy: [{ sort: 'asc' }, { startDate: 'asc' }, { createdAt: 'asc' }],
    });
    const names = await memberNames(this.prisma, rows.map((r) => r.assigneeId));
    const byId = new Map(rows.map((r) => [r.id, r]));
    const children = new Map<string, TaskRow[]>();
    for (const r of rows) if (r.parentId) children.set(r.parentId, [...(children.get(r.parentId) ?? []), r]);
    const now = todayDate();

    const view = (t: TaskRow) => {
      const kids = children.get(t.id) ?? [];
      const isGroup = kids.length > 0;
      const start = isGroup ? new Date(Math.min(...kids.map((k) => k.startDate.getTime()))) : t.startDate;
      const end = isGroup ? new Date(Math.max(...kids.map((k) => k.endDate.getTime()))) : t.endDate;
      const progress = isGroup
        ? (kids.reduce((s, k) => s + duration(k) * fraction(k), 0) / kids.reduce((s, k) => s + duration(k), 0)) * 100
        : fraction(t) * 100;
      const pct = round2(progress);
      const delayDays = pct < 100 && now > end ? daysBetween(end, now) : 0;
      const dep = t.dependsOnId ? byId.get(t.dependsOnId) : undefined;
      return {
        id: t.id,
        version: t.version,
        parentId: t.parentId,
        name: t.name,
        isGroup,
        startDate: isoDate(start),
        endDate: isoDate(end),
        durationDays: daysBetween(start, end) + 1,
        unit: t.unit,
        plannedQty: num(t.plannedQty)!,
        doneQty: num(t.doneQty)!,
        progress: pct,
        status: pct >= 100 ? 'completed' : delayDays > 0 ? 'delayed' : pct > 0 ? 'in_progress' : 'not_started',
        delayDays,
        assignee: t.assigneeId ? { id: t.assigneeId, name: names.get(t.assigneeId) ?? 'Removed member' } : null,
        dependsOn: dep ? { id: dep.id, name: dep.name } : null,
        // The task starts before the one it depends on has finished.
        dependencyConflict: !!dep && t.startDate <= dep.endDate,
      };
    };

    const ordered: ReturnType<typeof view>[] = [];
    for (const r of rows.filter((r) => !r.parentId)) {
      ordered.push(view(r));
      for (const c of children.get(r.id) ?? []) ordered.push(view(c));
    }
    const leaves = ordered.filter((t) => !t.isGroup);
    return {
      tasks: ordered,
      summary: {
        total: leaves.length,
        completed: leaves.filter((t) => t.status === 'completed').length,
        inProgress: leaves.filter((t) => t.status === 'in_progress').length,
        delayed: leaves.filter((t) => t.status === 'delayed').length,
        notStarted: leaves.filter((t) => t.status === 'not_started').length,
      },
    };
  }

  @Post()
  @RequirePermission('project', 'edit')
  async create(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Body({ schema: taskSchema }) body: TaskBody) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.validate(member, projectId, body, null);
    const sort = await this.prisma.task.count({ where: { projectId } });
    const task = await this.prisma.task.create({
      data: { ...body, companyId: member.companyId, projectId, sort, createdById: member.userId },
    });
    await recomputeProjectProgress(this.prisma, projectId);
    await this.notifyAssignee(member, projectId, body.name, body.assigneeId);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'task', entityId: task.id, action: 'create', changes: body });
    return { id: task.id };
  }

  @Patch(':taskId')
  @RequirePermission('project', 'edit')
  async update(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('taskId', uuid) taskId: string,
    @Body({ schema: taskSchema }) body: TaskBody,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    const before = await this.find(member, projectId, taskId);
    await this.validate(member, projectId, body, taskId);
    await claimVersion(this.prisma, 'task', taskId);
    await this.prisma.task.update({ where: { id: taskId }, data: body });
    if (before.assigneeId !== body.assigneeId) await this.notifyAssignee(member, projectId, body.name, body.assigneeId);
    await recomputeProjectProgress(this.prisma, projectId);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'task', entityId: taskId, action: 'update', changes: body });
    return { id: taskId };
  }

  @Delete(':taskId')
  @RequirePermission('project', 'delete')
  @HttpCode(204)
  async remove(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Param('taskId', uuid) taskId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.find(member, projectId, taskId);
    const linked = await this.prisma.taskBoqItem.findFirst({ where: { task: { OR: [{ id: taskId }, { parentId: taskId }], deletedAt: null } }, select: { item: { select: { name: true } } } });
    if (linked) throw new BadRequestException(`This task carries out the BOQ item “${linked.item.name}”. Take it off the item first`);
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.task.updateMany({ where: { OR: [{ id: taskId }, { parentId: taskId }] }, data: { deletedAt: now } }),
      this.prisma.task.updateMany({ where: { dependsOnId: taskId }, data: { dependsOnId: null } }),
    ]);
    await recomputeProjectProgress(this.prisma, projectId);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'task', entityId: taskId, action: 'delete' });
  }

  @Get(':taskId/progress')
  @RequirePermission('project', 'view')
  async progress(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Param('taskId', uuid) taskId: string) {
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

  @Post(':taskId/progress')
  @RequirePermission('project', 'edit')
  async addProgress(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('taskId', uuid) taskId: string,
    @Body({ schema: taskProgressSchema }) body: z.output<typeof taskProgressSchema>,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    const task = await this.find(member, projectId, taskId);
    if (await this.prisma.task.count({ where: { parentId: taskId, deletedAt: null } })) {
      throw new BadRequestException('Record progress on the sub-tasks of a group');
    }
    if (body.date > todayDate()) throw fieldError('date', 'Progress can’t be recorded for a future date');
    await this.workflow.assertDate(member, body.date);
    const left = round2(Number(task.plannedQty) - Number(task.doneQty));
    if (body.quantity > left && (await this.workflow.controls(member.companyId)).progressAbovePlan === 'block') {
      throw fieldError('quantity', `Only ${Math.max(0, left)} ${task.unit} of the plan is left`);
    }
    await this.prisma.$transaction(async (tx) => {
      const entry = await tx.taskProgress.create({
        data: { taskId, date: body.date, quantity: body.quantity, note: body.note, createdById: member.userId },
      });
      await tx.task.update({ where: { id: taskId }, data: { doneQty: { increment: body.quantity } } });
      await this.attachments.claim(body.attachmentIds, { companyId: member.companyId, projectId, userId: member.userId }, { type: 'task_progress', id: entry.id }, tx);
      await recomputeProjectProgress(tx, projectId);
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'task', entityId: taskId, action: 'progress', changes: body });
    return { ok: true };
  }

  @Delete(':taskId/progress/:entryId')
  @RequirePermission('project', 'view')
  @HttpCode(204)
  async removeProgress(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('taskId', uuid) taskId: string,
    @Param('entryId', uuid) entryId: string,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.find(member, projectId, taskId);
    const entry = await this.prisma.taskProgress.findFirst({ where: { id: entryId, taskId } });
    if (!entry) throw new NotFoundException('Entry not found');
    if (!hasPermission(member, 'project', 'delete') && entry.createdById !== member.userId) {
      throw new ForbiddenException('Only the person who recorded this can remove it');
    }
    await this.workflow.assertDate(member, entry.date);
    await this.prisma.$transaction(async (tx) => {
      await tx.taskProgress.delete({ where: { id: entryId } });
      await tx.task.update({ where: { id: taskId }, data: { doneQty: { decrement: entry.quantity } } });
      await this.attachments.removeFor('task_progress', [entryId], tx);
      await recomputeProjectProgress(tx, projectId);
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'task', entityId: taskId, action: 'progress_delete', changes: { entryId } });
  }

  private async find(member: MemberContext, projectId: string, taskId: string) {
    const task = await this.prisma.task.findFirst({ where: { id: taskId, projectId, companyId: member.companyId, deletedAt: null } });
    if (!task) throw new NotFoundException('Task not found');
    return task;
  }

  /** Groups are one level deep; dependencies stay within the project and never loop. */
  private async validate(member: MemberContext, projectId: string, body: TaskBody, selfId: string | null) {
    await assertAssignable(this.prisma, member, projectId, body.assigneeId);
    if (body.parentId) {
      if (body.parentId === selfId) throw fieldError('parentId', 'A task can’t be its own group');
      const parent = await this.prisma.task.findFirst({ where: { id: body.parentId, projectId, deletedAt: null } });
      if (!parent) throw fieldError('parentId', 'Pick a group from this project');
      if (parent.parentId) throw fieldError('parentId', 'Sub-tasks can’t have their own sub-tasks');
      if (Number(parent.doneQty) > 0) throw fieldError('parentId', 'That task already has progress recorded, so it can’t become a group');
      if (selfId && (await this.prisma.task.count({ where: { parentId: selfId, deletedAt: null } }))) {
        throw fieldError('parentId', 'This task has sub-tasks, so it can’t go inside another group');
      }
    }
    if (body.dependsOnId) {
      if (body.dependsOnId === selfId) throw fieldError('dependsOnId', 'A task can’t depend on itself');
      let cursor: string | null = body.dependsOnId;
      for (let hops = 0; cursor && hops < 500; hops++) {
        const dep: { id: string; dependsOnId: string | null } | null = await this.prisma.task.findFirst({
          where: { id: cursor, projectId, deletedAt: null },
          select: { id: true, dependsOnId: true },
        });
        if (!dep) {
          if (cursor === body.dependsOnId) throw fieldError('dependsOnId', 'Pick a task from this project');
          break;
        }
        if (selfId && dep.dependsOnId === selfId) throw fieldError('dependsOnId', 'That would make the tasks depend on each other in a loop');
        cursor = dep.dependsOnId;
      }
    }
  }
}
