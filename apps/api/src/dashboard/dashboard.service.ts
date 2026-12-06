import { Injectable } from '@nestjs/common';
import {
  addDaysIso,
  daysInRange,
  isoDay,
  MONEY_IN_TYPES,
  MONEY_OUT_TYPES,
  partyBalanceEffect,
  round2,
  TRANSACTION_TYPE_LABELS,
  type ActivityItem,
  type CompanyDashboard,
  type DashboardProjectRow,
  type ProjectDashboard,
  type TransactionKind,
} from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { POSTED, formatInr } from '../common/money.js';
import { hasPermission, projectAccessWhere, type MemberContext } from '../common/request-context.js';
import { ApprovalsService } from '../approvals/approvals.service.js';
import { FilesService } from '../files/files.service.js';
import { FinanceService } from '../finance/finance.service.js';
import type { Prisma } from '../generated/prisma/client.js';

const DAY = 86_400_000;
/** Money that counts as project cost: material bills, site expenses and salary shares. */
const EXPENSE_TYPES = ['purchase', 'expense', 'salary'] as const;
/** Credits against expense (material returns). */
const EXPENSE_CREDITS = ['material_return'] as const;

/** Today as "YYYY-MM-DD" in the server's local calendar (matches how dates are entered). */
function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const dayDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const monthOf = (d: Date | string) => (typeof d === 'string' ? d.slice(0, 7) : d.toISOString().slice(0, 7));

/** Every "YYYY-MM" from `from` to `to` inclusive. */
export function monthsBetween(from: string, to: string) {
  const out: string[] = [];
  let [y, m] = from.slice(0, 7).split('-').map(Number);
  const [ty, tm] = to.slice(0, 7).split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

/** "YYYY-MM" moved by n months. */
function shiftMonth(month: string, n: number) {
  const [y, m] = month.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}

/** Last day of a "YYYY-MM" month as a UTC date. */
const monthEnd = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0));
};

const duration = (t: { startDate: Date; endDate: Date }) => Math.max(1, Math.round((t.endDate.getTime() - t.startDate.getTime()) / DAY) + 1);

/**
 * Builds the company dashboard and the project Overview dashboard. Every block is limited to what the member
 * may see: projects they can open, and money / payroll / attendance blocks only with the matching permission.
 */
@Injectable()
export class DashboardService {
  private readonly finance: FinanceService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly approvals: ApprovalsService,
    private readonly files: FilesService,
  ) {
    // FinanceService only needs Prisma; its module doesn't export it, so the balance rules are reused directly.
    this.finance = new FinanceService(prisma);
  }

  // ===================== Company dashboard =====================

  async company(member: MemberContext, q: { from?: string; to?: string; projectId?: string; branchId?: string }): Promise<CompanyDashboard> {
    const today = todayIso();
    const to = q.to ?? today;
    // Default: the last six months including this one.
    const from = q.from ?? `${shiftMonth(to.slice(0, 7), -5)}-01`;
    const months = monthsBetween(from, to);
    const canFinance = hasPermission(member, 'finance', 'view');
    const canPayroll = hasPermission(member, 'payroll', 'view');
    const canTeam = hasPermission(member, 'teamSchedule', 'view');

    // Projects the member can open; the filters narrow them further.
    const accessible = await this.prisma.project.findMany({
      where: { companyId: member.companyId, deletedAt: null, ...projectAccessWhere(member) },
      select: { id: true, branchId: true },
    });
    const filtered = accessible.filter((p) => (!q.projectId || p.id === q.projectId) && (!q.branchId || p.branchId === q.branchId));
    const filteredIds = filtered.map((p) => p.id);
    const narrowed = !!(q.projectId || q.branchId);
    // Money scope: the chosen projects, or (unfiltered) every project the member can open plus office entries.
    const moneyScope: Prisma.TransactionWhereInput = narrowed
      ? { companyId: member.companyId, projectId: { in: filteredIds } }
      : { companyId: member.companyId, OR: [{ projectId: null }, { projectId: { in: accessible.map((p) => p.id) } }] };

    const [kpis, projects, money, salaryByStaffType, attendanceTrend, activity] = await Promise.all([
      this.kpis(member, accessible.map((p) => p.id), { canFinance, canPayroll, canTeam }, today),
      this.projectRows(member, filteredIds, canFinance, today),
      canFinance ? this.moneyBlock(moneyScope, from, to, months) : null,
      canPayroll ? this.salaryBlock(member, from, to, narrowed ? filteredIds : accessible.map((p) => p.id)) : null,
      canTeam ? this.attendanceTrend(member, today, narrowed ? filteredIds : accessible.map((p) => p.id), narrowed) : null,
      this.activity(member, accessible.map((p) => p.id), { canFinance, canPayroll, canTeam }),
    ]);
    return { range: { from, to }, kpis, projects, money, salaryByStaffType, attendanceTrend, activity };
  }

  /** Headline numbers for today, across the company (not narrowed by the filters). */
  private async kpis(member: MemberContext, projectIds: string[], can: { canFinance: boolean; canPayroll: boolean; canTeam: boolean }, today: string) {
    const projectWhere = { companyId: member.companyId, deletedAt: null, ...projectAccessWhere(member) };
    const [approvals, drawings, myOpenTodos, activeProjects] = await Promise.all([
      this.approvals.pendingCount(member),
      hasPermission(member, 'project', 'approve')
        ? this.prisma.drawingVersion.count({ where: { status: 'pending', drawing: { deletedAt: null, project: projectWhere } } })
        : 0,
      this.prisma.todo.count({ where: { companyId: member.companyId, assigneeId: member.id, status: 'open', deletedAt: null, project: projectWhere } }),
      this.prisma.project.count({ where: { ...projectWhere, status: 'ongoing' } }),
    ]);

    let cashAndBank: number | null = null;
    let receivables: number | null = null;
    let payables: number | null = null;
    let netCash: number | null = null;
    if (can.canFinance) {
      const accounts = await this.prisma.account.findMany({ where: { companyId: member.companyId, deletedAt: null } });
      const moves = await this.finance.movements(member.companyId, { accountIds: accounts.map((a) => a.id) });
      cashAndBank = round2(accounts.reduce((s, a) => s + FinanceService.balance(Number(a.openingBalance), moves.get(a.id)), 0));
      const parties = await this.partyBalances({ companyId: member.companyId, OR: [{ projectId: null }, { projectId: { in: projectIds } }] });
      receivables = parties.receivables;
      payables = parties.payables;
      netCash = round2(cashAndBank + receivables - payables);
    }

    let staffPresentToday: number | null = null;
    let staffTotal: number | null = null;
    if (can.canTeam) {
      const [marks, total] = await Promise.all([
        this.prisma.staffAttendance.findMany({
          where: { companyId: member.companyId, date: dayDate(today), status: { in: ['present', 'half_day'] }, member: { status: 'active' } },
          select: { status: true },
        }),
        this.prisma.companyMember.count({ where: { companyId: member.companyId, status: 'active' } }),
      ]);
      staffPresentToday = marks.reduce((s, m) => s + (m.status === 'half_day' ? 0.5 : 1), 0);
      staffTotal = total;
    }

    let payrollDue: CompanyDashboard['kpis']['payrollDue'] = null;
    if (can.canPayroll) {
      const run = await this.prisma.payrollRun.findFirst({ where: { companyId: member.companyId, status: { not: 'paid' } }, orderBy: { month: 'desc' } });
      if (run) payrollDue = { amount: Number(run.totalNet), basis: 'run', month: run.month };
      else {
        const sum = await this.prisma.companyMember.aggregate({
          where: { companyId: member.companyId, status: 'active', wageType: 'monthly', monthlySalary: { not: null } },
          _sum: { monthlySalary: true },
        });
        payrollDue = { amount: Number(sum._sum.monthlySalary ?? 0), basis: 'estimate', month: today.slice(0, 7) };
      }
    }

    return {
      pendingApprovals: approvals + drawings,
      myOpenTodos,
      activeProjects,
      cashAndBank,
      receivables,
      payables,
      netCash,
      staffPresentToday,
      staffTotal,
      payrollDue,
    };
  }

  /** Sum of what parties owe the company (receivables) and what it owes them (payables), over approved entries. */
  private async partyBalances(where: Prisma.TransactionWhereInput) {
    const sums = await this.prisma.transaction.groupBy({
      by: ['partyId', 'type'],
      where: { ...where, ...POSTED, partyId: { not: null } },
      _sum: { total: true },
    });
    const balance = new Map<string, number>();
    for (const s of sums) {
      balance.set(s.partyId!, (balance.get(s.partyId!) ?? 0) + partyBalanceEffect(s.type as TransactionKind, Number(s._sum.total ?? 0)));
    }
    let receivables = 0;
    let payables = 0;
    for (const b of balance.values()) {
      if (b > 0) receivables += b;
      else payables -= b;
    }
    return { receivables: round2(receivables), payables: round2(payables) };
  }

  /** Active (ongoing) projects with progress, cost against budget, money and open problems. */
  private async projectRows(member: MemberContext, projectIds: string[], canFinance: boolean, today: string): Promise<DashboardProjectRow[]> {
    const projects = await this.prisma.project.findMany({
      where: { id: { in: projectIds }, status: 'ongoing' },
      orderBy: { name: 'asc' },
    });
    const ids = projects.map((p) => p.id);
    if (!ids.length) return [];
    const [money, tasks, todos] = await Promise.all([
      canFinance
        ? this.prisma.transaction.groupBy({ by: ['projectId', 'type'], where: { projectId: { in: ids }, ...POSTED }, _sum: { total: true } })
        : [],
      this.prisma.task.findMany({
        where: { projectId: { in: ids }, deletedAt: null },
        select: { id: true, projectId: true, parentId: true, endDate: true, doneQty: true, plannedQty: true },
      }),
      this.prisma.todo.groupBy({ by: ['projectId'], where: { projectId: { in: ids }, status: 'open', deletedAt: null }, _count: { _all: true } }),
    ]);
    const parents = new Set(tasks.map((t) => t.parentId).filter(Boolean));
    const todayDate = dayDate(today);
    const delayed = new Map<string, number>();
    for (const t of tasks) {
      if (parents.has(t.id)) continue;
      if (t.endDate < todayDate && Number(t.doneQty) < Number(t.plannedQty)) delayed.set(t.projectId, (delayed.get(t.projectId) ?? 0) + 1);
    }
    const todoCount = new Map(todos.map((t) => [t.projectId, t._count._all]));
    return projects.map((p) => {
      const rows = money.filter((m) => m.projectId === p.id);
      const sum = (types: readonly string[]) => round2(rows.filter((r) => types.includes(r.type)).reduce((s, r) => s + Number(r._sum.total ?? 0), 0));
      const budget = p.estimatedBudget === null ? null : Number(p.estimatedBudget);
      const expense = canFinance ? round2(sum(EXPENSE_TYPES) - sum(EXPENSE_CREDITS)) : null;
      return {
        id: p.id,
        name: p.name,
        color: p.color,
        city: p.city,
        progress: Number(p.progress),
        estimatedBudget: budget,
        expense,
        expensePct: expense !== null && budget ? round2((expense / budget) * 100) : null,
        moneyIn: canFinance ? sum(MONEY_IN_TYPES) : null,
        moneyOut: canFinance ? sum(MONEY_OUT_TYPES) : null,
        delayedTasks: delayed.get(p.id) ?? 0,
        openTodos: todoCount.get(p.id) ?? 0,
      };
    });
  }

  /** Cash in vs out (cumulative over the range), expense mix per month, and receivables vs payables. */
  private async moneyBlock(scope: Prisma.TransactionWhereInput, from: string, to: string, months: string[]) {
    const rows = await this.prisma.transaction.findMany({
      where: { ...scope, ...POSTED, date: { gte: dayDate(from), lte: dayDate(to) } },
      select: { type: true, total: true, date: true },
    });
    const idx = new Map(months.map((m, i) => [m, i]));
    const zero = () => months.map(() => 0);
    const inn = zero();
    const out = zero();
    const purchases = zero();
    const expenses = zero();
    const salaries = zero();
    for (const r of rows) {
      const i = idx.get(monthOf(r.date));
      if (i === undefined) continue;
      const total = Number(r.total);
      const type = r.type as TransactionKind;
      if (MONEY_IN_TYPES.includes(type)) inn[i] += total;
      if (MONEY_OUT_TYPES.includes(type)) out[i] += total;
      if (type === 'purchase') purchases[i] += total;
      if (type === 'expense') expenses[i] += total;
      if (type === 'salary') salaries[i] += total;
    }
    const cumulative = (arr: number[]) => {
      let run = 0;
      return arr.map((v) => (run = round2(run + v)));
    };
    const parties = await this.partyBalances(scope);
    return {
      months,
      cumulativeIn: cumulative(inn),
      cumulativeOut: cumulative(out),
      purchases: purchases.map(round2),
      expenses: expenses.map(round2),
      salaries: salaries.map(round2),
      receivables: parties.receivables,
      payables: parties.payables,
    };
  }

  /**
   * Salary cost by staff type over the range: gross + overtime of paid payroll runs for months in the range, split by
   * each person's staff type (office / site); labour = wages earned by named workers on the (filtered) projects.
   */
  private async salaryBlock(member: MemberContext, from: string, to: string, projectIds: string[]) {
    const [items, labour] = await Promise.all([
      this.prisma.payrollItem.findMany({
        where: { run: { companyId: member.companyId, status: 'paid', month: { gte: from.slice(0, 7), lte: to.slice(0, 7) } } },
        select: { gross: true, overtimePay: true, member: { select: { staffType: true } } },
      }),
      this.prisma.attendance.aggregate({
        where: { companyId: member.companyId, projectId: { in: projectIds }, status: { not: 'absent' }, date: { gte: dayDate(from), lte: dayDate(to) } },
        _sum: { wage: true },
      }),
    ]);
    let office = 0;
    let site = 0;
    for (const i of items) {
      const cost = Number(i.gross) + Number(i.overtimePay);
      if (i.member.staffType === 'site') site += cost;
      else office += cost;
    }
    return { office: round2(office), site: round2(site), labour: round2(Number(labour._sum.wage ?? 0)) };
  }

  /** Man-days per day for the last 30 days: staff (members) and labour (named workers). */
  /** Staff are counted company-wide unless the dashboard is narrowed to projects; labour always by project. */
  private async attendanceTrend(member: MemberContext, today: string, projectIds: string[], narrowed: boolean) {
    const start = addDaysIso(today, -29);
    const days = daysInRange(start, today);
    const range = { gte: dayDate(start), lte: dayDate(today) };
    const [staff, labour] = await Promise.all([
      this.prisma.staffAttendance.findMany({
        where: { companyId: member.companyId, date: range, status: { in: ['present', 'half_day'] }, ...(narrowed ? { projectId: { in: projectIds } } : {}) },
        select: { date: true, status: true },
      }),
      this.prisma.attendance.findMany({
        where: {
          companyId: member.companyId,
          date: range,
          status: { in: ['present', 'half_day'] },
          projectId: { in: projectIds },
        },
        select: { date: true, status: true },
      }),
    ]);
    const tally = (rows: { date: Date; status: string }[]) => {
      const map = new Map<string, number>();
      for (const r of rows) map.set(isoDay(r.date), (map.get(isoDay(r.date)) ?? 0) + (r.status === 'half_day' ? 0.5 : 1));
      return days.map((d) => map.get(d) ?? 0);
    };
    return { days, staff: tally(staff), labour: tally(labour) };
  }

  /**
   * Latest things that happened that the member may see: money entries (finance viewers; finance creators see their
   * own), decided approvals of document types they can see (or raised), task progress, finished to-dos and new
   * drawing versions on projects they can open.
   */
  private async activity(member: MemberContext, projectIds: string[], can: { canFinance: boolean; canPayroll: boolean; canTeam: boolean }): Promise<ActivityItem[]> {
    const c = member.companyId;
    const onProjects = { in: projectIds };
    const take = 20;
    const canCreateMoney = hasPermission(member, 'finance', 'create');
    const txWhere: Prisma.TransactionWhereInput | null = can.canFinance
      ? { companyId: c, deletedAt: null, OR: [{ projectId: null }, { projectId: onProjects }] }
      : canCreateMoney
        ? { companyId: c, deletedAt: null, createdById: member.userId, OR: [{ projectId: null }, { projectId: onProjects }] }
        : null;
    const visibleDocs = [
      ...(can.canFinance ? (['transaction', 'payment_request'] as const) : []),
      ...(can.canTeam ? (['leave_request'] as const) : []),
      ...(can.canPayroll ? (['payroll_run'] as const) : []),
    ];

    const [txs, approvals, progress, todos, drawings] = await Promise.all([
      txWhere
        ? this.prisma.transaction.findMany({
            where: txWhere,
            orderBy: { createdAt: 'desc' },
            take,
            include: { party: { select: { name: true } }, project: { select: { name: true } } },
          })
        : [],
      this.prisma.approvalRequest.findMany({
        where: {
          companyId: c,
          decidedAt: { not: null },
          OR: [{ requestedById: member.id }, { docType: { in: [...visibleDocs] } }],
          AND: [{ OR: [{ projectId: null }, { projectId: onProjects }] }],
        },
        orderBy: { decidedAt: 'desc' },
        take,
        include: { actions: { orderBy: { createdAt: 'desc' }, take: 1 } },
      }),
      this.prisma.taskProgress.findMany({
        where: { task: { projectId: onProjects, deletedAt: null } },
        orderBy: { createdAt: 'desc' },
        take,
        include: { task: { select: { name: true, unit: true, projectId: true, project: { select: { name: true } } } } },
      }),
      this.prisma.todo.findMany({
        where: { projectId: onProjects, deletedAt: null, status: 'done', completedAt: { not: null } },
        orderBy: { completedAt: 'desc' },
        take,
        include: { project: { select: { name: true } } },
      }),
      this.prisma.drawingVersion.findMany({
        where: { drawing: { projectId: onProjects, deletedAt: null } },
        orderBy: { createdAt: 'desc' },
        take,
        include: { drawing: { select: { name: true, projectId: true, project: { select: { name: true } } } } },
      }),
    ]);

    const userIds = [...txs.map((t) => t.createdById), ...progress.map((p) => p.createdById), ...todos.map((t) => t.completedById), ...drawings.map((d) => d.createdById)];
    const [users, members, projects] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: userIds.filter(Boolean) as string[] } }, select: { id: true, name: true } }),
      this.prisma.companyMember.findMany({ where: { id: { in: approvals.flatMap((a) => a.actions.map((x) => x.memberId)) } }, select: { id: true, user: { select: { name: true } } } }),
      this.prisma.project.findMany({ where: { id: { in: approvals.map((a) => a.projectId).filter(Boolean) as string[] } }, select: { id: true, name: true } }),
    ]);
    const user = new Map(users.map((u) => [u.id, u.name]));
    const memberName = new Map(members.map((m) => [m.id, m.user.name]));
    const projectName = new Map(projects.map((p) => [p.id, p.name]));
    const base = `/c/${c}`;

    const items: ActivityItem[] = [
      ...txs.map((t) => ({
        id: `tx-${t.id}`,
        kind: 'transaction' as const,
        title: `${TRANSACTION_TYPE_LABELS[t.type]} ${formatInr(Number(t.total))}`,
        detail: t.party?.name ?? t.notes ?? null,
        actor: t.createdById ? user.get(t.createdById) ?? null : null,
        projectName: t.project?.name ?? null,
        at: t.createdAt.toISOString(),
        link: t.projectId ? `${base}/p/${t.projectId}/transaction?open=${t.id}` : `${base}/finance/transactions?open=${t.id}`,
      })),
      ...approvals.map((a) => ({
        id: `ap-${a.id}`,
        kind: 'approval' as const,
        title: `${a.status === 'approved' ? 'Approved' : 'Rejected'}: ${a.title}`,
        detail: a.actions[0]?.comment ?? null,
        actor: a.actions[0] ? memberName.get(a.actions[0].memberId) ?? null : null,
        projectName: a.projectId ? projectName.get(a.projectId) ?? null : null,
        at: (a.decidedAt ?? a.createdAt).toISOString(),
        link: a.link ?? `${base}/approvals`,
      })),
      ...progress.map((p) => ({
        id: `pr-${p.id}`,
        kind: 'progress' as const,
        title: `${p.task.name}: +${Number(p.quantity)} ${p.task.unit}`,
        detail: p.note,
        actor: user.get(p.createdById) ?? null,
        projectName: p.task.project.name,
        at: p.createdAt.toISOString(),
        link: `${base}/p/${p.task.projectId}/task`,
      })),
      ...todos.map((t) => ({
        id: `td-${t.id}`,
        kind: 'todo_done' as const,
        title: `To-do done: ${t.title}`,
        detail: null,
        actor: t.completedById ? user.get(t.completedById) ?? null : null,
        projectName: t.project.name,
        at: t.completedAt!.toISOString(),
        link: `${base}/p/${t.projectId}/todo?open=${t.id}`,
      })),
      ...drawings.map((d) => ({
        id: `dw-${d.id}`,
        kind: 'drawing' as const,
        title: `${d.drawing.name} V${d.version} uploaded`,
        detail: d.notes,
        actor: d.createdById ? user.get(d.createdById) ?? null : null,
        projectName: d.drawing.project.name,
        at: d.createdAt.toISOString(),
        link: `${base}/p/${d.drawing.projectId}/design`,
      })),
    ];
    return items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, take);
  }

  // ===================== Project dashboard =====================

  async project(member: MemberContext, project: { id: string; startDate: Date | null; estimatedBudget: Prisma.Decimal | null }): Promise<ProjectDashboard> {
    const today = todayIso();
    const canFinance = hasPermission(member, 'finance', 'view');
    const canTeam = hasPermission(member, 'teamSchedule', 'view');
    const [financial, operational] = await Promise.all([
      canFinance ? this.projectFinancial(member, project, today) : null,
      this.projectOperational(member, project, today, canTeam),
    ]);
    return { financial, operational };
  }

  private async projectFinancial(member: MemberContext, project: { id: string; startDate: Date | null; estimatedBudget: Prisma.Decimal | null }, today: string) {
    const where = { projectId: project.id, ...POSTED };
    const [byType, byCode, parties, first, codes] = await Promise.all([
      this.prisma.transaction.groupBy({ by: ['type'], where, _sum: { total: true } }),
      this.prisma.transaction.groupBy({ by: ['costCodeId', 'type'], where: { ...where, type: { in: [...EXPENSE_TYPES, ...EXPENSE_CREDITS] } }, _sum: { total: true } }),
      this.partyBalances({ companyId: member.companyId, projectId: project.id }),
      this.prisma.transaction.findFirst({ where, orderBy: { date: 'asc' }, select: { date: true } }),
      this.prisma.costCode.findMany({ where: { companyId: member.companyId } }),
    ]);
    const get = (types: readonly string[]) => round2(byType.filter((r) => types.includes(r.type)).reduce((s, r) => s + Number(r._sum.total ?? 0), 0));
    const moneyIn = get(MONEY_IN_TYPES);
    const moneyOut = get(MONEY_OUT_TYPES);
    const expense = round2(get(EXPENSE_TYPES) - get(EXPENSE_CREDITS));
    const budget = project.estimatedBudget === null ? null : Number(project.estimatedBudget);

    // Cost codes; salaries carry none, so they get their own line, and uncoded bills/expenses another.
    const code = new Map(codes.map((c) => [c.id, c]));
    const lines = new Map<string, { code: string; name: string; amount: number }>();
    for (const r of byCode) {
      const key = r.type === 'salary' ? 'salary' : r.costCodeId ?? 'none';
      const c = r.costCodeId ? code.get(r.costCodeId) : null;
      const line = lines.get(key) ?? {
        code: r.type === 'salary' ? '—' : c?.code ?? '—',
        name: r.type === 'salary' ? 'Salaries' : c?.name ?? 'No cost code',
        amount: 0,
      };
      const sign = (EXPENSE_CREDITS as readonly string[]).includes(r.type) ? -1 : 1;
      line.amount = round2(line.amount + sign * Number(r._sum.total ?? 0));
      lines.set(key, line);
    }

    // Month by month in vs out, from the first entry (or project start) to this month, at most the last 12 months.
    const startMonth = [first?.date, project.startDate].filter(Boolean).map((d) => monthOf(d!)).sort()[0] ?? today.slice(0, 7);
    const months = monthsBetween(startMonth > today.slice(0, 7) ? today.slice(0, 7) : startMonth, today).slice(-12);
    const rows = await this.prisma.transaction.findMany({
      where: { ...where, date: { gte: dayDate(`${months[0]}-01`) }, type: { in: [...MONEY_IN_TYPES, ...MONEY_OUT_TYPES] } },
      select: { type: true, total: true, date: true },
    });
    const idx = new Map(months.map((m, i) => [m, i]));
    const mIn = months.map(() => 0);
    const mOut = months.map(() => 0);
    for (const r of rows) {
      const i = idx.get(monthOf(r.date));
      if (i === undefined) continue;
      if (MONEY_IN_TYPES.includes(r.type as TransactionKind)) mIn[i] += Number(r.total);
      else mOut[i] += Number(r.total);
    }

    const projectBalance = round2(moneyIn - moneyOut);
    return {
      estimatedBudget: budget,
      salesInvoiced: get(['sales_invoice']),
      expense,
      expensePct: budget ? round2((expense / budget) * 100) : null,
      moneyIn,
      moneyOut,
      projectBalance,
      receivables: parties.receivables,
      payables: parties.payables,
      netPosition: round2(projectBalance + parties.receivables - parties.payables),
      byCostCode: [...lines.values()].sort((a, b) => b.amount - a.amount),
      monthly: { months, moneyIn: mIn.map(round2), moneyOut: mOut.map(round2) },
    };
  }

  private async projectOperational(member: MemberContext, project: { id: string; startDate: Date | null }, today: string, canTeam: boolean) {
    const todayDate = dayDate(today);
    const tasks = await this.prisma.task.findMany({ where: { projectId: project.id, deletedAt: null } });
    const parents = new Set(tasks.map((t) => t.parentId).filter(Boolean));
    const leaves = tasks.filter((t) => !parents.has(t.id));
    const pct = (t: (typeof tasks)[number]) => Math.min(1, Number(t.doneQty) / Math.max(Number(t.plannedQty), 1e-9)) * 100;

    // Task status counts with the Tasks tab's rules.
    const counts = { total: leaves.length, completed: 0, inProgress: 0, delayed: 0, notStarted: 0 };
    const delayedTasks: ProjectDashboard['operational']['delayedTasks'] = [];
    for (const t of leaves) {
      const p = pct(t);
      if (p >= 100) counts.completed++;
      else if (t.endDate < todayDate) {
        counts.delayed++;
        delayedTasks.push({ id: t.id, name: t.name, endDate: isoDay(t.endDate), delayDays: Math.round((todayDate.getTime() - t.endDate.getTime()) / DAY), progress: round2(p) });
      } else if (p > 0) counts.inProgress++;
      else counts.notStarted++;
    }
    delayedTasks.sort((a, b) => b.delayDays - a.delayDays);

    const [progress, labourRows, workers, staff, todos, photos] = await Promise.all([
      this.progressSeries(project, leaves, today),
      this.prisma.attendance.findMany({
        where: { projectId: project.id, date: { gte: dayDate(addDaysIso(today, -29)), lte: todayDate }, status: { in: ['present', 'half_day'] } },
        select: { date: true, status: true },
      }),
      this.prisma.projectWorker.count({ where: { projectId: project.id, worker: { deletedAt: null } } }),
      canTeam
        ? this.prisma.staffAttendance.findMany({
            where: { projectId: project.id, date: todayDate },
            include: { member: { select: { user: { select: { name: true } } } } },
            orderBy: { punchIn: 'asc' },
          })
        : null,
      this.prisma.todo.findMany({
        where: { projectId: project.id, deletedAt: null, status: 'open' },
        orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
        take: 6,
        include: { assignee: { select: { user: { select: { name: true } } } } },
      }),
      this.prisma.fileObject.findMany({
        where: {
          projectId: project.id,
          deletedAt: null,
          mimeType: { startsWith: 'image/' },
          OR: [{ purpose: 'project_file' }, { purpose: 'attachment', ownerType: { in: ['task_progress', 'todo', 'todo_comment'] } }],
        },
        orderBy: { createdAt: 'desc' },
        take: 8,
      }),
    ]);

    const labourDays = daysInRange(addDaysIso(today, -29), today);
    const perDay = new Map<string, number>();
    for (const r of labourRows) perDay.set(isoDay(r.date), (perDay.get(isoDay(r.date)) ?? 0) + (r.status === 'half_day' ? 0.5 : 1));
    const sourceLabel: Record<string, string> = { task_progress: 'Task progress', todo: 'To-do', todo_comment: 'To-do comment' };

    return {
      progress,
      tasks: counts,
      delayedTasks: delayedTasks.slice(0, 5),
      labour: { days: labourDays, present: labourDays.map((d) => perDay.get(d) ?? 0), workers },
      staffToday: staff
        ? staff.map((s) => ({ memberId: s.memberId, name: s.member.user.name, status: s.status, punchIn: s.punchIn?.toISOString() ?? null }))
        : null,
      todos: todos.map((t) => ({
        id: t.id,
        title: t.title,
        dueDate: t.dueDate ? isoDay(t.dueDate) : null,
        overdue: !!t.dueDate && t.dueDate < todayDate,
        assignee: t.assignee?.user.name ?? null,
        priority: t.priority,
      })),
      photos: photos.map((f) => {
        const dto = this.files.toDto(f);
        return { id: f.id, name: dto.name, url: dto.url, source: f.ownerType ? sourceLabel[f.ownerType] ?? 'Attachment' : 'Files', createdAt: f.createdAt.toISOString() };
      }),
    };
  }

  /**
   * Cumulative progress at the end of each month: progress entries replayed up to that date, combined with the same
   * duration-weighted average of leaf tasks the project's live progress uses. Last 24 months at most.
   */
  private async progressSeries(
    project: { id: string; startDate: Date | null },
    leaves: { id: string; startDate: Date; endDate: Date; plannedQty: Prisma.Decimal; doneQty: Prisma.Decimal }[],
    today: string,
  ) {
    if (!leaves.length) return { months: [] as string[], values: [] as number[] };
    const entries = await this.prisma.taskProgress.findMany({ where: { taskId: { in: leaves.map((l) => l.id) } }, select: { taskId: true, date: true, quantity: true } });
    const firstDates = [project.startDate, ...leaves.map((l) => l.startDate), ...entries.map((e) => e.date)].filter(Boolean) as Date[];
    const start = monthOf(new Date(Math.min(...firstDates.map((d) => d.getTime()))));
    const months = monthsBetween(start > today.slice(0, 7) ? today.slice(0, 7) : start, today).slice(-24);
    const weight = leaves.reduce((s, l) => s + duration(l), 0);
    const current = today.slice(0, 7);
    const values = months.map((m) => {
      const end = monthEnd(m);
      const done = new Map<string, number>();
      // This month ends where the project is now (each task's recorded done quantity).
      if (m === current) for (const l of leaves) done.set(l.id, Number(l.doneQty));
      else for (const e of entries) if (e.date <= end) done.set(e.taskId, (done.get(e.taskId) ?? 0) + Number(e.quantity));
      const sum = leaves.reduce((s, l) => s + duration(l) * Math.min(1, (done.get(l.id) ?? 0) / Math.max(Number(l.plannedQty), 1e-9)), 0);
      return round2((sum / weight) * 100);
    });
    return { months, values };
  }
}
