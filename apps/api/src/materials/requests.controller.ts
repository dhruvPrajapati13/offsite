import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { markOrderedSchema, materialRequestSchema, requestDecisionSchema, requestListQuerySchema } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { CurrentMember, RequirePermission, type MemberContext } from '../common/request-context.js';
import { pageQuery } from '../common/paging.js';
import { getAccessibleProject } from '../common/project-access.js';
import { MaterialRequestsService } from './requests.service.js';

const uuid = { schema: z.uuid() };
const listQuerySchema = requestListQuerySchema.extend(pageQuery.shape);

/** Material requests on a project: raise, list by tab, approve/reject, mark ordered. */
@Controller('companies/:companyId/projects/:projectId/material-requests')
export class MaterialRequestsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly requests: MaterialRequestsService,
  ) {}

  @Get()
  @RequirePermission('project', 'view')
  async list(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Query({ schema: listQuerySchema }) q: z.output<typeof listQuerySchema>, @Res({ passthrough: true }) res: Response) {
    await getAccessibleProject(this.prisma, member, projectId);
    return this.requests.list(member, projectId, q, res);
  }

  @Post()
  @RequirePermission('project', 'edit')
  async create(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Body({ schema: materialRequestSchema }) body: z.output<typeof materialRequestSchema>) {
    await getAccessibleProject(this.prisma, member, projectId);
    return this.requests.create(member, projectId, body);
  }

  @Post('mark-ordered')
  @RequirePermission('project', 'approve')
  @HttpCode(200)
  async markOrdered(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Body({ schema: markOrderedSchema }) body: z.output<typeof markOrderedSchema>) {
    await getAccessibleProject(this.prisma, member, projectId);
    return this.requests.markOrdered(member, projectId, body);
  }

  @Get(':requestId')
  @RequirePermission('project', 'view')
  async detail(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Param('requestId', uuid) requestId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    return this.requests.detail(member, projectId, requestId);
  }

  /** Permission is checked by the service: the rule's approvers, or Project "approve" without a rule. */
  @Post(':requestId/decision')
  @RequirePermission('project', 'view')
  @HttpCode(200)
  async decide(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('requestId', uuid) requestId: string,
    @Body({ schema: requestDecisionSchema }) body: z.output<typeof requestDecisionSchema>,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    return this.requests.decide(member, projectId, requestId, body.decision, body.comment);
  }

  @Delete(':requestId')
  @RequirePermission('project', 'edit')
  @HttpCode(204)
  async remove(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Param('requestId', uuid) requestId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.requests.remove(member, projectId, requestId);
  }
}
