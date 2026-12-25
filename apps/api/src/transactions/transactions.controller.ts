import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Patch, Post, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { costKind, MONEY_OUT_TYPES, round2, SYSTEM_TRANSACTION_TYPES, transactionListQuerySchema, transactionSchema, writeOffSchema } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { nextCursor, page, pageQuery, type PageQuery } from '../common/paging.js';
import { userNames } from '../common/names.js';
import { CurrentMember, hasPermission, RequirePermission, type MemberContext } from '../common/request-context.js';
import { getAccessibleProject } from '../common/project-access.js';
import { isCompanyMoney } from '../common/money.js';
import { ownEntries, seenBy, typeFilter } from '../common/own-transactions.js';
import { ApprovalsService } from '../approvals/approvals.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { TRANSACTION_INCLUDE, TransactionsService, type TransactionBody } from './transactions.service.js';
import { transactionsWorkbook } from './export.js';

const uuid = { schema: z.uuid() };
export const openBillsQuerySchema = z.object({ partyId: z.uuid(), excludePaymentId: z.uuid().optional(), projectId: z.uuid().optional(), type: z.enum(['purchase', 'sales_invoice']).default('purchase') });
const listQuerySchema = transactionListQuerySchema.extend(pageQuery.shape);
type Query = z.output<typeof transactionListQuerySchema>;

/** Salary and salary-advance entries are posted by Payroll and change only there. */
function assertManual(type: string) {
  if ((SYSTEM_TRANSACTION_TYPES as readonly string[]).includes(type)) {
    throw new BadRequestException('Salary entries are managed in Payroll');
  }
}

/** Same filters for the project tab and company Finance. */
export function transactionFilters(member: MemberContext, q: Query): Prisma.TransactionWhereInput {
  return {
    ...(q.type ? typeFilter(member, q.type) : {}),
    ...(q.partyId ? { partyId: q.partyId } : {}),
    ...(q.from || q.to ? { date: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) } } : {}),
  };
}

/** Totals by type over approved entries. */
export async function transactionSummary(prisma: PrismaService, where: Prisma.TransactionWhereInput) {
  const sums = await prisma.transaction.groupBy({ by: ['type', 'otherParty', 'chargedToPartyId'], where: { ...where, approvalStatus: 'approved' }, _sum: { total: true, cgst: true, sgst: true, igst: true } });
  const add = (rows: typeof sums) => round2(rows.reduce((s, r) => s + Number(r._sum.total ?? 0), 0));
  const get = (type: string) => add(sums.filter((s) => s.type === type));
  const gst = (type: string) => {
    return sums.filter((x) => x.type === type).reduce((s, x) => s + Number(x._sum.cgst ?? 0) + Number(x._sum.sgst ?? 0) + Number(x._sum.igst ?? 0), 0);
  };
  const moneyIn = get('payment_in');
  // Petty cash counts when it's given, not again when it's spent.
  const moneyOut = add(sums.filter((s) => MONEY_OUT_TYPES.includes(s.type) && isCompanyMoney(s)));
  return {
    moneyIn,
    moneyOut,
    net: round2(moneyIn - moneyOut),
    // Returns, notes and write-offs are credits against purchases and sales.
    purchases: round2(get('purchase') - get('material_return') - get('debit_note') - get('write_off_payable')),
    sales: round2(get('sales_invoice') - get('credit_note') - get('write_off_receivable')),
    // Payments out to Others are expenses too (see costKind).
    expenses: add(sums.filter((s) => costKind(s) === 'expense')),
    salaries: get('salary'),
    inputGst: round2(gst('purchase') + gst('expense') - gst('material_return') - gst('debit_note')),
    outputGst: round2(gst('sales_invoice') - gst('credit_note')),
  };
}

/**
 * Money on a project. Who sees what:
 * - finance "view": every transaction on projects they can open, plus the totals;
 * - finance "create" without "view" (e.g. site engineers): the entries they made, and money given to them, which
 *   reads as a payment in on their side (see own-transactions).
 * Totals count approved entries only; pending and rejected ones are listed with their status.
 */
@Controller('companies/:companyId/projects/:projectId/transactions')
export class TransactionsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly transactions: TransactionsService,
    private readonly approvals: ApprovalsService,
  ) {}

  private scope(member: MemberContext, projectId: string): Prisma.TransactionWhereInput {
    if (hasPermission(member, 'finance', 'view')) return { companyId: member.companyId, projectId, deletedAt: null };
    if (hasPermission(member, 'finance', 'create')) return { companyId: member.companyId, projectId, deletedAt: null, ...ownEntries(member) };
    throw new ForbiddenException("Your role doesn't allow this action");
  }

  /** What they may change: without finance "view", only what they entered. */
  private editable(member: MemberContext, projectId: string, id: string): Prisma.TransactionWhereInput {
    return { AND: [this.scope(member, projectId), { id }, hasPermission(member, 'finance', 'view') ? {} : { createdById: member.userId }] };
  }

  @Get()
  @RequirePermission('project', 'view')
  async list(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Query({ schema: listQuerySchema }) q: Query & PageQuery, @Res({ passthrough: true }) res: Response) {
    await getAccessibleProject(this.prisma, member, projectId);
    const base = this.scope(member, projectId);
    const found = await this.prisma.transaction.findMany({
      where: { AND: [base, transactionFilters(member, q)] },
      include: TRANSACTION_INCLUDE,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      ...page(q),
    });
    const rows = nextCursor(res, found, q);
    const [names, counts, approvals] = await Promise.all([
      userNames(this.prisma, rows.map((r) => r.createdById)),
      this.attachmentCounts(rows.map((r) => r.id)),
      this.approvals.latestFor('transaction', rows.filter((r) => r.approvalStatus !== 'approved').map((r) => r.id)),
    ]);
    return {
      items: rows.map((r) => ({
        ...this.transactions.toDto(r, names),
        ...seenBy(member, r),
        attachmentCount: counts.get(r.id) ?? 0,
        waitingOn: approvals.get(r.id)?.waitingOn ?? null,
      })),
      // Totals cover the whole project (not just the filtered rows) and only for finance viewers.
      summary: hasPermission(member, 'finance', 'view') ? await transactionSummary(this.prisma, base) : null,
      ownOnly: !hasPermission(member, 'finance', 'view'),
    };
  }

  @Get('export')
  @RequirePermission('finance', 'view')
  async export(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Query({ schema: transactionListQuerySchema }) q: Query,
    @Res({ passthrough: true }) res: Response,
  ) {
    const project = await getAccessibleProject(this.prisma, member, projectId);
    const buffer = await transactionsWorkbook(this.prisma, member.companyId, { AND: [this.scope(member, projectId), transactionFilters(member, q)] });
    const safe = project.name.replace(/[^\w-]+/g, '-').slice(0, 40);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(buffer, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="transactions-${safe}.xlsx"`,
    });
  }

  /** Purchase bills (or sales invoices) of a party with a balance due, for a payment to settle. */
  @Get('open-bills')
  @RequirePermission('finance', 'create')
  async openBills(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Query({ schema: openBillsQuerySchema }) q: z.output<typeof openBillsQuerySchema>,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    return this.transactions.openBills({ companyId: member.companyId, projectId }, q.partyId, q.excludePaymentId, q.type);
  }

  @Get(':transactionId')
  @RequirePermission('project', 'view')
  async detail(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Param('transactionId', uuid) transactionId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    return this.transactions.detail(member, { ...this.scope(member, projectId), id: transactionId });
  }

  @Post()
  @RequirePermission('finance', 'create')
  async create(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Body({ schema: transactionSchema }) body: TransactionBody) {
    await getAccessibleProject(this.prisma, member, projectId);
    const id = await this.transactions.create(member, projectId, body);
    return this.detail(member, projectId, id);
  }

  /** Clears what is left on a bill: rounding, a discount, or a client's bad debt. */
  @Post('write-off')
  @RequirePermission('finance', 'edit')
  async writeOff(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Body({ schema: writeOffSchema }) body: z.output<typeof writeOffSchema>) {
    await getAccessibleProject(this.prisma, member, projectId);
    return this.detail(member, projectId, await this.transactions.writeOff(member, this.scope(member, projectId), body));
  }

  @Patch(':transactionId')
  @RequirePermission('finance', 'edit')
  async update(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('transactionId', uuid) transactionId: string,
    @Body({ schema: transactionSchema }) body: TransactionBody,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    const existing = await this.prisma.transaction.findFirst({ where: this.editable(member, projectId, transactionId) });
    if (!existing) throw new NotFoundException('Transaction not found');
    assertManual(existing.type);
    await this.transactions.assertNotMaterial(existing);
    this.transactions.assertNotBoq(existing);
    await this.transactions.update(member, existing, body);
    return this.detail(member, projectId, transactionId);
  }

  @Delete(':transactionId')
  @RequirePermission('finance', 'delete')
  @HttpCode(204)
  async remove(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Param('transactionId', uuid) transactionId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    const existing = await this.prisma.transaction.findFirst({ where: this.editable(member, projectId, transactionId) });
    if (!existing) throw new NotFoundException('Transaction not found');
    assertManual(existing.type);
    await this.transactions.assertNotMaterial(existing);
    await this.transactions.remove(member, transactionId);
  }

  private async attachmentCounts(ids: string[]) {
    if (!ids.length) return new Map<string, number>();
    const rows = await this.prisma.fileObject.groupBy({
      by: ['ownerId'],
      where: { ownerType: 'transaction', ownerId: { in: ids }, deletedAt: null },
      _count: { _all: true },
    });
    return new Map(rows.map((r) => [r.ownerId!, r._count._all]));
  }
}
