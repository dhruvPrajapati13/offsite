import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { materialBillSchema, materialReturnSchema, materialSaleSchema } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { CurrentMember, RequirePermission, type MemberContext } from '../common/request-context.js';
import { getAccessibleProject } from '../common/project-access.js';
import { assertNotSiteStaff } from '../common/site-staff.js';
import { MaterialBillsService } from './bills.service.js';

const uuid = { schema: z.uuid() };

/** Material purchase bills (from received items or direct), material returns and sales, and unbilled received items. */
@Controller('companies/:companyId/projects/:projectId/material-bills')
export class MaterialBillsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bills: MaterialBillsService,
  ) {}

  @Get('unbilled')
  @RequirePermission('project', 'view')
  async unbilled(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    return this.bills.unbilledVendors(member, projectId);
  }

  @Get('unbilled/:partyId')
  @RequirePermission('project', 'view')
  async unbilledItems(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Param('partyId', uuid) partyId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    return this.bills.unbilledItems(member, projectId, partyId);
  }

  @Post()
  @RequirePermission('finance', 'create')
  async create(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Body({ schema: materialBillSchema }) body: z.output<typeof materialBillSchema>) {
    await getAccessibleProject(this.prisma, member, projectId);
    return this.bills.createBill(member, projectId, body);
  }

  @Post('returns')
  @RequirePermission('finance', 'create')
  async createReturn(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Body({ schema: materialReturnSchema }) body: z.output<typeof materialReturnSchema>) {
    await getAccessibleProject(this.prisma, member, projectId);
    return this.bills.createReturn(member, projectId, body);
  }

  /** Material sold from the project's stock. */
  @Post('sales')
  @RequirePermission('finance', 'create')
  async createSale(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Body({ schema: materialSaleSchema }) body: z.output<typeof materialSaleSchema>) {
    assertNotSiteStaff(member);
    await getAccessibleProject(this.prisma, member, projectId);
    return this.bills.createSale(member, projectId, body);
  }

  @Delete(':transactionId')
  @RequirePermission('finance', 'delete')
  @HttpCode(204)
  async remove(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Param('transactionId', uuid) transactionId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.bills.remove(member, projectId, transactionId);
  }
}
