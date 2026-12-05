import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { todoCommentSchema, todoListQuerySchema, todoSchema, todoStatusSchema } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../common/audit.service.js';
import { isoDate } from '../common/assert.js';
import { memberNames, userNames } from '../common/names.js';
import { CurrentMember, hasPermission, RequirePermission, type MemberContext } from '../common/request-context.js';
import { getAccessibleProject } from '../common/project-access.js';
import { AttachmentsService } from '../files/attachments.service.js';
import { NotificationsService } from '../approvals/notifications.service.js';
import type { Prisma } from '../generated/prisma/client.js';

const uuid = { schema: z.uuid() };
type TodoRow = Prisma.TodoGetPayload<{ include: { _count: { select: { comments: true } } } }>;

/** Checks the person can be assigned work on this project (active, and on the project unless they see all). */
export async function assertAssignable(prisma: PrismaService, member: MemberContext, projectId: string, assigneeId: string | null) {
  if (!assigneeId) return;
  const m = await prisma.companyMember.findFirst({
    where: { id: assigneeId, companyId: member.companyId, status: 'active' },
    include: { role: { select: { isAdmin: true } }, projectMembers: { where: { projectId }, select: { id: true } } },
  });
  if (!m || (!m.role.isAdmin && !m.allProjects && !m.projectMembers.length)) {
    throw new BadRequestException({
      message: 'Pick someone on this project',
      errors: [{ path: 'assigneeId', message: 'Pick someone on this project' }],
    });
  }
}

@Controller('companies/:companyId/projects/:projectId/todos')
export class TodosController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly attachments: AttachmentsService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Tells a new assignee about the to-do (not when they assigned it to themselves). */
  private async notifyAssignee(member: MemberContext, projectId: string, todo: { id: string; title: string }, assigneeId: string | null) {
    if (!assigneeId || assigneeId === member.id) return;
    await this.notifications.notify(member.companyId, [assigneeId], {
      type: 'todo_assigned',
      title: `To-do for you: ${todo.title}`,
      link: `/c/${member.companyId}/p/${projectId}/todo?open=${todo.id}`,
    });
  }

  private async toDtos(rows: TodoRow[]) {
    const [assignees, users, files] = await Promise.all([
      memberNames(this.prisma, rows.map((r) => r.assigneeId)),
      userNames(this.prisma, rows.flatMap((r) => [r.createdById, r.completedById])),
      this.attachments.listFor('todo', rows.map((r) => r.id)),
    ]);
    const today = new Date().toISOString().slice(0, 10);
    return rows.map((t) => ({
      id: t.id,
      title: t.title,
      description: t.description,
      priority: t.priority,
      status: t.status,
      dueDate: isoDate(t.dueDate),
      overdue: t.status === 'open' && !!t.dueDate && isoDate(t.dueDate)! < today,
      assignee: t.assigneeId ? { id: t.assigneeId, name: assignees.get(t.assigneeId) ?? 'Removed member' } : null,
      createdByName: t.createdById ? users.get(t.createdById) ?? null : null,
      completedByName: t.completedById ? users.get(t.completedById) ?? null : null,
      completedAt: t.completedAt,
      createdAt: t.createdAt,
      commentCount: t._count.comments,
      attachments: files.get(t.id) ?? [],
    }));
  }

  @Get()
  @RequirePermission('project', 'view')
  async list(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Query({ schema: todoListQuerySchema }) q: z.output<typeof todoListQuerySchema>,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    const rows = await this.prisma.todo.findMany({
      where: {
        companyId: member.companyId,
        projectId,
        deletedAt: null,
        ...(q.status ? { status: q.status } : {}),
        ...(q.mine === '1' ? { assigneeId: member.id } : {}),
      },
      include: { _count: { select: { comments: true } } },
      // Open first, then by due date (no date last), newest first.
      orderBy: [{ status: 'asc' }, { dueDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
      take: 500,
    });
    return this.toDtos(rows);
  }

  @Get(':todoId')
  @RequirePermission('project', 'view')
  async detail(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Param('todoId', uuid) todoId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    const todo = await this.find(member, projectId, todoId);
    const [dto] = await this.toDtos([todo]);
    const comments = await this.prisma.todoComment.findMany({ where: { todoId }, orderBy: { createdAt: 'asc' } });
    const [authors, files] = await Promise.all([
      userNames(this.prisma, comments.map((c) => c.authorId)),
      this.attachments.listFor('todo_comment', comments.map((c) => c.id)),
    ]);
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

  @Post()
  @RequirePermission('project', 'edit')
  async create(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Body({ schema: todoSchema }) body: z.output<typeof todoSchema>,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    await assertAssignable(this.prisma, member, projectId, body.assigneeId);
    const { attachmentIds, ...data } = body;
    const todo = await this.prisma.$transaction(async (tx) => {
      const t = await tx.todo.create({ data: { ...data, companyId: member.companyId, projectId, createdById: member.userId } });
      await this.attachments.claim(attachmentIds, { companyId: member.companyId, projectId, userId: member.userId }, { type: 'todo', id: t.id }, tx);
      return t;
    });
    await this.notifyAssignee(member, projectId, todo, data.assigneeId);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'todo', entityId: todo.id, action: 'create', changes: data });
    return this.detail(member, projectId, todo.id);
  }

  @Patch(':todoId')
  @RequirePermission('project', 'edit')
  async update(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('todoId', uuid) todoId: string,
    @Body({ schema: todoSchema }) body: z.output<typeof todoSchema>,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    const before = await this.find(member, projectId, todoId);
    await assertAssignable(this.prisma, member, projectId, body.assigneeId);
    const { attachmentIds, ...data } = body;
    await this.prisma.$transaction(async (tx) => {
      await tx.todo.update({ where: { id: todoId }, data });
      await this.attachments.claim(attachmentIds, { companyId: member.companyId, projectId, userId: member.userId }, { type: 'todo', id: todoId }, tx);
    });
    if (before.assigneeId !== data.assigneeId) await this.notifyAssignee(member, projectId, { id: todoId, title: data.title }, data.assigneeId);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'todo', entityId: todoId, action: 'update', changes: data });
    return this.detail(member, projectId, todoId);
  }

  /** The assignee may tick off their own to-do even without edit rights. */
  @Patch(':todoId/status')
  @RequirePermission('project', 'view')
  async setStatus(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('todoId', uuid) todoId: string,
    @Body({ schema: todoStatusSchema }) body: z.output<typeof todoStatusSchema>,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    const todo = await this.find(member, projectId, todoId);
    if (!hasPermission(member, 'project', 'edit') && todo.assigneeId !== member.id) {
      throw new ForbiddenException('Only the assignee or someone who can edit the project can change this');
    }
    const done = body.status === 'done';
    await this.prisma.todo.update({
      where: { id: todoId },
      data: { status: body.status, completedAt: done ? new Date() : null, completedById: done ? member.userId : null },
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'todo', entityId: todoId, action: 'status', changes: body });
    return { ok: true };
  }

  @Delete(':todoId')
  @RequirePermission('project', 'view')
  @HttpCode(204)
  async remove(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Param('todoId', uuid) todoId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    const todo = await this.find(member, projectId, todoId);
    if (!hasPermission(member, 'project', 'delete') && todo.createdById !== member.userId) {
      throw new ForbiddenException('Only the creator or someone who can delete in projects can remove this');
    }
    await this.prisma.todo.update({ where: { id: todoId }, data: { deletedAt: new Date() } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'todo', entityId: todoId, action: 'delete' });
  }

  @Post(':todoId/comments')
  @RequirePermission('project', 'view')
  async comment(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('todoId', uuid) todoId: string,
    @Body({ schema: todoCommentSchema }) body: z.output<typeof todoCommentSchema>,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.find(member, projectId, todoId);
    await this.prisma.$transaction(async (tx) => {
      const c = await tx.todoComment.create({ data: { todoId, authorId: member.userId, body: body.body } });
      await this.attachments.claim(body.attachmentIds, { companyId: member.companyId, projectId, userId: member.userId }, { type: 'todo_comment', id: c.id }, tx);
    });
    return this.detail(member, projectId, todoId);
  }

  private async find(member: MemberContext, projectId: string, todoId: string) {
    const todo = await this.prisma.todo.findFirst({
      where: { id: todoId, companyId: member.companyId, projectId, deletedAt: null },
      include: { _count: { select: { comments: true } } },
    });
    if (!todo) throw new NotFoundException('To-do not found');
    return todo;
  }
}
