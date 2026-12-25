import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { baselineSchema, delayLogSchema, replanSchema, taskProgressSchema, taskResourcesSchema, taskSchema, taskStatusSchema } from '@offsite/shared';
import { CurrentMember, RequirePermission, type MemberContext } from '../common/request-context.js';
import { TasksService } from './tasks.service.js';

const uuid = { schema: z.uuid() };

@Controller('companies/:companyId/projects/:projectId/tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  @RequirePermission('project', 'view')
  list(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string) {
    return this.tasks.list(member, projectId);
  }

  @Post()
  @RequirePermission('project', 'edit')
  create(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Body({ schema: taskSchema }) body: z.output<typeof taskSchema>) {
    return this.tasks.create(member, projectId, body);
  }

  // Baselines and replanning (before ":taskId").
  @Get('baselines')
  @RequirePermission('project', 'view')
  baselines(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string) {
    return this.tasks.baselines(member, projectId);
  }

  @Post('baselines')
  @RequirePermission('project', 'edit')
  addBaseline(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Body({ schema: baselineSchema }) body: z.output<typeof baselineSchema>) {
    return this.tasks.addBaseline(member, projectId, body.name);
  }

  @Post('baselines/:baselineId/primary')
  @RequirePermission('project', 'edit')
  makePrimary(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Param('baselineId', uuid) id: string) {
    return this.tasks.makePrimary(member, projectId, id);
  }

  @Delete('baselines/:baselineId')
  @RequirePermission('project', 'delete')
  @HttpCode(204)
  removeBaseline(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Param('baselineId', uuid) id: string) {
    return this.tasks.removeBaseline(member, projectId, id);
  }

  @Post('replan/preview')
  @RequirePermission('project', 'edit')
  @HttpCode(200)
  previewReplan(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Body({ schema: replanSchema }) body: z.output<typeof replanSchema>) {
    return this.tasks.previewReplan(member, projectId, body);
  }

  @Post('replan')
  @RequirePermission('project', 'edit')
  applyReplan(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Body({ schema: replanSchema }) body: z.output<typeof replanSchema>) {
    return this.tasks.applyReplan(member, projectId, body);
  }

  @Get(':taskId')
  @RequirePermission('project', 'view')
  detail(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Param('taskId', uuid) taskId: string) {
    return this.tasks.detail(member, projectId, taskId);
  }

  @Patch(':taskId')
  @RequirePermission('project', 'edit')
  update(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('taskId', uuid) taskId: string,
    @Body({ schema: taskSchema }) body: z.output<typeof taskSchema>,
  ) {
    return this.tasks.update(member, projectId, taskId, body);
  }

  @Delete(':taskId')
  @RequirePermission('project', 'delete')
  @HttpCode(204)
  remove(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Param('taskId', uuid) taskId: string) {
    return this.tasks.remove(member, projectId, taskId);
  }

  @Post(':taskId/status')
  @RequirePermission('project', 'edit')
  @HttpCode(200)
  setStatus(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('taskId', uuid) taskId: string,
    @Body({ schema: taskStatusSchema }) body: z.output<typeof taskStatusSchema>,
  ) {
    return this.tasks.setStatus(member, projectId, taskId, body);
  }

  @Put(':taskId/resources')
  @RequirePermission('project', 'edit')
  setResources(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('taskId', uuid) taskId: string,
    @Body({ schema: taskResourcesSchema }) body: z.output<typeof taskResourcesSchema>,
  ) {
    return this.tasks.setResources(member, projectId, taskId, body);
  }

  @Post(':taskId/delays')
  @RequirePermission('project', 'edit')
  addDelay(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('taskId', uuid) taskId: string,
    @Body({ schema: delayLogSchema }) body: z.output<typeof delayLogSchema>,
  ) {
    return this.tasks.addDelay(member, projectId, taskId, body);
  }

  @Delete(':taskId/delays/:delayId')
  @RequirePermission('project', 'view')
  @HttpCode(204)
  removeDelay(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Param('taskId', uuid) taskId: string, @Param('delayId', uuid) delayId: string) {
    return this.tasks.removeDelay(member, projectId, taskId, delayId);
  }

  @Get(':taskId/progress')
  @RequirePermission('project', 'view')
  progress(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Param('taskId', uuid) taskId: string) {
    return this.tasks.progress(member, projectId, taskId);
  }

  @Post(':taskId/progress')
  @RequirePermission('project', 'edit')
  addProgress(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('taskId', uuid) taskId: string,
    @Body({ schema: taskProgressSchema }) body: z.output<typeof taskProgressSchema>,
  ) {
    return this.tasks.addProgress(member, projectId, taskId, body);
  }

  @Delete(':taskId/progress/:entryId')
  @RequirePermission('project', 'view')
  @HttpCode(204)
  removeProgress(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Param('taskId', uuid) taskId: string, @Param('entryId', uuid) entryId: string) {
    return this.tasks.removeProgress(member, projectId, taskId, entryId);
  }
}
