import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { todoCommentSchema, todoListQuerySchema, todoSchema, todoStatusSchema, todoTypeSchema } from '@offsite/shared';
import { CurrentMember, RequirePermission, type MemberContext } from '../common/request-context.js';
import { TodosService } from './todos.service.js';

const uuid = { schema: z.uuid() };
const removeQuery = z.object({ series: z.enum(['1', '0']).optional() });

@Controller('companies/:companyId')
export class TodosController {
  constructor(private readonly todos: TodosService) {}

  @Get('projects/:projectId/todos')
  @RequirePermission('project', 'view')
  list(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Query({ schema: todoListQuerySchema }) q: z.output<typeof todoListQuerySchema>) {
    return this.todos.list(member, projectId, q);
  }

  @Get('projects/:projectId/todos/:todoId')
  @RequirePermission('project', 'view')
  detail(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Param('todoId', uuid) todoId: string) {
    return this.todos.detail(member, projectId, todoId);
  }

  @Post('projects/:projectId/todos')
  @RequirePermission('project', 'edit')
  create(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Body({ schema: todoSchema }) body: z.output<typeof todoSchema>) {
    return this.todos.create(member, projectId, body);
  }

  @Patch('projects/:projectId/todos/:todoId')
  @RequirePermission('project', 'edit')
  update(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('todoId', uuid) todoId: string,
    @Body({ schema: todoSchema }) body: z.output<typeof todoSchema>,
  ) {
    return this.todos.update(member, projectId, todoId, body);
  }

  @Patch('projects/:projectId/todos/:todoId/status')
  @RequirePermission('project', 'view')
  setStatus(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('todoId', uuid) todoId: string,
    @Body({ schema: todoStatusSchema }) body: z.output<typeof todoStatusSchema>,
  ) {
    return this.todos.setStatus(member, projectId, todoId, body.status);
  }

  @Delete('projects/:projectId/todos/:todoId')
  @RequirePermission('project', 'view')
  @HttpCode(204)
  remove(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('todoId', uuid) todoId: string,
    @Query({ schema: removeQuery }) q: z.output<typeof removeQuery>,
  ) {
    return this.todos.remove(member, projectId, todoId, q.series === '1');
  }

  @Post('projects/:projectId/todos/:todoId/comments')
  @RequirePermission('project', 'view')
  comment(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('todoId', uuid) todoId: string,
    @Body({ schema: todoCommentSchema }) body: z.output<typeof todoCommentSchema>,
  ) {
    return this.todos.comment(member, projectId, todoId, body);
  }

  @Get('todo-types')
  @RequirePermission('project', 'view')
  types(@CurrentMember() member: MemberContext) {
    return this.todos.types(member);
  }

  @Post('todo-types')
  @RequirePermission('project', 'edit')
  addType(@CurrentMember() member: MemberContext, @Body({ schema: todoTypeSchema }) body: z.output<typeof todoTypeSchema>) {
    return this.todos.addType(member, body.name);
  }

  @Delete('todo-types/:typeId')
  @RequirePermission('project', 'delete')
  @HttpCode(204)
  removeType(@CurrentMember() member: MemberContext, @Param('typeId', uuid) typeId: string) {
    return this.todos.removeType(member, typeId);
  }
}
