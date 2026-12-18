import { Injectable } from '@nestjs/common';
import { MONEY_IN_TYPES, MONEY_OUT_TYPES, partyBalanceEffect, round2, type TransactionKind } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { POSTED } from '../common/money.js';
import { ownEntries } from '../common/own-transactions.js';
import { hasPermission, projectAccessWhere, type MemberContext } from '../common/request-context.js';
import type { Prisma } from '../generated/prisma/client.js';

export interface AccountMovement {
  moneyIn: number;
  moneyOut: number;
  transfersIn: number;
  transfersOut: number;
}

/** Balances and visibility rules shared by the Finance controllers. */
@Injectable()
export class FinanceService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Transactions the member may see in company Finance: office entries plus entries on projects they can open.
   * Members with finance "create" but not "view" see what they entered and their own money (see own-transactions).
   */
  transactionScope(member: MemberContext): Prisma.TransactionWhereInput {
    const base: Prisma.TransactionWhereInput = {
      companyId: member.companyId,
      deletedAt: null,
      OR: [{ projectId: null }, { project: { deletedAt: null, ...projectAccessWhere(member) } }],
    };
    if (hasPermission(member, 'finance', 'view')) return base;
    return { AND: [base, ownEntries(member)] };
  }

  /**
   * Money through each account: approved payments in, approved payments out (payments, expenses, salaries,
   * advances), and transfers. Optionally only movements before `before` (for a statement's opening balance).
   */
  async movements(companyId: string, opts: { accountIds?: string[]; before?: Date } = {}) {
    const dateFilter = opts.before ? { date: { lt: opts.before } } : {};
    const accountFilter = opts.accountIds ? { in: opts.accountIds } : { not: null };
    const [tx, out, inn] = await Promise.all([
      this.prisma.transaction.groupBy({
        by: ['accountId', 'type'],
        where: { companyId, ...POSTED, accountId: accountFilter, ...dateFilter },
        _sum: { total: true },
      }),
      this.prisma.accountTransfer.groupBy({
        by: ['fromAccountId'],
        where: { companyId, deletedAt: null, ...(opts.accountIds ? { fromAccountId: { in: opts.accountIds } } : {}), ...dateFilter },
        _sum: { amount: true },
      }),
      this.prisma.accountTransfer.groupBy({
        by: ['toAccountId'],
        where: { companyId, deletedAt: null, ...(opts.accountIds ? { toAccountId: { in: opts.accountIds } } : {}), ...dateFilter },
        _sum: { amount: true },
      }),
    ]);
    const map = new Map<string, AccountMovement>();
    const get = (id: string) => {
      let m = map.get(id);
      if (!m) map.set(id, (m = { moneyIn: 0, moneyOut: 0, transfersIn: 0, transfersOut: 0 }));
      return m;
    };
    for (const row of tx) {
      const total = Number(row._sum.total ?? 0);
      const m = get(row.accountId!);
      if (MONEY_IN_TYPES.includes(row.type as TransactionKind)) m.moneyIn = round2(m.moneyIn + total);
      else if (MONEY_OUT_TYPES.includes(row.type as TransactionKind)) m.moneyOut = round2(m.moneyOut + total);
    }
    for (const row of out) get(row.fromAccountId).transfersOut = Number(row._sum.amount ?? 0);
    for (const row of inn) get(row.toAccountId).transfersIn = Number(row._sum.amount ?? 0);
    return map;
  }

  static balance(opening: number, m: AccountMovement | undefined) {
    if (!m) return round2(opening);
    return round2(opening + m.moneyIn - m.moneyOut + m.transfersIn - m.transfersOut);
  }

  /**
   * Balance per party across all projects (and office entries), over approved entries, from its opening balance.
   * Positive: the party owes the company (or holds an advance); negative: the company owes the party.
   * What a staff or worker party spent out of the petty cash they hold lowers their balance.
   */
  async partyTotals(companyId: string, partyIds?: string[]) {
    const [sums, spent, openings] = await Promise.all([
      this.prisma.transaction.groupBy({
        by: ['partyId', 'type'],
        where: { companyId, ...POSTED, partyId: partyIds ? { in: partyIds } : { not: null } },
        _sum: { total: true },
      }),
      this.prisma.transaction.groupBy({
        by: ['chargedToPartyId'],
        where: { companyId, ...POSTED, chargedToPartyId: partyIds ? { in: partyIds } : { not: null } },
        _sum: { total: true },
      }),
      this.prisma.party.findMany({
        where: { companyId, deletedAt: null, ...(partyIds ? { id: { in: partyIds } } : {}), openingBalance: { not: 0 } },
        select: { id: true, openingBalance: true },
      }),
    ]);
    const map = new Map<string, { billed: number; paid: number; spent: number; opening: number; balance: number }>();
    const get = (id: string) => {
      let b = map.get(id);
      if (!b) map.set(id, (b = { billed: 0, paid: 0, spent: 0, opening: 0, balance: 0 }));
      return b;
    };
    for (const p of openings) {
      const b = get(p.id);
      b.opening = Number(p.openingBalance);
      b.balance = round2(b.balance + b.opening);
    }
    for (const s of sums) {
      const b = get(s.partyId!);
      const total = Number(s._sum.total ?? 0);
      b.balance = round2(b.balance + partyBalanceEffect(s.type as TransactionKind, total));
      if (s.type === 'purchase' || s.type === 'sales_invoice') b.billed = round2(b.billed + total);
      if (s.type === 'payment_in' || s.type === 'payment_out') b.paid = round2(b.paid + total);
    }
    for (const s of spent) {
      const b = get(s.chargedToPartyId!);
      const total = Number(s._sum.total ?? 0);
      b.spent = round2(b.spent + total);
      b.balance = round2(b.balance - total);
    }
    return map;
  }
}
