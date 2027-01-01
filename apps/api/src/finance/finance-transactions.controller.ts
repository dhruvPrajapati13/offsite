import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Patch, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { billSettlementsSchema, companyTransactionSchema, financeTransactionQuerySchema, NUMBER_PREFIXES, NUMBERED_TYPES, SYSTEM_TRANSACTION_TYPES, writeOffSchema, type TransactionKind, type TransactionType } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { nextCursor, page, pageQuery, type PageQuery } from '../common/paging.js';
import { userNames } from '../common/names.js';
import { nextPaymentNumber } from '../common/numbering.js';
import { CurrentMember, hasPermission, RequirePermission, type MemberContext } from '../common/request-context.js';
import { getAccessibleProject, sectionMember } from '../common/project-access.js';
import { seenBy } from '../common/own-transactions.js';
import { ApprovalsService } from '../approvals/approvals.service.js';
import { TRANSACTION_INCLUDE, TransactionsService } from '../transactions/transactions.service.js';
import { enteredBy, openBillsQuerySchema, transactionFilters, transactionSummary } from '../transactions/transactions.controller.js';
import { transactionsWorkbook } from '../transactions/export.js';
import type { Prisma } from '../generated/prisma/client.js';
import { FinanceService } from './finance.service.js';

const uuid = { schema: z.uuid() };
const listQuerySchema = financeTransactionQuerySchema.extend(pageQuery.shape);
type Query = z.output<typeof financeTransactionQuerySchema>;
type Body = z.output<typeof companyTransactionSchema>;

const isSystem = (type: string) => (SYSTEM_TRANSACTION_TYPES as readonly string[]).includes(type);

/**
 * Every transaction in the company: on projects the member can open, plus office entries (no project).
 * Salary and salary-advance entries are posted by Payroll and can't be edited or deleted here.
 */
@Controller('companies/:companyId/finance/transactions')
@RequirePermission('companyFinance', 'view')
export class FinanceTransactionsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly finance: FinanceService,
    private readonly transactions: TransactionsService,
    private readonly approvals: ApprovalsService,
  ) {}

  private where(member: MemberContext, q: Query): Prisma.TransactionWhereInput {
    return {
      AND: [
        this.finance.transactionScope(member),
        transactionFilters(member, q),
        q.projectId === 'company' ? { projectId: null } : q.projectId ? { projectId: q.projectId } : {},
      ],
    };
  }

  @Get()
  async list(@CurrentMember() member: MemberContext, @Query({ schema: listQuerySchema }) q: Query & PageQuery, @Res({ passthrough: true }) res: Response) {
    const where = this.where(member, q);
    const rows = nextCursor(res, await this.prisma.transaction.findMany({ where, include: TRANSACTION_INCLUDE, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }], ...page(q) }), q);
    const [names, counts, approvals] = await Promise.all([
      userNames(this.prisma, rows.map((r) => r.createdById)),
      this.attachmentCounts(rows.map((r) => r.id)),
      this.approvals.latestFor('transaction', rows.filter((r) => r.approvalStatus !== 'approved').map((r) => r.id)),
    ]);
    const canView = hasPermission(member, 'finance', 'view');
    return {
      items: rows.map((r) => ({ ...this.transactions.toDto(r, names, member), ...seenBy(member, r), attachmentCount: counts.get(r.id) ?? 0, waitingOn: approvals.get(r.id)?.waitingOn ?? null })),
      // Totals of the filtered entries (approved only), for finance viewers.
      summary: canView ? await transactionSummary(this.prisma, where) : null,
      ownOnly: !canView,
    };
  }

  @Get('export')
  async export(@CurrentMember() member: MemberContext, @Query({ schema: financeTransactionQuerySchema }) q: Query, @Res({ passthrough: true }) res: Response) {
    const buffer = await transactionsWorkbook(this.prisma, this.where(member, q));
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(buffer, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: 'attachment; filename="transactions.xlsx"',
    });
  }

  @Get('entered-by')
  enteredBy(@CurrentMember() member: MemberContext) {
    return enteredBy(this.prisma, this.finance.transactionScope(member));
  }

  /** Purchase bills of a party with a balance due or sales invoices (on one project, or any the member can open), for a payment. */
  @Get('open-bills')
  async openBills(@CurrentMember() member: MemberContext, @Query({ schema: openBillsQuerySchema }) q: z.output<typeof openBillsQuerySchema>) {
    const scope = this.finance.transactionScope(member);
    return this.transactions.openBills(q.projectId ? { AND: [scope, { projectId: q.projectId }] } : scope, q.partyId, q.excludePaymentId, q.type);
  }

  /** The number a new payment gets if it's left as suggested. */
  @Get('next-number')
  @RequirePermission('finance', 'create')
  async nextNumber(@CurrentMember() member: MemberContext, @Query({ schema: z.object({ type: z.enum(NUMBERED_TYPES as [TransactionType, ...TransactionType[]]).optional() }) }) q: { type?: TransactionType }) {
    return { number: await nextPaymentNumber(this.prisma, member.companyId, NUMBER_PREFIXES[q.type ?? 'payment_out']) };
  }

  @Get(':transactionId')
  async detail(@CurrentMember() member: MemberContext, @Param('transactionId', uuid) transactionId: string) {
    return this.transactions.detail(member, { AND: [this.finance.transactionScope(member), { id: transactionId }] });
  }

  /** An office entry when projectId is empty, otherwise on a project the member can open. */
  @Post()
  @RequirePermission('companyFinance', 'create')
  async create(@CurrentMember() member: MemberContext, @Body({ schema: companyTransactionSchema }) body: Body) {
    const { projectId, ...rest } = body;
    if (member.projectFinanceOnly) {
      if (!projectId) throw new ForbiddenException('Choose an assigned project');
      sectionMember(member, projectId, 'transaction');
    }
    if (projectId) await getAccessibleProject(this.prisma, member, projectId);
    const id = await this.transactions.create(member, projectId, rest);
    return this.detail(member, id);
  }

  /** The payments and notes that settle a bill, or could. */
  @Get(':transactionId/settlements')
  async settlements(@CurrentMember() member: MemberContext, @Param('transactionId', uuid) transactionId: string) {
    this.assertSeesAll(member);
    return this.transactions.settlementOptions(member, this.finance.transactionScope(member), transactionId);
  }

  @Put(':transactionId/settlements')
  @RequirePermission('companyFinance', 'edit')
  async settle(@CurrentMember() member: MemberContext, @Param('transactionId', uuid) transactionId: string, @Body({ schema: billSettlementsSchema }) body: z.output<typeof billSettlementsSchema>) {
    this.assertSeesAll(member);
    await this.transactions.settleBill(member, this.finance.transactionScope(member), transactionId, body);
    return this.detail(member, transactionId);
  }

  @Post('write-off')
  @RequirePermission('companyFinance', 'edit')
  async writeOff(@CurrentMember() member: MemberContext, @Body({ schema: writeOffSchema }) body: z.output<typeof writeOffSchema>) {
    return this.detail(member, await this.transactions.writeOff(member, this.finance.transactionScope(member), body));
  }

  /** The project of an entry doesn't change on edit. */
  @Patch(':transactionId')
  @RequirePermission('companyFinance', 'edit')
  async update(@CurrentMember() member: MemberContext, @Param('transactionId', uuid) transactionId: string, @Body({ schema: companyTransactionSchema }) body: Body) {
    const existing = await this.findEditable(member, transactionId);
    this.transactions.assertNotBoq(existing);
    const { projectId: _ignored, ...rest } = body;
    await this.transactions.update(member, existing, rest);
    return this.detail(member, transactionId);
  }

  @Delete(':transactionId')
  @RequirePermission('companyFinance', 'delete')
  @HttpCode(204)
  async remove(@CurrentMember() member: MemberContext, @Param('transactionId', uuid) transactionId: string) {
    await this.findEditable(member, transactionId);
    await this.transactions.remove(member, transactionId);
  }

  /** Setting every payment of a bill takes seeing them all. */
  private assertSeesAll(member: MemberContext) {
    if (!hasPermission(member, 'finance', 'view')) throw new ForbiddenException("Your role doesn't allow this action");
  }

  private async findEditable(member: MemberContext, transactionId: string) {
    const existing = await this.prisma.transaction.findFirst({
      // Without finance "view", only what they entered themselves.
      where: { AND: [this.finance.transactionScope(member), { id: transactionId }, hasPermission(member, 'finance', 'view') ? {} : { createdById: member.userId }] },
    });
    if (!existing) throw new NotFoundException('Transaction not found');
    if (isSystem(existing.type as TransactionKind)) throw new BadRequestException('Salary entries are posted by Payroll; change them there');
    await this.transactions.assertNotMaterial(existing);
    return existing;
  }

  private async attachmentCounts(ids: string[]) {
    if (!ids.length) return new Map<string, number>();
    const rows = await this.prisma.fileObject.groupBy({ by: ['ownerId'], where: { ownerType: 'transaction', ownerId: { in: ids }, deletedAt: null }, _count: { _all: true } });
    return new Map(rows.map((r) => [r.ownerId!, r._count._all]));
  }
}
