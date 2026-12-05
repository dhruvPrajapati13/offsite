import { Controller, Get, Param, Query } from '@nestjs/common';
import { z } from 'zod';
import { dashboardQuerySchema } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { CurrentMember, RequirePermission, type MemberContext } from '../common/request-context.js';
import { getAccessibleProject } from '../common/project-access.js';
import { DashboardService } from './dashboard.service.js';

const uuid = { schema: z.uuid() };

@Controller('companies/:companyId')
export class DashboardController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dashboard: DashboardService,
  ) {}

  /** Company dashboard. Filters: date range (default last 6 months), project, branch. */
  @Get('dashboard')
  @RequirePermission('dashboard', 'view')
  company(@CurrentMember() member: MemberContext, @Query({ schema: dashboardQuerySchema }) q: z.output<typeof dashboardQuerySchema>) {
    return this.dashboard.company(member, q);
  }

  /** Project Overview dashboard: financial block for finance viewers, operational block for everyone on the project. */
  @Get('projects/:projectId/dashboard')
  @RequirePermission('project', 'view')
  async project(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string) {
    const project = await getAccessibleProject(this.prisma, member, projectId);
    return this.dashboard.project(member, project);
  }
}
