import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { z } from 'zod';
import { addDaysIso, dayDate, isoDay, latestRepeat, nextRepeat, type RepeatRule, type todoCommentSchema, type todoListQuerySchema, type todoSchema } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../common/audit.service.js';
import { isoDate } from '../common/assert.js';
import { assertAssignable } from '../common/assignable.js';
import { memberNames, userNames } from '../common/names.js';
import { hasPermission, type MemberContext } from '../common/request-context.js';
import { getAccessibleProject } from '../common/project-access.js';
import { todayIso } from '../common/today.js';
import { claimVersion } from '../common/unit-of-work.js';
import { AttachmentsService } from '../files/attachments.service.js';
import { NotificationsService } from '../approvals/notifications.service.js';
import type { Prisma } from '../generated/prisma/client.js';

type Body = z.output<typeof todoSchema>;
const INCLUDE = {
  _count: { select: { comments: true } },
  task: { select: { id: true, name: true, deletedAt: true } },
  type: { select: { id: true, name: true } },
  series: true,
} satisfies Prisma.TodoInclude;
type Row = Prisma.TodoGetPayload<{ include: typeof INCLUDE }>;

const fieldError = (path: string, message: string) => new BadRequestException({ message, errors: [{ path, message }] });
const rule = (s: { kind: string; days: number[]; until: Date }): RepeatRule => ({ kind: s.kind as RepeatRule['kind'], days: s.days, until: isoDay(s.until) });

/** A private to-do exists only for its creator and its assignee, whatever anyone else's role. */
const visibleTo = (m: MemberContext): Prisma.TodoWhereInput => ({ OR: [{ isPrivate: false }, { createdById: m.userId }, { assigneeId: m.id }] });

@Injectable()
export class TodosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly attachments: AttachmentsService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(member: MemberContext, projectId: string, q: z.output<typeof todoListQuerySchema>) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.makeRepeats(member.companyId, projectId);
    const rows = await this.prisma.todo.findMany({
      where: {
        projectId,
        deletedAt: null,
        ...(q.status ? { status: q.status } : {}),
        ...(q.taskId ? { taskId: q.taskId } : {}),
        AND: [visibleTo(member), ...(q.mine === '1' ? [{ OR: [{ assigneeId: member.id }, { isPrivate: true, createdById: member.userId }] }] : [])],
      },
      include: INCLUDE,
      // Open first, then by due date (no date last), newest first.
      orderBy: [{ status: 'asc' }, { dueDate: { sort: 'asc', nulls: 'last' } }, { dueTime: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
      take: 500,
    });
    return this.toDtos(member, rows);
  }

  async detail(member: MemberContext, projectId: string, todoId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    const [dto] = await this.toDtos(member, [await this.find(member, projectId, todoId)]);
    const comments = await this.prisma.todoComment.findMany({ where: { todoId }, orderBy: { createdAt: 'asc' } });
    const [authors, files] = await Promise.all([userNames(this.prisma, comments.map((c) => c.authorId)), this.attachments.listFor('todo_comment', comments.map((c) => c.id))]);
    return {
      ...dto,
      comments: comments.map((c) => ({
        id: c.id,
        body: c.body,
        authorName: authors.get(c.authorId) ?? 'Unknown',
        isMine: c.authorId === member.userId,
        createdAt: c.createdAt,
        attachments: files.get(c.id) ?? [],
      })),
    };
  }

  async create(member: MemberContext, projectId: string, body: Body) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.validate(member, projectId, body);
    const { attachmentIds, repeat, ...data } = body;
    const series = repeat ? await this.prisma.todoSeries.create({ data: { kind: repeat.kind, days: repeat.days, until: dayDate(repeat.until), lastDue: body.dueDate! } }) : null;
    const todo = await this.prisma.todo.create({ data: { ...data, companyId: member.companyId, projectId, createdById: member.userId, seriesId: series?.id ?? null } });
    await this.attachments.claim(attachmentIds, { companyId: member.companyId, projectId, userId: member.userId }, { type: 'todo', id: todo.id });
    await this.notifyAssignee(member, projectId, todo, body.assigneeId);
    await this.log(member, todo, 'create', { ...data, repeat });
    return this.detail(member, projectId, todo.id);
  }

  async update(member: MemberContext, projectId: string, todoId: string, body: Body) {
    await getAccessibleProject(this.prisma, member, projectId);
    const before = await this.find(member, projectId, todoId);
    if (body.isPrivate !== before.isPrivate && before.createdById !== member.userId) throw fieldError('isPrivate', 'Only the person who added it can change who sees it');
    await this.validate(member, projectId, body);
    await claimVersion(this.prisma, 'todo', todoId);
    const { attachmentIds, repeat, ...data } = body;
    let seriesId = before.seriesId;
    if (seriesId && body.dueDate && (await this.prisma.todo.count({ where: { seriesId, dueDate: body.dueDate, id: { not: todoId } } }))) throw fieldError('dueDate', 'This repeats, and there is already one for that day');
    if (repeat && !(before.series && !before.series.stoppedAt)) {
      seriesId = (await this.prisma.todoSeries.create({ data: { kind: repeat.kind, days: repeat.days, until: dayDate(repeat.until), lastDue: body.dueDate! } })).id;
    } else if (repeat) {
      await this.prisma.todoSeries.update({ where: { id: seriesId! }, data: { kind: repeat.kind, days: repeat.days, until: dayDate(repeat.until), ...(body.dueDate! > before.series!.lastDue ? { lastDue: body.dueDate! } : {}) } });
    } else if (seriesId) {
      await this.prisma.todoSeries.update({ where: { id: seriesId }, data: { stoppedAt: before.series!.stoppedAt ?? new Date() } });
    }
    const todo = await this.prisma.todo.update({ where: { id: todoId }, data: { ...data, seriesId } });
    await this.attachments.claim(attachmentIds, { companyId: member.companyId, projectId, userId: member.userId }, { type: 'todo', id: todoId });
    if (before.assigneeId !== body.assigneeId) await this.notifyAssignee(member, projectId, todo, body.assigneeId);
    await this.log(member, { id: todoId, isPrivate: before.isPrivate || todo.isPrivate }, 'update', { ...data, repeat });
    return this.detailOrNull(member, projectId, todoId);
  }

  /** The assignee and the creator may tick off a to-do even without edit rights. */
  async setStatus(member: MemberContext, projectId: string, todoId: string, status: 'open' | 'done') {
    await getAccessibleProject(this.prisma, member, projectId);
    const todo = await this.find(member, projectId, todoId);
    if (!this.canToggle(member, todo)) throw new ForbiddenException('Only the assignee or someone who can edit the project can change this');
    const done = status === 'done';
    await this.prisma.todo.update({ where: { id: todoId }, data: { status, completedAt: done ? new Date() : null, completedById: done ? member.userId : null } });
    await this.log(member, todo, 'status', { status });
    return { ok: true };
  }

  /** Deletes one to-do; with `series`, the later repeats stop too. */
  async remove(member: MemberContext, projectId: string, todoId: string, series: boolean) {
    await getAccessibleProject(this.prisma, member, projectId);
    const todo = await this.find(member, projectId, todoId);
    if (!this.canDelete(member, todo)) throw new ForbiddenException('Only the person who added it or someone who can delete in projects can remove this');
    if (series && todo.series && !todo.series.stoppedAt) await this.prisma.todoSeries.update({ where: { id: todo.series.id }, data: { stoppedAt: new Date() } });
    await this.prisma.todo.update({ where: { id: todoId }, data: { deletedAt: new Date() } });
    await this.log(member, todo, 'delete');
  }

  async comment(member: MemberContext, projectId: string, todoId: string, body: z.output<typeof todoCommentSchema>) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.find(member, projectId, todoId);
    const c = await this.prisma.todoComment.create({ data: { todoId, authorId: member.userId, body: body.body } });
    await this.attachments.claim(body.attachmentIds, { companyId: member.companyId, projectId, userId: member.userId }, { type: 'todo_comment', id: c.id });
    return this.detail(member, projectId, todoId);
  }

  // ---------- Types ----------

  types(member: MemberContext) {
    return this.prisma.todoType.findMany({ where: { companyId: member.companyId }, orderBy: { name: 'asc' }, select: { id: true, name: true } });
  }
  async addType(member: MemberContext, name: string) {
    if (await this.prisma.todoType.count({ where: { companyId: member.companyId, name: { equals: name, mode: 'insensitive' } } })) throw fieldError('name', 'There is already a type with this name');
    const t = await this.prisma.todoType.create({ data: { companyId: member.companyId, name } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'todoType', entityId: t.id, action: 'create', changes: { name } });
    return { id: t.id, name: t.name };
  }
  async removeType(member: MemberContext, id: string) {
    const t = await this.prisma.todoType.findFirst({ where: { id, companyId: member.companyId } });
    if (!t) throw new NotFoundException('Type not found');
    await this.prisma.todoType.delete({ where: { id } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'todoType', entityId: id, action: 'delete', changes: { name: t.name } });
  }

  // ---------- Repeats ----------

  /**
   * Makes the repeats whose day has come. Runs when a list is opened, so there is no background job. After days with
   * nobody opening the list only the latest one is made, not a pile of missed ones. It copies the last one made.
   */
  private async makeRepeats(companyId: string, projectId: string) {
    const today = todayIso();
    const due = await this.prisma.todoSeries.findMany({ where: { stoppedAt: null, lastDue: { lt: dayDate(today) }, todos: { some: { projectId } } } });
    for (const s of due) {
      const day = latestRepeat(rule(s), addDaysIso(isoDay(s.lastDue), 1), today);
      if (!day) continue;
      await this.prisma.$transaction(async (tx) => {
        // Only one of two people opening the list at once gets to make it.
        const { count } = await tx.todoSeries.updateMany({ where: { id: s.id, lastDue: s.lastDue, stoppedAt: null }, data: { lastDue: dayDate(day) } });
        if (!count) return;
        const last = await tx.todo.findFirstOrThrow({ where: { seriesId: s.id }, orderBy: { dueDate: { sort: 'desc', nulls: 'last' } } });
        const { title, description, assigneeId, taskId, typeId, dueTime, priority, isPrivate, createdById } = last;
        const made = await tx.todo.create({ data: { companyId, projectId, title, description, assigneeId, taskId, typeId, dueTime, priority, isPrivate, createdById, seriesId: s.id, dueDate: dayDate(day) } });
        if (assigneeId) await tx.notification.create({ data: { companyId, memberId: assigneeId, ...assignedNote(companyId, projectId, made) } });
      });
    }
  }

  // ---------- Helpers ----------

  private canToggle(m: MemberContext, t: Row) {
    return hasPermission(m, 'project', 'edit') || t.assigneeId === m.id || t.createdById === m.userId;
  }
  private canDelete(m: MemberContext, t: Row) {
    return hasPermission(m, 'project', 'delete') || t.createdById === m.userId;
  }

  private async toDtos(member: MemberContext, rows: Row[]) {
    const [assignees, users, files] = await Promise.all([
      memberNames(this.prisma, rows.map((r) => r.assigneeId)),
      userNames(this.prisma, rows.flatMap((r) => [r.createdById, r.completedById])),
      this.attachments.listFor('todo', rows.map((r) => r.id)),
    ]);
    const today = todayIso();
    return rows.map((t) => {
      const repeat = t.series && !t.series.stoppedAt ? rule(t.series) : null;
      return {
        id: t.id,
        version: t.version,
        title: t.title,
        description: t.description,
        priority: t.priority,
        status: t.status,
        isPrivate: t.isPrivate,
        dueDate: isoDate(t.dueDate),
        dueTime: t.dueTime,
        overdue: t.status === 'open' && !!t.dueDate && isoDay(t.dueDate) < today,
        type: t.type,
        task: t.task && !t.task.deletedAt ? { id: t.task.id, name: t.task.name } : null,
        repeat,
        nextDue: repeat ? nextRepeat(repeat, addDaysIso(isoDay(t.series!.lastDue), 1)) : null,
        assignee: t.assigneeId ? { id: t.assigneeId, name: assignees.get(t.assigneeId) ?? 'Removed member' } : null,
        createdByName: users.get(t.createdById) ?? null,
        isMine: t.createdById === member.userId,
        completedByName: t.completedById ? users.get(t.completedById) ?? null : null,
        completedAt: t.completedAt,
        createdAt: t.createdAt,
        commentCount: t._count.comments,
        attachments: files.get(t.id) ?? [],
        canToggle: this.canToggle(member, t),
        canDelete: this.canDelete(member, t),
      };
    });
  }

  private async validate(member: MemberContext, projectId: string, body: Body) {
    await assertAssignable(this.prisma, member, projectId, body.assigneeId);
    if (body.taskId && !(await this.prisma.task.count({ where: { id: body.taskId, projectId, deletedAt: null } }))) throw fieldError('taskId', 'Pick a task of this project');
    if (body.typeId && !(await this.prisma.todoType.count({ where: { id: body.typeId, companyId: member.companyId } }))) throw fieldError('typeId', 'Pick a type');
  }

  private async notifyAssignee(member: MemberContext, projectId: string, todo: { id: string; title: string }, assigneeId: string | null) {
    if (!assigneeId || assigneeId === member.id) return;
    await this.notifications.notify(member.companyId, [assigneeId], assignedNote(member.companyId, projectId, todo));
  }

  /** What a private to-do says stays out of the activity log, which Admins read. */
  private log(member: MemberContext, todo: { id: string; isPrivate: boolean }, action: string, changes?: unknown) {
    return this.audit.log({
      companyId: member.companyId, userId: member.userId, entity: 'todo', action,
      ...(todo.isPrivate ? { changes: { private: true } } : { entityId: todo.id, changes }),
    });
  }

  private async find(member: MemberContext, projectId: string, todoId: string): Promise<Row> {
    const todo = await this.prisma.todo.findFirst({ where: { id: todoId, companyId: member.companyId, projectId, deletedAt: null, AND: visibleTo(member) }, include: INCLUDE });
    if (!todo) throw new NotFoundException('To-do not found');
    return todo;
  }
  /** Handing a private to-do to someone else can take it out of the editor's own sight. */
  private async detailOrNull(member: MemberContext, projectId: string, todoId: string) {
    const seen = await this.prisma.todo.count({ where: { id: todoId, AND: visibleTo(member) } });
    return seen ? this.detail(member, projectId, todoId) : null;
  }
}

const assignedNote = (companyId: string, projectId: string, todo: { id: string; title: string }) => ({
  type: 'todo_assigned',
  title: `To-do for you: ${todo.title}`,
  link: `/c/${companyId}/p/${projectId}/todo?open=${todo.id}`,
});
