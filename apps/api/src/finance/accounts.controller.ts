import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Patch, Post, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import {
  accountSchema,
  dateRangeQuerySchema,
  MONEY_IN_TYPES,
  MONEY_OUT_TYPES,
  partyDisplayName,
  round2,
  transferSchema,
  type TransactionKind,
} from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { claimVersion } from '../common/unit-of-work.js';
import { AuditService } from '../common/audit.service.js';
import { entryLabel, LABEL_ITEMS, POSTED } from '../common/money.js';
import { isoDate, num } from '../common/assert.js';
import { userNames } from '../common/names.js';
import { CurrentMember, RequirePermission, type MemberContext } from '../common/request-context.js';
import { financeRestriction } from '../common/project-access.js';
import { FinanceService } from './finance.service.js';
import { statementWorkbook } from './account-export.js';

const uuid = { schema: z.uuid() };
type AccountBody = z.output<typeof accountSchema>;

/** Bank and cash accounts, their balances and statements, and transfers between them. */
@Controller('companies/:companyId/finance')
@RequirePermission('companyFinance', 'view')
export class AccountsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly finance: FinanceService,
    private readonly audit: AuditService,
  ) {}

  /** Accounts with their balances, for people who can open company Finance. */
  @Get('accounts')
  async list(@CurrentMember() member: MemberContext) {
    const rows = await this.prisma.account.findMany({ where: { companyId: member.companyId, deletedAt: null }, orderBy: [{ type: 'asc' }, { name: 'asc' }] });
    const moves = await this.finance.movements(member, { accountIds: rows.map((r) => r.id) });
    return rows.filter((a) => !member.projectFinanceOnly || moves.has(a.id)).map((a) => {
      const m = moves.get(a.id);
      const openingBalance = member.projectFinanceOnly ? 0 : Number(a.openingBalance);
      const balance = FinanceService.balance(openingBalance, m);
      return {
        id: a.id,
        version: a.version,
        name: a.name,
        type: a.type,
        bankName: member.projectFinanceOnly ? null : a.bankName,
        accountNumber: member.projectFinanceOnly ? null : a.accountNumber,
        ifsc: member.projectFinanceOnly ? null : a.ifsc,
        holderName: member.projectFinanceOnly ? null : a.holderName,
        bankAddress: member.projectFinanceOnly ? null : a.bankAddress,
        iban: member.projectFinanceOnly ? null : a.iban,
        upiId: member.projectFinanceOnly ? null : a.upiId,
        overdraftLimit: member.projectFinanceOnly ? null : num(a.overdraftLimit),
        openingBalance,
        moneyIn: round2((m?.moneyIn ?? 0) + (m?.transfersIn ?? 0)),
        moneyOut: round2((m?.moneyOut ?? 0) + (m?.transfersOut ?? 0)),
        balance,
        overLimit: member.projectFinanceOnly ? 0 : FinanceService.overLimit(balance, a),
      };
    });
  }

  /** Names only, for the "paid from" picker of members who can enter money but not see balances. */
  @Get('accounts/options')
  @RequirePermission('finance', 'create')
  async options(@CurrentMember() member: MemberContext) {
    return this.prisma.account.findMany({
      where: { companyId: member.companyId, deletedAt: null },
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, type: true },
    });
  }

  @Post('accounts')
  @RequirePermission('companyFinance', 'create')
  async create(@CurrentMember() member: MemberContext, @Body({ schema: accountSchema }) body: AccountBody) {
    this.assertCanManage(member);
    const account = await this.prisma.account.create({ data: { ...body, companyId: member.companyId } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'account', entityId: account.id, action: 'create', changes: body });
    return { id: account.id };
  }

  @Patch('accounts/:accountId')
  @RequirePermission('companyFinance', 'edit')
  async update(@CurrentMember() member: MemberContext, @Param('accountId', uuid) accountId: string, @Body({ schema: accountSchema }) body: AccountBody) {
    this.assertCanManage(member);
    await this.find(member, accountId);
    await claimVersion(this.prisma, 'account', accountId);
    await this.prisma.account.update({ where: { id: accountId }, data: body });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'account', entityId: accountId, action: 'update', changes: body });
    return { id: accountId };
  }

  @Delete('accounts/:accountId')
  @RequirePermission('companyFinance', 'delete')
  @HttpCode(204)
  async remove(@CurrentMember() member: MemberContext, @Param('accountId', uuid) accountId: string) {
    this.assertCanManage(member);
    await this.find(member, accountId);
    const [used, transfers] = await Promise.all([
      this.prisma.transaction.count({ where: { accountId, deletedAt: null } }),
      this.prisma.accountTransfer.count({ where: { deletedAt: null, OR: [{ fromAccountId: accountId }, { toAccountId: accountId }] } }),
    ]);
    if (used || transfers) throw new BadRequestException('This account has payments or transfers, so it can’t be deleted');
    await this.prisma.account.update({ where: { id: accountId }, data: { deletedAt: new Date() } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'account', entityId: accountId, action: 'delete' });
  }

  /** Every movement through the account in a date range, with the balance before, after each entry, and at the end. */
  @Get('accounts/:accountId/statement')
  async statement(
    @CurrentMember() member: MemberContext,
    @Param('accountId', uuid) accountId: string,
    @Query({ schema: dateRangeQuerySchema }) q: z.output<typeof dateRangeQuerySchema>,
  ) {
    return this.buildStatement(member, accountId, q);
  }

  /** The statement as an Excel sheet, for the same dates. */
  @Get('accounts/:accountId/statement/export')
  async exportStatement(
    @CurrentMember() member: MemberContext,
    @Param('accountId', uuid) accountId: string,
    @Query({ schema: dateRangeQuerySchema }) q: z.output<typeof dateRangeQuerySchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const statement = await this.buildStatement(member, accountId, q);
    const name = statement.account.name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'account';
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(await statementWorkbook(statement), {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="${name}-statement.xlsx"`,
    });
  }

  private async buildStatement(member: MemberContext, accountId: string, q: z.output<typeof dateRangeQuerySchema>) {
    const account = await this.find(member, accountId);
    const from = q.from ? new Date(q.from) : null;
    const to = q.to ? new Date(q.to) : null;
    const before = from ? (await this.finance.movements(member, { accountIds: [accountId], before: from })).get(accountId) : undefined;
    const opening = FinanceService.balance(member.projectFinanceOnly ? 0 : Number(account.openingBalance), before);
    const range = { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) };
    const [txs, transfers] = await Promise.all([
      this.prisma.transaction.findMany({
        where: { companyId: member.companyId, ...financeRestriction(member), ...POSTED, accountId, ...(from || to ? { date: range } : {}) },
        include: { party: { select: { name: true } }, project: { select: { name: true } }, items: LABEL_ITEMS },
      }),
      member.projectFinanceOnly ? [] : this.prisma.accountTransfer.findMany({
        where: { companyId: member.companyId, deletedAt: null, OR: [{ fromAccountId: accountId }, { toAccountId: accountId }], ...(from || to ? { date: range } : {}) },
        include: { fromAccount: { select: { name: true } }, toAccount: { select: { name: true } } },
      }),
    ]);
    type Entry = { id: string; kind: 'transaction' | 'transfer'; date: Date; createdAt: Date; description: string; projectName: string | null; reference: string | null; moneyIn: number; moneyOut: number };
    const entries: Entry[] = [];
    for (const t of txs) {
      const type = t.type as TransactionKind;
      const total = Number(t.total);
      const isIn = MONEY_IN_TYPES.includes(type);
      const isOut = MONEY_OUT_TYPES.includes(type);
      if (!isIn && !isOut) continue; // bills don't move money
      entries.push({
        id: t.id,
        kind: 'transaction',
        date: t.date,
        createdAt: t.createdAt,
        description: [entryLabel(t), partyDisplayName(t) ?? t.notes].filter(Boolean).join(' · '),
        projectName: t.project?.name ?? null,
        reference: t.reference,
        moneyIn: isIn ? total : 0,
        moneyOut: isOut ? total : 0,
      });
    }
    for (const tr of transfers) {
      const out = tr.fromAccountId === accountId;
      entries.push({
        id: tr.id,
        kind: 'transfer',
        date: tr.date,
        createdAt: tr.createdAt,
        description: out ? `Transfer to ${tr.toAccount.name}` : `Transfer from ${tr.fromAccount.name}`,
        projectName: null,
        reference: tr.reference,
        moneyIn: out ? 0 : Number(tr.amount),
        moneyOut: out ? Number(tr.amount) : 0,
      });
    }
    entries.sort((a, b) => a.date.getTime() - b.date.getTime() || a.createdAt.getTime() - b.createdAt.getTime());
    let running = round2(opening);
    const rows = entries.map((e) => {
      running = round2(running + e.moneyIn - e.moneyOut);
      return { id: e.id, kind: e.kind, date: isoDate(e.date), description: e.description, projectName: e.projectName, reference: e.reference, moneyIn: e.moneyIn, moneyOut: e.moneyOut, balance: running };
    });
    return {
      account: { id: account.id, name: account.name, type: account.type, bankName: member.projectFinanceOnly ? null : account.bankName, accountNumber: member.projectFinanceOnly ? null : account.accountNumber },
      from: q.from ?? null,
      to: q.to ?? null,
      openingBalance: round2(opening),
      closingBalance: running,
      totalIn: round2(rows.reduce((s, r) => s + r.moneyIn, 0)),
      totalOut: round2(rows.reduce((s, r) => s + r.moneyOut, 0)),
      entries: rows,
    };
  }

  // ---------- Transfers ----------

  @Get('transfers')
  async transfers(@CurrentMember() member: MemberContext) {
    if (member.projectFinanceOnly) return [];
    const rows = await this.prisma.accountTransfer.findMany({
      where: { companyId: member.companyId, deletedAt: null },
      include: { fromAccount: { select: { id: true, name: true } }, toAccount: { select: { id: true, name: true } } },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      take: 200,
    });
    const names = await userNames(this.prisma, rows.map((r) => r.createdById));
    return rows.map((t) => ({
      id: t.id,
      date: isoDate(t.date),
      amount: num(t.amount)!,
      from: t.fromAccount,
      to: t.toAccount,
      reference: t.reference,
      notes: t.notes,
      createdByName: t.createdById ? names.get(t.createdById) ?? null : null,
    }));
  }

  @Post('transfers')
  @RequirePermission('companyFinance', 'create')
  async transfer(@CurrentMember() member: MemberContext, @Body({ schema: transferSchema }) body: z.output<typeof transferSchema>) {
    this.assertCanManage(member);
    const count = await this.prisma.account.count({ where: { companyId: member.companyId, deletedAt: null, id: { in: [body.fromAccountId, body.toAccountId] } } });
    if (count !== 2) throw new BadRequestException({ message: 'Pick valid accounts', errors: [{ path: 'toAccountId', message: 'Pick valid accounts' }] });
    const t = await this.prisma.accountTransfer.create({ data: { ...body, companyId: member.companyId, createdById: member.userId } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'transfer', entityId: t.id, action: 'create', changes: body });
    return { id: t.id };
  }

  @Delete('transfers/:transferId')
  @RequirePermission('companyFinance', 'delete')
  @HttpCode(204)
  async removeTransfer(@CurrentMember() member: MemberContext, @Param('transferId', uuid) transferId: string) {
    this.assertCanManage(member);
    const t = await this.prisma.accountTransfer.findFirst({ where: { id: transferId, companyId: member.companyId, deletedAt: null } });
    if (!t) throw new NotFoundException('Transfer not found');
    await this.prisma.accountTransfer.update({ where: { id: transferId }, data: { deletedAt: new Date() } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'transfer', entityId: transferId, action: 'delete' });
  }

  private assertCanManage(member: MemberContext) {
    if (member.projectFinanceOnly) throw new ForbiddenException('Only company-wide Finance can manage accounts and transfers');
  }

  private async find(member: MemberContext, accountId: string) {
    const a = await this.prisma.account.findFirst({ where: { id: accountId, companyId: member.companyId, deletedAt: null } });
    if (!a) throw new NotFoundException('Account not found');
    return a;
  }
}
