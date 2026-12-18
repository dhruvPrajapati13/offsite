import { Controller, Get, NotFoundException, Param, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { billPaymentStatus, MONEY_IN_TYPES, MONEY_OUT_TYPES, partyBalanceEffect, partyDisplayName, partyStatus, round2, STAFF_PARTY_TYPES, TRANSACTION_TYPE_LABELS, type BillPaymentStatus, type TransactionKind } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { COMPANY_MONEY, POSTED } from '../common/money.js';
import { isoDate, num } from '../common/assert.js';
import { CurrentMember, RequirePermission, type MemberContext } from '../common/request-context.js';
import { FinanceService } from './finance.service.js';
import { TransactionsService, TRANSACTION_INCLUDE } from '../transactions/transactions.service.js';
import { userNames } from '../common/names.js';
import { ledgerWorkbook, partiesWorkbook } from './party-export.js';

const uuid = { schema: z.uuid() };

/** Company money at a glance, and party balances across all projects. */
@Controller('companies/:companyId/finance')
export class FinanceController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly finance: FinanceService,
    private readonly transactions: TransactionsService,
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
        where: { companyId, ...POSTED, ...COMPANY_MONEY, date: { gte: sixStart }, type: { in: [...MONEY_IN_TYPES, ...MONEY_OUT_TYPES] } },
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
    return this.partyRows(member.companyId);
  }

  /** Excel sheet of every party with its type, balance and status. */
  @Get('parties/export')
  @RequirePermission('finance', 'view')
  async exportParties(@CurrentMember() member: MemberContext, @Res({ passthrough: true }) res: Response) {
    const rows = await this.partyRows(member.companyId);
    const buffer = await partiesWorkbook(rows);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(buffer, { type: XLSX, disposition: 'attachment; filename="parties.xlsx"' });
  }

  /**
   * Everything with one party on every project and in the office, newest first, split into tabs
   * (received, paid, purchases, expenses, sales). Pending entries are listed and marked; balances count approved entries only.
   */
  @Get('parties/:partyId/ledger')
  @RequirePermission('finance', 'view')
  async ledger(@CurrentMember() member: MemberContext, @Param('partyId', uuid) partyId: string) {
    return this.buildLedger(member, partyId);
  }

  @Get('parties/:partyId/ledger/export')
  @RequirePermission('finance', 'view')
  async exportLedger(@CurrentMember() member: MemberContext, @Param('partyId', uuid) partyId: string, @Res({ passthrough: true }) res: Response) {
    const ledger = await this.buildLedger(member, partyId);
    const buffer = await ledgerWorkbook(ledger);
    const name = ledger.party.name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'party';
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(buffer, { type: XLSX, disposition: `attachment; filename="${name}-ledger.xlsx"` });
  }

  /**
   * The signed-in member's own petty cash: the staff and worker parties linked to them (by mobile number),
   * with what they were given, what they spent and each entry. Needs no Finance permission: it is their own money.
   */
  @Get('my-petty-cash')
  async myPettyCash(@CurrentMember() member: MemberContext) {
    const parties = await this.prisma.party.findMany({
      where: { companyId: member.companyId, memberId: member.id, deletedAt: null },
      select: { id: true },
      orderBy: { name: 'asc' },
    });
    const ledgers = await Promise.all(parties.map((p) => this.buildLedger(member, p.id, { own: true })));
    return {
      accounts: ledgers.map((l) => ({
        party: l.party,
        pettyCash: l.staff?.pettyCash ?? 0,
        given: l.staff?.given ?? 0,
        returned: l.staff?.returned ?? 0,
        spent: l.staff?.spent ?? 0,
        entries: l.entries.filter((e) => e.staffPaymentType !== 'salary'),
      })),
    };
  }

  private async partyRows(companyId: string) {
    const [rows, totals, projects] = await Promise.all([
      this.prisma.party.findMany({
        where: { companyId, deletedAt: null },
        orderBy: { name: 'asc' },
        include: { member: { select: { id: true, user: { select: { name: true } } } }, role: { select: { id: true, name: true } }, department: { select: { name: true } } },
      }),
      this.finance.partyTotals(companyId),
      this.prisma.projectParty.groupBy({ by: ['partyId'], where: { project: { companyId, deletedAt: null } }, _count: { _all: true } }),
    ]);
    const projectCount = new Map(projects.map((p) => [p.partyId, p._count._all]));
    return rows.map((p) => {
      const t = totals.get(p.id) ?? { billed: 0, paid: 0, spent: 0, opening: Number(p.openingBalance), balance: Number(p.openingBalance) };
      return {
        id: p.id,
        type: p.type,
        code: p.code,
        active: p.active,
        role: p.role,
        department: p.department?.name ?? null,
        name: p.name,
        phone: p.phone,
        email: p.email,
        gstin: p.gstin,
        address: p.address,
        openingBalance: Number(p.openingBalance),
        member: p.member ? { id: p.member.id, name: p.member.user.name } : null,
        projectCount: projectCount.get(p.id) ?? 0,
        billed: t.billed,
        paid: t.paid,
        spent: t.spent,
        balance: t.balance,
        status: partyStatus(t.balance, p.type),
      };
    });
  }

  /** @param opts.own the member's own petty cash: only parties linked to them. */
  private async buildLedger(member: MemberContext, partyId: string, opts: { own?: boolean } = {}) {
    const party = await this.prisma.party.findFirst({
      where: { id: partyId, companyId: member.companyId, deletedAt: null, ...(opts.own ? { memberId: member.id } : {}) },
      include: { member: { select: { id: true, user: { select: { name: true } } } }, role: { select: { id: true, name: true } } },
    });
    if (!party) throw new NotFoundException('Party not found');
    const rows = await this.prisma.transaction.findMany({
      where: { companyId: member.companyId, deletedAt: null, approvalStatus: { not: 'rejected' }, OR: [{ partyId }, { chargedToPartyId: partyId }] },
      include: TRANSACTION_INCLUDE,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    });
    const names = await userNames(this.prisma, rows.map((r) => r.createdById));
    const staffType = (STAFF_PARTY_TYPES as readonly string[]).includes(party.type);
    const opening = Number(party.openingBalance);

    let balance = opening;
    const staff = { pettyCash: opening, salary: 0, given: 0, returned: 0, spent: 0 };
    const entries = rows.map((row) => {
      const t = this.transactions.toDto(row, names);
      const approved = t.approvalStatus === 'approved';
      const spentByParty = row.chargedToPartyId === partyId;
      // How the entry moves this party's balance: spending their petty cash lowers it.
      const effect = spentByParty ? -t.total : partyBalanceEffect(t.type as TransactionKind, t.total);
      if (approved) {
        balance = round2(balance + effect);
        if (spentByParty) {
          staff.spent = round2(staff.spent + t.total);
          staff.pettyCash = round2(staff.pettyCash - t.total);
        } else if (t.staffPaymentType) {
          const sign = t.type === 'payment_out' ? 1 : t.type === 'payment_in' ? -1 : 0;
          if (t.staffPaymentType === 'salary') staff.salary = round2(staff.salary + sign * t.total);
          else {
            staff.pettyCash = round2(staff.pettyCash + sign * t.total);
            if (sign > 0) staff.given = round2(staff.given + t.total);
            else staff.returned = round2(staff.returned + t.total);
          }
        }
      }
      const by = t.createdByName ?? 'Company';
      const category = ledgerCategory(t.type as TransactionKind, spentByParty);
      const title = spentByParty
        ? t.type === 'payment_out'
          ? `${party.name} → ${partyDisplayName(t) ?? '—'}`
          : partyDisplayName(t) ? `Site expense · ${partyDisplayName(t)}` : 'Site expense'
        : t.type === 'payment_out'
          ? `${t.chargedTo ? t.chargedTo.name : by} → ${party.name}`
          : t.type === 'payment_in'
            ? `${party.name} → ${by}`
            : t.isMaterial && t.type === 'purchase'
              ? 'Material purchase'
              : TRANSACTION_TYPE_LABELS[t.type as TransactionKind];
      return {
        id: t.id,
        date: t.date,
        type: t.type,
        category,
        title,
        project: t.project,
        reference: t.reference,
        notes: t.notes,
        total: t.total,
        effect,
        approvalStatus: t.approvalStatus,
        staffPaymentType: t.staffPaymentType,
        number: t.number,
        billStatus: t.billPayment?.status ?? null,
        paymentMode: t.paymentMode,
        createdByName: t.createdByName,
      };
    });

    // What they spent, oldest first, is covered by the petty cash they were given. Anything past it came out of
    // their own pocket and is still unpaid.
    if (staffType) {
      const spends: { billStatus: BillPaymentStatus | null; total: number }[] = entries.filter((e, i) => rows[i].chargedToPartyId === partyId && e.approvalStatus === 'approved');
      let left = Math.max(0, round2(opening + staff.given - staff.returned));
      for (const entry of spends.reverse()) {
        const covered = Math.min(left, entry.total);
        left = round2(left - covered);
        entry.billStatus = billPaymentStatus(entry.total, covered);
      }
    }

    const tabs = LEDGER_CATEGORIES.map((key) => {
      const list = entries.filter((e) => e.category === key);
      return { key, label: ledgerTabLabel(key, staffType), count: list.length, total: round2(list.filter((e) => e.approvalStatus === 'approved').reduce((s, e) => s + e.total, 0)) };
    }).filter((t) => t.count > 0);

    return {
      party: {
        id: party.id,
        name: party.name,
        type: party.type,
        role: party.role,
        phone: party.phone,
        email: party.email,
        gstin: party.gstin,
        address: party.address,
        openingBalance: opening,
        member: party.member ? { id: party.member.id, name: party.member.user.name } : null,
      },
      balance: round2(balance),
      status: partyStatus(balance, party.type),
      // Staff and workers: what is with them as petty cash (given − returned − spent) and paid as salary.
      staff: staffType ? staff : null,
      tabs,
      entries,
    };
  }
}

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const LEDGER_CATEGORIES = ['received', 'paid', 'purchase', 'expense', 'sales', 'other'] as const;
type LedgerCategory = (typeof LEDGER_CATEGORIES)[number];

/** Which ledger tab an entry belongs to, seen from the party. */
function ledgerCategory(type: TransactionKind, spentByParty: boolean): LedgerCategory {
  if (spentByParty) return type === 'payment_out' ? 'paid' : 'expense';
  switch (type) {
    case 'payment_out':
      return 'received';
    case 'payment_in':
      return 'paid';
    case 'purchase':
      return 'purchase';
    case 'expense':
      return 'expense';
    case 'sales_invoice':
      return 'sales';
    default:
      return 'other';
  }
}

function ledgerTabLabel(key: LedgerCategory, staff: boolean) {
  switch (key) {
    case 'received':
      return 'Party received';
    case 'paid':
      return 'Party paid';
    case 'purchase':
      return 'Purchases';
    case 'expense':
      return staff ? 'Site expense' : 'Expenses';
    case 'sales':
      return 'Sales invoices';
    default:
      return 'Other';
  }
}
