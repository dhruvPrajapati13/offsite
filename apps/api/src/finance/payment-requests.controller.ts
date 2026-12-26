import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, Post, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { markPaidSchema, paymentRequestSchema } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { CurrentMember, hasPermission, RequirePermission, type MemberContext } from '../common/request-context.js';
import { getAccessibleProject } from '../common/project-access.js';
import { paymentRequestListSchema, PaymentRequestsService, type PaymentRequestListQuery } from './payment-requests.service.js';

const uuid = { schema: z.uuid() };

/** Company Finance: every request on projects the member can open, and the office ones. */
@Controller('companies/:companyId/finance/payment-requests')
@RequirePermission('companyFinance', 'view')
export class PaymentRequestsController {
  constructor(private readonly requests: PaymentRequestsService) {}

  @Get()
  list(@CurrentMember() member: MemberContext, @Query({ schema: paymentRequestListSchema }) q: PaymentRequestListQuery, @Res({ passthrough: true }) res: Response) {
    return this.requests.list(member, q, res);
  }

  @Get(':requestId')
  detail(@CurrentMember() member: MemberContext, @Param('requestId', uuid) requestId: string) {
    return this.requests.detail(member, requestId);
  }

  /** Project requests are raised here too, by anyone who can enter project money. */
  @Post()
  @RequirePermission('finance', 'create')
  create(@CurrentMember() member: MemberContext, @Body({ schema: paymentRequestSchema }) body: z.output<typeof paymentRequestSchema>) {
    return this.requests.create(member, body);
  }

  @Post(':requestId/pay')
  @RequirePermission('companyFinance', 'edit')
  @HttpCode(200)
  pay(@CurrentMember() member: MemberContext, @Param('requestId', uuid) requestId: string, @Body({ schema: markPaidSchema }) body: z.output<typeof markPaidSchema>) {
    return this.requests.pay(member, requestId, body);
  }

  @Delete(':requestId')
  @HttpCode(204)
  remove(@CurrentMember() member: MemberContext, @Param('requestId', uuid) requestId: string) {
    return this.requests.remove(member, requestId);
  }
}

/**
 * One project's requests, on its Transactions page. Project finance "view" sees them all; with only "create"
 * (e.g. Supervisors) a member sees, and can withdraw, the ones they raised.
 */
@Controller('companies/:companyId/projects/:projectId/payment-requests')
@RequirePermission('project', 'view')
export class ProjectPaymentRequestsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly requests: PaymentRequestsService,
  ) {}

  @Get()
  async list(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Query({ schema: paymentRequestListSchema.omit({ projectId: true }) }) q: Omit<PaymentRequestListQuery, 'projectId'>,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.open(member, projectId);
    return this.requests.list(member, { ...q, projectId }, res);
  }

  @Get('export')
  async export(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Query({ schema: paymentRequestListSchema.pick({ status: true, kind: true, partyId: true }) }) q: Pick<PaymentRequestListQuery, 'status' | 'kind' | 'partyId'>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const project = await this.open(member, projectId);
    const buffer = await this.requests.workbook(member, projectId, q);
    const safe = project.name.replace(/[^\w-]+/g, '-').slice(0, 40);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(buffer, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="payment-requests-${safe}.xlsx"`,
    });
  }

  @Get(':requestId')
  async detail(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Param('requestId', uuid) requestId: string) {
    await this.open(member, projectId);
    return this.requests.detail(member, requestId, projectId);
  }

  @Delete(':requestId')
  @HttpCode(204)
  async remove(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Param('requestId', uuid) requestId: string) {
    await this.open(member, projectId);
    await this.requests.remove(member, requestId, projectId);
  }

  private async open(member: MemberContext, projectId: string) {
    const project = await getAccessibleProject(this.prisma, member, projectId);
    if (!hasPermission(member, 'finance', 'view') && !hasPermission(member, 'finance', 'create')) throw new ForbiddenException("Your role doesn't allow this action");
    return project;
  }
}
