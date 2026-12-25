import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { entryListQuerySchema, receivedSchema, transferInSchema, transferOutSchema, usageSchema } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { CurrentMember, RequirePermission, type MemberContext } from '../common/request-context.js';
import { pageQuery } from '../common/paging.js';
import { getAccessibleProject } from '../common/project-access.js';
import { MaterialEntriesService } from './entries.service.js';

const uuid = { schema: z.uuid() };
const listQuerySchema = entryListQuerySchema.extend(pageQuery.shape);

/** Stock entries on a project (Material tab "+ Create" and Recent Entries). */
@Controller('companies/:companyId/projects/:projectId/material-entries')
export class MaterialEntriesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entries: MaterialEntriesService,
  ) {}

  @Get()
  @RequirePermission('project', 'view')
  async list(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Query({ schema: listQuerySchema }) q: z.output<typeof listQuerySchema>, @Res({ passthrough: true }) res: Response) {
    await getAccessibleProject(this.prisma, member, projectId);
    return this.entries.list(member, projectId, q, res);
  }

  @Get('pending-receive')
  @RequirePermission('project', 'view')
  async pending(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    return this.entries.pendingReceive(member, projectId);
  }

  @Post('received')
  @RequirePermission('project', 'edit')
  async received(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Body({ schema: receivedSchema }) body: z.output<typeof receivedSchema>) {
    await getAccessibleProject(this.prisma, member, projectId);
    const e = await this.entries.received(member, projectId, body);
    return this.entries.detail(member, projectId, e.id);
  }

  @Post('usage')
  @RequirePermission('project', 'edit')
  async usage(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Body({ schema: usageSchema }) body: z.output<typeof usageSchema>) {
    await getAccessibleProject(this.prisma, member, projectId);
    return this.entries.usage(member, projectId, body);
  }

  @Post('transfer-out')
  @RequirePermission('project', 'edit')
  async transferOut(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Body({ schema: transferOutSchema }) body: z.output<typeof transferOutSchema>) {
    await getAccessibleProject(this.prisma, member, projectId);
    return this.entries.transferOut(member, projectId, body);
  }

  @Post(':entryId/transfer-in')
  @RequirePermission('project', 'edit')
  async transferIn(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('entryId', uuid) entryId: string,
    @Body({ schema: transferInSchema }) body: z.output<typeof transferInSchema>,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    return this.entries.transferIn(member, projectId, entryId, body);
  }

  @Get(':entryId')
  @RequirePermission('project', 'view')
  async detail(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Param('entryId', uuid) entryId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    return this.entries.detail(member, projectId, entryId);
  }

  @Delete(':entryId')
  @RequirePermission('project', 'edit')
  @HttpCode(204)
  async remove(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Param('entryId', uuid) entryId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.entries.remove(member, projectId, entryId);
  }
}
