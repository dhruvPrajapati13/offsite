/** Team & payroll reports: staff attendance (Team Schedule "view"), labour and salary (Payroll "view"). */
import {
  ATTENDANCE_STATUS_LABELS,
  daysInRange,
  dayStatus,
  monthRange,
  payrollMonthLabel,
  round2,
  STAFF_STATUS_CODES,
  type StaffStatus,
} from '@offsite/shared';
import { groupRows } from '../../common/group-rows.js';
import { todayIso } from '../../common/today.js';
import { loadCalendar } from '../../team/calendar.js';
import { iso, money, type ReportContext, type ReportDef } from '../registry.js';

const TEAM = [{ module: 'teamSchedule' as const, action: 'view' as const }];
const PAYROLL = [{ module: 'payroll' as const, action: 'view' as const }];
const OFFICE = 'Company (office)';
const STATUS_ORDER: StaffStatus[] = ['present', 'half_day', 'paid_leave', 'unpaid_leave', 'absent', 'week_off', 'holiday'];

/** The month to report: the month filter, else the month the period ends in. */
const reportMonth = (ctx: ReportContext) => ctx.q.month ?? ctx.q.to.slice(0, 7);
const dayCols = (days: string[]) => days.map((d) => ({ key: `d${d.slice(8)}`, label: String(Number(d.slice(8))), type: 'text' as const }));

/** The projects and workers behind attendance rows, each loaded once however many days they have. */
async function labourNames(ctx: ReportContext, rows: { projectId: string; workerId: string }[]) {
  const [projects, workers] = await Promise.all([
    ctx.prisma.project.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.projectId))] } }, select: { id: true, name: true } }),
    ctx.prisma.worker.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.workerId))] } }, select: { id: true, partyId: true, name: true, trade: true, contractor: { select: { name: true } } } }),
  ]);
  return { projects: new Map(projects.map((p) => [p.id, p.name])), workers: new Map(workers.map((w) => [w.id, w])) };
}

const attendanceRegister: ReportDef = {
  key: 'attendance-register',
  group: 'team',
  title: 'Attendance register',
  description: 'Staff attendance for a month, day by day, with totals per person.',
  filters: ['month', 'member'],
  needs: TEAM,
  async run(ctx) {
    const month = reportMonth(ctx);
    const { from, to } = monthRange(month);
    const days = daysInRange(from, to);
    const [members, entries, cal] = await Promise.all([
      ctx.prisma.companyMember.findMany({
        where: { companyId: ctx.member.companyId, status: 'active', ...(ctx.q.memberId ? { id: ctx.q.memberId } : {}) },
        select: { id: true, designation: true, user: { select: { name: true } } },
        orderBy: { user: { name: 'asc' } },
      }),
      ctx.prisma.staffAttendance.findMany({
        where: { companyId: ctx.member.companyId, date: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) } },
        select: { memberId: true, date: true, status: true, overtimeHours: true },
      }),
      loadCalendar(ctx.prisma, ctx.member.companyId, from, to),
    ]);
    const byKey = new Map(entries.map((e) => [`${e.memberId}:${iso(e.date)}`, e]));
    const today = todayIso();
    const rows = members.map((m) => {
      const row: Record<string, string | number | null> = { name: m.user.name, designation: m.designation };
      const count: Record<string, number> = { present: 0, half_day: 0, paid_leave: 0, unpaid_leave: 0, absent: 0, week_off: 0, holiday: 0, unmarked: 0 };
      let ot = 0;
      for (const d of days) {
        const e = byKey.get(`${m.id}:${d}`);
        const status = dayStatus(e ? { status: e.status as StaffStatus } : null, d, cal);
        if (e) ot += Number(e.overtimeHours);
        if (status) count[status]++;
        else if (d <= today) count.unmarked++;
        row[`d${d.slice(8)}`] = status ? STAFF_STATUS_CODES[status] : d <= today ? '·' : '';
      }
      return { ...row, ...count, ot: round2(ot) };
    });
    return {
      columns: [
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'designation', label: 'Designation', type: 'text' },
        ...dayCols(days),
        { key: 'present', label: 'P', type: 'number', total: true },
        { key: 'half_day', label: 'H', type: 'number', total: true },
        { key: 'paid_leave', label: 'PL', type: 'number', total: true },
        { key: 'unpaid_leave', label: 'UL', type: 'number', total: true },
        { key: 'absent', label: 'A', type: 'number', total: true },
        { key: 'week_off', label: 'WO', type: 'number', total: true },
        { key: 'holiday', label: 'HO', type: 'number', total: true },
        { key: 'unmarked', label: 'Not marked', type: 'number', total: true },
        { key: 'ot', label: 'OT hours', type: 'number', total: true },
      ],
      rows,
      notes: [
        `${payrollMonthLabel(month)}. ${STATUS_ORDER.map((s) => `${STAFF_STATUS_CODES[s]} ${s.replace('_', ' ')}`).join(' · ')} · “·” not marked.`,
        'Days with no entry take the holiday or weekly off from the company calendar.',
      ],
    };
  },
};

const musterRoll: ReportDef = {
  key: 'muster-roll',
  group: 'team',
  title: 'Labour muster roll',
  description: 'Named labour on each project for a month, day by day, with man-days and wages.',
  filters: ['month', 'project'],
  needs: TEAM,
  async run(ctx) {
    const month = reportMonth(ctx);
    const { from, to } = monthRange(month);
    const days = daysInRange(from, to);
    const entries = await ctx.prisma.attendance.findMany({
      where: { projectId: { in: ctx.projectIds }, date: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) } },
      select: { projectId: true, workerId: true, date: true, status: true, overtimeHours: true, wage: true },
    });
    const names = await labourNames(ctx, entries);
    const groups = groupRows(entries, (e) => `${e.projectId}:${e.workerId}`);
    const codes = { present: 'P', half_day: 'H', absent: 'A' } as const;
    const rows = [...groups.values()]
      .map((list) => ({ project: names.projects.get(list[0].projectId)!, worker: names.workers.get(list[0].workerId)!, list }))
      .sort((a, b) => a.project.localeCompare(b.project) || a.worker.name.localeCompare(b.worker.name))
      .map((g) => {
        const byDay = new Map(g.list.map((e) => [iso(e.date)!, e]));
        const row: Record<string, string | number | null> = { project: g.project, worker: g.worker.name, trade: g.worker.trade, contractor: g.worker.contractor?.name ?? 'Direct' };
        for (const d of days) {
          const e = byDay.get(d);
          row[`d${d.slice(8)}`] = e ? codes[e.status] : '';
        }
        const manDays = g.list.reduce((s, e) => s + (e.status === 'present' ? 1 : e.status === 'half_day' ? 0.5 : 0), 0);
        return {
          ...row,
          manDays,
          ot: round2(g.list.reduce((s, e) => s + Number(e.overtimeHours), 0)),
          wages: round2(g.list.reduce((s, e) => s + money(e.wage), 0)),
        };
      });
    return {
      columns: [
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'worker', label: 'Worker', type: 'text' },
        { key: 'trade', label: 'Trade', type: 'text' },
        { key: 'contractor', label: 'Contractor', type: 'text' },
        ...dayCols(days),
        { key: 'manDays', label: 'Man-days', type: 'number', total: true },
        { key: 'ot', label: 'OT hours', type: 'number', total: true },
        { key: 'wages', label: 'Wages', type: 'money', total: true },
      ],
      rows,
      notes: [`${payrollMonthLabel(month)}. ${Object.entries(ATTENDANCE_STATUS_LABELS).map(([k, v]) => `${codes[k as keyof typeof codes]} ${v.toLowerCase()}`).join(' · ')}.`],
    };
  },
};

const leaveReport: ReportDef = {
  key: 'leave-report',
  group: 'team',
  title: 'Leave report',
  description: 'Leave applications overlapping the period, with days, type and status.',
  filters: ['dateRange', 'member'],
  defaultRange: 'fy',
  needs: TEAM,
  async run(ctx) {
    const rows = await ctx.prisma.leaveRequest.findMany({
      where: {
        companyId: ctx.member.companyId,
        fromDate: { lte: ctx.dateWhere.lte },
        toDate: { gte: ctx.dateWhere.gte },
        ...(ctx.q.memberId ? { memberId: ctx.q.memberId } : {}),
      },
      include: { member: { select: { user: { select: { name: true } } } }, leaveType: { select: { name: true, paid: true } } },
      orderBy: [{ fromDate: 'asc' }],
    });
    const statusLabel = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected' } as const;
    return {
      columns: [
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'type', label: 'Leave type', type: 'text' },
        { key: 'paid', label: 'Paid', type: 'text' },
        { key: 'from', label: 'From', type: 'date' },
        { key: 'to', label: 'To', type: 'date' },
        { key: 'days', label: 'Days', type: 'number', total: true },
        { key: 'status', label: 'Status', type: 'text' },
        { key: 'reason', label: 'Reason', type: 'text' },
        { key: 'applied', label: 'Applied on', type: 'date' },
      ],
      rows: rows.map((r) => ({
        name: r.member.user.name,
        type: `${r.leaveType.name}${r.halfDay ? ' (half day)' : ''}`,
        paid: r.leaveType.paid ? 'Yes' : 'No',
        from: iso(r.fromDate),
        to: iso(r.toDate),
        days: Number(r.days),
        status: statusLabel[r.status],
        reason: r.reason,
        applied: iso(r.createdAt),
      })),
      notes: ['Days count working days only (no week-offs or holidays). Totals include pending and rejected requests.'],
    };
  },
};

const salaryRegister: ReportDef = {
  key: 'salary-register',
  group: 'team',
  title: 'Salary register',
  description: 'A month’s payroll per person: payable days, earnings, deductions and net pay.',
  filters: ['month'],
  monthDefault: 'none',
  needs: PAYROLL,
  async run(ctx) {
    const run = ctx.q.month
      ? await ctx.prisma.payrollRun.findFirst({ where: { companyId: ctx.member.companyId, month: ctx.q.month } })
      : await ctx.prisma.payrollRun.findFirst({ where: { companyId: ctx.member.companyId }, orderBy: { month: 'desc' } });
    if (!run) {
      return { columns: [{ key: 'name', label: 'Name', type: 'text' }], rows: [], notes: ['No payroll run for this month yet. Create one in Payroll › Payroll runs.'] };
    }
    const items = await ctx.prisma.payrollItem.findMany({
      where: { runId: run.id },
      include: { member: { select: { designation: true, uan: true, user: { select: { name: true } } } } },
      orderBy: { member: { user: { name: 'asc' } } },
    });
    const status = { draft: 'Draft', pending_approval: 'Awaiting approval', approved: 'Approved, not paid', paid: 'Paid' } as const;
    const sumBy = (lines: unknown, match: (n: string) => boolean) => round2(((lines as { name: string; amount: number }[]) ?? []).filter((l) => match(l.name.toLowerCase())).reduce((s, l) => s + l.amount, 0));
    return {
      columns: [
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'designation', label: 'Designation', type: 'text' },
        { key: 'uan', label: 'UAN', type: 'text' },
        { key: 'payableDays', label: 'Payable days', type: 'number', total: true },
        { key: 'gross', label: 'Gross', type: 'money', total: true },
        { key: 'overtime', label: 'Overtime', type: 'money', total: true },
        { key: 'pf', label: 'PF', type: 'money', total: true },
        { key: 'esi', label: 'ESI', type: 'money', total: true },
        { key: 'otherDeductions', label: 'Other deductions', type: 'money', total: true },
        { key: 'tds', label: 'TDS', type: 'money', total: true },
        { key: 'advance', label: 'Advance recovered', type: 'money', total: true },
        { key: 'adjustment', label: 'Adjustment', type: 'money', total: true },
        { key: 'net', label: 'Net pay', type: 'money', total: true },
      ],
      rows: items.map((i) => {
        const pf = sumBy(i.deductions, (n) => n.includes('provident') || n === 'pf' || n.startsWith('pf'));
        const esi = sumBy(i.deductions, (n) => n.includes('esi'));
        return {
          name: i.member.user.name,
          designation: i.member.designation,
          uan: i.member.uan,
          payableDays: Number(i.payableDays),
          gross: money(i.gross),
          overtime: money(i.overtimePay),
          pf,
          esi,
          otherDeductions: round2(money(i.totalDeductions) - pf - esi),
          tds: money(i.tds),
          advance: money(i.advanceRecovery),
          adjustment: money(i.adjustment),
          net: money(i.net),
        };
      }),
      summary: ctx.q.month ? undefined : `${payrollMonthLabel(run.month)} (latest run)`,
      notes: [`${payrollMonthLabel(run.month)} · ${status[run.status]}${run.paidAt ? ` on ${iso(run.paidAt)}` : ''}.`],
    };
  },
};

const payrollByProject: ReportDef = {
  key: 'payroll-by-project',
  group: 'team',
  title: 'Payroll cost by project',
  description: 'Salaries paid in the period, charged to projects by the days each person worked there.',
  filters: ['dateRange', 'project'],
  defaultRange: 'fy',
  needs: PAYROLL,
  async run(ctx) {
    const sums = await ctx.prisma.transaction.groupBy({
      by: ['projectId'],
      where: { ...ctx.txScope, type: 'salary', date: ctx.dateWhere },
      _sum: { total: true },
      _count: { _all: true },
    });
    const projects = await ctx.prisma.project.findMany({ where: { id: { in: sums.map((s) => s.projectId).filter(Boolean) as string[] } }, select: { id: true, name: true } });
    const name = new Map(projects.map((p) => [p.id, p.name]));
    const grand = sums.reduce((s, r) => s + money(r._sum.total), 0);
    return {
      columns: [
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'entries', label: 'Salary postings', type: 'number', total: true },
        { key: 'amount', label: 'Salary cost', type: 'money', total: true },
        { key: 'share', label: 'Share', type: 'percent' },
      ],
      rows: sums
        .map((s) => ({
          project: s.projectId ? name.get(s.projectId) ?? 'Removed project' : OFFICE,
          entries: s._count._all,
          amount: money(s._sum.total),
          share: grand ? round2((money(s._sum.total) / grand) * 100) : 0,
        }))
        .sort((a, b) => b.amount - a.amount),
      notes: ['Only paid payroll runs post salary entries. Salary advances are not included.'],
    };
  },
};

const contractorPayable: ReportDef = {
  key: 'contractor-payable',
  group: 'team',
  title: 'Labour contractor payable',
  description: 'Labour wages per contractor and project in the period: billed and still to bill.',
  filters: ['dateRange', 'project', 'party'],
  defaultRange: 'month',
  needs: PAYROLL,
  async run(ctx) {
    // Added up per worker in the database: a long period holds tens of thousands of days.
    const sums = await ctx.prisma.attendance.groupBy({
      by: ['projectId', 'workerId', 'status', 'settlementId'],
      where: {
        projectId: { in: ctx.projectIds },
        date: ctx.dateWhere,
        status: { not: 'absent' },
        ...(ctx.q.partyId ? { worker: { partyId: ctx.q.partyId } } : {}),
      },
      _sum: { wage: true },
      _count: { _all: true },
    });
    const names = await labourNames(ctx, sums);
    const groups = new Map<string, { contractor: string; project: string; workers: Set<string>; manDays: number; billed: number; unbilled: number }>();
    for (const s of sums) {
      const worker = names.workers.get(s.workerId)!;
      const k = `${worker.partyId ?? 'direct'}:${s.projectId}`;
      const g = groups.get(k) ?? { contractor: worker.contractor?.name ?? 'Direct (no contractor)', project: names.projects.get(s.projectId)!, workers: new Set(), manDays: 0, billed: 0, unbilled: 0 };
      g.workers.add(s.workerId);
      g.manDays += (s.status === 'half_day' ? 0.5 : 1) * s._count._all;
      if (s.settlementId) g.billed += money(s._sum.wage);
      else g.unbilled += money(s._sum.wage);
      groups.set(k, g);
    }
    return {
      columns: [
        { key: 'contractor', label: 'Contractor', type: 'text' },
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'workers', label: 'Workers', type: 'number' },
        { key: 'manDays', label: 'Man-days', type: 'number', total: true },
        { key: 'wages', label: 'Wages', type: 'money', total: true },
        { key: 'billed', label: 'Billed', type: 'money', total: true },
        { key: 'unbilled', label: 'Still to bill', type: 'money', total: true },
      ],
      rows: [...groups.values()]
        .sort((a, b) => a.contractor.localeCompare(b.contractor) || a.project.localeCompare(b.project))
        .map((g) => ({
          contractor: g.contractor,
          project: g.project,
          workers: g.workers.size,
          manDays: g.manDays,
          wages: round2(g.billed + g.unbilled),
          billed: round2(g.billed),
          unbilled: round2(g.unbilled),
        })),
      notes: ['Wages are worked out on the attendance days. Bill unbilled wages from Payroll › Labour contractors.'],
    };
  },
};

export const TEAM_REPORTS: ReportDef[] = [attendanceRegister, musterRoll, leaveReport, salaryRegister, payrollByProject, contractorPayable];
