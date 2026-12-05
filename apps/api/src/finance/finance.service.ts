import { Injectable } from '@nestjs/common';
import { MONEY_IN_TYPES, MONEY_OUT_TYPES, partyBalanceEffect, round2, type TransactionKind } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { POSTED } from '../common/money.js';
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
   * Members with finance "create" but not "view" see only what they entered.
   */
  transactionScope(member: MemberContext): Prisma.TransactionWhereInput {
    const base: Prisma.TransactionWhereInput = {
      companyId: member.companyId,
      deletedAt: null,
      OR: [{ projectId: null }, { project: { deletedAt: null, ...projectAccessWhere(member) } }],
    };
    if (hasPermission(member, 'finance', 'view')) return base;
    return { ...base, createdById: member.userId };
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
   * Balance per party across all projects (and office entries), over approved entries.
   * Positive: the party owes the company; negative: the company owes the party.
   */
  async partyTotals(companyId: string, partyIds?: string[]) {
    const sums = await this.prisma.transaction.groupBy({
      by: ['partyId', 'type'],
      where: { companyId, ...POSTED, partyId: partyIds ? { in: partyIds } : { not: null } },
      _sum: { total: true },
    });
    const map = new Map<string, { billed: number; paid: number; balance: number }>();
    for (const s of sums) {
      const b = map.get(s.partyId!) ?? { billed: 0, paid: 0, balance: 0 };
      const total = Number(s._sum.total ?? 0);
      b.balance = round2(b.balance + partyBalanceEffect(s.type as TransactionKind, total));
      if (s.type === 'purchase' || s.type === 'sales_invoice') b.billed = round2(b.billed + total);
      if (s.type === 'payment_in' || s.type === 'payment_out') b.paid = round2(b.paid + total);
      map.set(s.partyId!, b);
    }
    return map;
  }
}
