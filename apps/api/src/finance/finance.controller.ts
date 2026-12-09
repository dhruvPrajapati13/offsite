import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { z } from 'zod';
import { MONEY_IN_TYPES, MONEY_OUT_TYPES, partyBalanceEffect, round2, STAFF_PARTY_TYPES, type TransactionKind } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { POSTED } from '../common/money.js';
import { isoDate, num } from '../common/assert.js';
import { CurrentMember, RequirePermission, type MemberContext } from '../common/request-context.js';
import { FinanceService } from './finance.service.js';

const uuid = { schema: z.uuid() };

/** Company money at a glance, and party balances across all projects. */
@Controller('companies/:companyId/finance')
export class FinanceController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly finance: FinanceService,
  ) {}

  @Get('overview')
  @RequirePermission('finance', 'view')
  async overview(@CurrentMember() member: MemberContext) {
    const companyId = member.companyId;
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1));
    const sixStart = new Date(Date.UTC(now.getFullYear(), now.getMonth() - 5, 1));

    const [accounts, moves, parties, recent, pendingRequests, approvedRequests, pendingTx] = await Promise.all([
      this.prisma.account.findMany({ where: { companyId, deletedAt: null }, orderBy: [{ type: 'asc' }, { name: 'asc' }] }),
      this.finance.movements(companyId),
      this.finance.partyTotals(companyId),
      this.prisma.transaction.findMany({
        where: { companyId, ...POSTED, date: { gte: sixStart }, type: { in: [...MONEY_IN_TYPES, ...MONEY_OUT_TYPES] } },
        select: { date: true, type: true, total: true },
      }),
      this.prisma.paymentRequest.aggregate({ where: { companyId, deletedAt: null, status: 'pending' }, _count: { _all: true }, _sum: { amount: true } }),
      this.prisma.paymentRequest.aggregate({ where: { companyId, deletedAt: null, status: 'approved' }, _count: { _all: true }, _sum: { amount: true } }),
      this.prisma.transaction.count({ where: { companyId, deletedAt: null, approvalStatus: 'pending' } }),
    ]);

    const accountRows = accounts.map((a) => ({ id: a.id, name: a.name, type: a.type, balance: FinanceService.balance(Number(a.openingBalance), moves.get(a.id)) }));
    const sumOf = (type: string) => round2(accountRows.filter((a) => a.type === type).reduce((s, a) => s + a.balance, 0));
    const balances = [...parties.values()].map((p) => p.balance);
    const receivables = round2(balances.filter((b) => b > 0).reduce((s, b) => s + b, 0));
    const payables = round2(-balances.filter((b) => b < 0).reduce((s, b) => s + b, 0));

    const months: { month: string; moneyIn: number; moneyOut: number }[] = [];
    for (let i = 0; i < 6; i++) {
      const d = new Date(Date.UTC(sixStart.getUTCFullYear(), sixStart.getUTCMonth() + i, 1));
      months.push({ month: d.toISOString().slice(0, 7), moneyIn: 0, moneyOut: 0 });
    }
    for (const t of recent) {
      const m = months.find((x) => x.month === t.date.toISOString().slice(0, 7));
      if (!m) continue;
      const total = Number(t.total);
      if (MONEY_IN_TYPES.includes(t.type as TransactionKind)) m.moneyIn = round2(m.moneyIn + total);
      else m.moneyOut = round2(m.moneyOut + total);
    }
    const thisMonth = months[months.length - 1];
    const cash = sumOf('cash');
    const bank = sumOf('bank');

    return {
      accounts: accountRows,
      cash,
      bank,
      cashAndBank: round2(cash + bank),
      receivables,
      payables,
      // What you'd hold if everyone paid and you paid everyone.
      netPosition: round2(cash + bank + receivables - payables),
      thisMonth: { moneyIn: thisMonth.moneyIn, moneyOut: thisMonth.moneyOut, since: isoDate(monthStart) },
      months,
      paymentRequests: {
        pendingCount: pendingRequests._count._all,
        pendingAmount: Number(pendingRequests._sum.amount ?? 0),
        toPayCount: approvedRequests._count._all,
        toPayAmount: Number(approvedRequests._sum.amount ?? 0),
      },
      transactionsAwaitingApproval: pendingTx,
    };
  }

  @Get('parties')
  @RequirePermission('finance', 'view')
  async parties(@CurrentMember() member: MemberContext) {
    const [rows, totals, projects] = await Promise.all([
      this.prisma.party.findMany({ where: { companyId: member.companyId, deletedAt: null }, orderBy: { name: 'asc' } }),
      this.finance.partyTotals(member.companyId),
      this.prisma.projectParty.groupBy({ by: ['partyId'], where: { project: { companyId: member.companyId, deletedAt: null } }, _count: { _all: true } }),
    ]);
    const projectCount = new Map(projects.map((p) => [p.partyId, p._count._all]));
    return rows.map((p) => ({
      id: p.id,
      type: p.type,
      name: p.name,
      phone: p.phone,
      email: p.email,
      gstin: p.gstin,
      address: p.address,
      projectCount: projectCount.get(p.id) ?? 0,
      ...(totals.get(p.id) ?? { billed: 0, paid: 0, balance: 0 }),
    }));
  }

  /** Approved entries with the party on every project and in the office, oldest first, with a running balance. */
  @Get('parties/:partyId/ledger')
  @RequirePermission('finance', 'view')
  async ledger(@CurrentMember() member: MemberContext, @Param('partyId', uuid) partyId: string) {
    const party = await this.prisma.party.findFirst({ where: { id: partyId, companyId: member.companyId, deletedAt: null } });
    if (!party) throw new NotFoundException('Party not found');
    const rows = await this.prisma.transaction.findMany({
      where: { companyId: member.companyId, partyId, ...POSTED },
      include: { project: { select: { id: true, name: true } } },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    });
    let running = 0;
    const entries = rows.map((t) => {
      const effect = partyBalanceEffect(t.type as TransactionKind, Number(t.total));
      running = round2(running + effect);
      return {
        id: t.id,
        date: isoDate(t.date),
        type: t.type,
        project: t.project,
        reference: t.reference,
        total: num(t.total),
        debit: effect > 0 ? effect : 0,
        credit: effect < 0 ? -effect : 0,
        balance: running,
      };
    });
    // Staff and workers: what is with them as petty cash, and paid as salary (payments out less money returned).
    let staff: { pettyCash: number; salary: number } | null = null;
    if ((STAFF_PARTY_TYPES as readonly string[]).includes(party.type)) {
      const sum = (kind: 'petty_cash' | 'salary') =>
        round2(rows.filter((t) => t.staffPaymentType === kind).reduce((s, t) => s + (t.type === 'payment_out' ? 1 : t.type === 'payment_in' ? -1 : 0) * Number(t.total), 0));
      staff = { pettyCash: sum('petty_cash'), salary: sum('salary') };
    }
    return {
      party: { id: party.id, name: party.name, type: party.type },
      entries: entries.map((e, i) => ({ ...e, staffPaymentType: rows[i].staffPaymentType })),
      balance: running,
      staff,
    };
  }
}
