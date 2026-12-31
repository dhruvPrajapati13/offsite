import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { proformaListQuerySchema, proformaSchema, requiredDate, type ProformaBody } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { getAccessibleProject } from '../common/project-access.js';
import { CurrentMember, hasPermission, RequirePermission, type MemberContext } from '../common/request-context.js';
import { assertNotSiteStaff } from '../common/site-staff.js';
import { ProformasService } from './proformas.service.js';

const uuid = { schema: z.uuid() };
const dateBody = z.object({ date: requiredDate });
const companyListSchema = proformaListQuerySchema.extend({ projectId: z.uuid().optional() });

/** A project's proforma invoices, on its Transactions page. Those made from a BOQ are entered and changed in the BOQ. */
@Controller('companies/:companyId/projects/:projectId/proformas')
@RequirePermission('project', 'view')
export class ProformasController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly proformas: ProformasService,
  ) {}

  @Get()
  async list(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Query({ schema: proformaListQuerySchema }) q: z.output<typeof proformaListQuerySchema>) {
    await getAccessibleProject(this.prisma, m, projectId);
    return this.proformas.list(m, { ...q, projectId });
  }

  @Get(':id')
  async detail(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('id', uuid) id: string) {
    await getAccessibleProject(this.prisma, m, projectId);
    return this.proformas.detail(m, projectId, id);
  }

  @Post()
  @RequirePermission('finance', 'create')
  async create(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Body({ schema: proformaSchema }) body: ProformaBody) {
    assertNotSiteStaff(m);
    await getAccessibleProject(this.prisma, m, projectId);
    return this.proformas.detail(m, projectId, await this.proformas.save(m, projectId, body));
  }

  @Patch(':id')
  @RequirePermission('finance', 'create')
  async update(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('id', uuid) id: string, @Body({ schema: proformaSchema }) body: ProformaBody) {
    assertNotSiteStaff(m);
    await getAccessibleProject(this.prisma, m, projectId);
    return this.proformas.detail(m, projectId, await this.proformas.save(m, projectId, body, id));
  }

  @Post(':id/convert')
  @RequirePermission('finance', 'create')
  async convert(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('id', uuid) id: string, @Body({ schema: dateBody }) body: z.output<typeof dateBody>) {
    assertNotSiteStaff(m);
    await getAccessibleProject(this.prisma, m, projectId);
    return { invoiceId: await this.proformas.convert(m, projectId, id, body.date) };
  }

  @Post(':id/cancel')
  @RequirePermission('finance', 'create')
  @HttpCode(200)
  async cancel(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('id', uuid) id: string) {
    await getAccessibleProject(this.prisma, m, projectId);
    await this.proformas.cancel(m, projectId, id);
    return { ok: true };
  }

  @Delete(':id')
  @RequirePermission('finance', 'create')
  @HttpCode(204)
  async remove(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('id', uuid) id: string) {
    await getAccessibleProject(this.prisma, m, projectId);
    await this.proformas.remove(m, projectId, id);
  }
}

/** Every proforma on projects the member can open, for company Finance. */
@Controller('companies/:companyId/finance/proformas')
@RequirePermission('companyFinance', 'view')
export class CompanyProformasController {
  constructor(private readonly proformas: ProformasService) {}

  @Get()
  list(@CurrentMember() m: MemberContext, @Query({ schema: companyListSchema }) q: z.output<typeof companyListSchema>) {
    if (!hasPermission(m, 'finance', 'view') && !hasPermission(m, 'finance', 'create')) throw new ForbiddenException("Your role doesn't allow this action");
    return this.proformas.list(m, q);
  }
}
