import { BadRequestException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import {
  allocateByWeight,
  computePay,
  DEFAULT_TEMPLATE_COMPONENTS,
  DEFAULT_TEMPLATE_NAME,
  payrollMonthLabel,
  round2,
  summarizePayrollMonth,
  templateComponentsSchema,
  type PayrollDayStatus,
  type TemplateComponents,
} from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { ApprovalsService } from '../approvals/approvals.service.js';
import { NotificationsService } from '../approvals/notifications.service.js';
import { formatInr } from '../common/money.js';
import type { MemberContext } from '../common/request-context.js';
import type { Prisma } from '../generated/prisma/client.js';

type Tx = Prisma.TransactionClient;
type Db = PrismaService | Tx;

/** Today as YYYY-MM-DD in local time (dates in Offsite are calendar dates). */
export function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const isoOf = (d: Date) => d.toISOString().slice(0, 10);
export const monthStart = (month: string) => new Date(`${month}-01T00:00:00Z`);
export function monthEnd(month: string) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0));
}

/** A member is in payroll once they have a monthly salary or a daily rate. */
export const PAYABLE_MEMBER_WHERE = {
  status: 'active',
  OR: [
    { wageType: 'monthly', monthlySalary: { gt: 0 } },
    { wageType: 'daily', dailyRate: { gt: 0 } },
  ],
} satisfies Prisma.CompanyMemberWhereInput;

@Injectable()
export class PayrollService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly approvals: ApprovalsService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    // Approved: ready to pay. Rejected: back to draft so it can be corrected and submitted again.
    this.approvals.register('payroll_run', {
      onDecided: async ({ docId, status }, tx) => {
        await tx.payrollRun.update({
          where: { id: docId },
          data: status === 'approved' ? { status: 'approved', approvedAt: new Date() } : { status: 'draft', approvedAt: null },
        });
      },
    });
  }

  /** Every company has at least one template; the first is "Standard (PF + ESI)". */
  async ensureDefaultTemplate(companyId: string, db: Db = this.prisma) {
    const existing = await db.salaryTemplate.findFirst({ where: { companyId, deletedAt: null }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] });
    if (existing) return existing;
    return db.salaryTemplate.create({
      data: { companyId, name: DEFAULT_TEMPLATE_NAME, isDefault: true, components: DEFAULT_TEMPLATE_COMPONENTS as unknown as Prisma.InputJsonValue },
    });
  }

  /**
   * Works out every payable member's pay for the month from staff attendance, holidays and week-offs.
   * `keep` carries TDS, adjustments and notes over when a draft is recalculated.
   */
  async computeItems(companyId: string, month: string, keep = new Map<string, { tds: number; adjustment: number; note: string | null }>(), db: Db = this.prisma) {
    const from = monthStart(month);
    const to = monthEnd(month);
    const [company, members, attendance, holidays, advances, fallback] = await Promise.all([
      db.company.findUniqueOrThrow({ where: { id: companyId }, select: { weekOffDays: true } }),
      db.companyMember.findMany({ where: { companyId, ...PAYABLE_MEMBER_WHERE }, include: { salaryTemplate: true } }),
      db.staffAttendance.findMany({ where: { companyId, date: { gte: from, lte: to } } }),
      db.holiday.findMany({ where: { companyId, date: { gte: from, lte: to } } }),
      db.salaryAdvance.findMany({ where: { companyId, deletedAt: null, date: { lte: to } } }),
      this.ensureDefaultTemplate(companyId, db),
    ]);
    const holidaySet = new Set(holidays.map((h) => isoOf(h.date)));
    const today = todayIso();
    const byMember = new Map<string, Map<string, { status: PayrollDayStatus; overtimeHours: number; projectId: string | null; source: string }>>();
    for (const a of attendance) {
      const map = byMember.get(a.memberId) ?? new Map();
      map.set(isoOf(a.date), { status: a.status as PayrollDayStatus, overtimeHours: Number(a.overtimeHours), projectId: a.projectId, source: a.source });
      byMember.set(a.memberId, map);
    }
    const advanceDue = new Map<string, number>();
    for (const a of advances) {
      const outstanding = Number(a.amount) - Number(a.recovered);
      if (outstanding <= 0) continue;
      advanceDue.set(a.memberId, round2((advanceDue.get(a.memberId) ?? 0) + Math.min(Number(a.monthlyRecovery), outstanding)));
    }

    return members.map((m) => {
      const template = m.salaryTemplate && !m.salaryTemplate.deletedAt ? m.salaryTemplate : fallback;
      const components = templateComponentsSchema.parse(template.components) as TemplateComponents;
      const summary = summarizePayrollMonth({
        month,
        entries: byMember.get(m.id) ?? new Map(),
        holidays: holidaySet,
        weekOffDays: company.weekOffDays,
        today,
        joiningDate: m.joiningDate ? isoOf(m.joiningDate) : null,
      });
      const wageType = m.wageType === 'daily' ? 'daily' : 'monthly';
      const rate = Number(wageType === 'daily' ? m.dailyRate : m.monthlySalary);
      const kept = keep.get(m.id);
      const pay = computePay({
        wageType,
        rate,
        overtimeRate: Number(m.overtimeRate),
        components,
        summary,
        tds: kept?.tds,
        adjustment: kept?.adjustment,
        advanceDue: advanceDue.get(m.id) ?? 0,
      });
      return {
        memberId: m.id,
        wageType,
        rate,
        daysInMonth: summary.daysInMonth,
        presentDays: summary.presentDays,
        halfDays: summary.halfDays,
        paidLeaveDays: summary.paidLeaveDays,
        unpaidLeaveDays: summary.unpaidLeaveDays,
        absentDays: summary.absentDays,
        weekOffDays: summary.weekOffDays,
        holidayDays: summary.holidayDays,
        payableDays: pay.payableDays,
        overtimeHours: summary.overtimeHours,
        overtimePay: pay.overtimePay,
        earnings: pay.earnings as unknown as Prisma.InputJsonValue,
        deductions: pay.deductions as unknown as Prisma.InputJsonValue,
        gross: pay.gross,
        totalDeductions: pay.totalDeductions,
        advanceRecovery: pay.advanceRecovery,
        tds: pay.tds,
        adjustment: pay.adjustment,
        net: pay.net,
        note: kept?.note ?? null,
        projectDays: summary.projectDays as unknown as Prisma.InputJsonValue,
      };
    });
  }

  /** Run totals: gross includes overtime; deductions include TDS and advance recovery. */
  async refreshTotals(runId: string, db: Db = this.prisma) {
    const items = await db.payrollItem.findMany({ where: { runId } });
    const sum = (f: (i: (typeof items)[number]) => number) => round2(items.reduce((s, i) => s + f(i), 0));
    await db.payrollRun.update({
      where: { id: runId },
      data: {
        totalGross: sum((i) => Number(i.gross) + Number(i.overtimePay)),
        totalDeductions: sum((i) => Number(i.totalDeductions) + Number(i.tds) + Number(i.advanceRecovery)),
        totalNet: sum((i) => Number(i.net)),
      },
    });
  }

  async createRun(member: MemberContext, month: string, notes: string | null) {
    if (month > todayIso().slice(0, 7)) throw new BadRequestException({ message: 'You can’t run payroll for a future month', errors: [{ path: 'month', message: 'Pick this month or an earlier one' }] });
    if (await this.prisma.payrollRun.count({ where: { companyId: member.companyId, month } })) {
      throw new BadRequestException({ message: `There is already a payroll run for ${payrollMonthLabel(month)}`, errors: [{ path: 'month', message: 'Already run' }] });
    }
    const items = await this.computeItems(member.companyId, month);
    if (!items.length) throw new BadRequestException('Nobody has a salary set up yet. Add salaries in Salary setup first.');
    const run = await this.prisma.$transaction(async (tx) => {
      const r = await tx.payrollRun.create({ data: { companyId: member.companyId, month, notes, createdById: member.userId, items: { create: items } } });
      await this.refreshTotals(r.id, tx);
      return r;
    });
    return run.id;
  }

  async recalculate(runId: string, companyId: string) {
    const run = await this.prisma.payrollRun.findFirstOrThrow({ where: { id: runId, companyId }, include: { items: true } });
    const keep = new Map(run.items.map((i) => [i.memberId, { tds: Number(i.tds), adjustment: Number(i.adjustment), note: i.note }]));
    const items = await this.computeItems(companyId, run.month, keep);
    await this.prisma.$transaction(async (tx) => {
      await tx.payrollItem.deleteMany({ where: { runId } });
      await tx.payrollItem.createMany({ data: items.map((i) => ({ ...i, runId })) });
      await this.refreshTotals(runId, tx);
    });
  }

  async submit(member: MemberContext, runId: string) {
    return this.prisma.$transaction(async (tx) => {
      const run = await tx.payrollRun.findUniqueOrThrow({ where: { id: runId } });
      const status = await this.approvals.submit(
        {
          companyId: member.companyId,
          docType: 'payroll_run',
          docId: runId,
          title: `Payroll ${payrollMonthLabel(run.month)} · ${formatInr(Number(run.totalNet))}`,
          amount: Number(run.totalNet),
          link: `/c/${member.companyId}/payroll/runs/${runId}`,
          requestedBy: member,
        },
        tx,
      );
      await tx.payrollRun.update({
        where: { id: runId },
        data: status === 'approved' ? { status: 'approved', approvedAt: new Date() } : { status: 'pending_approval' },
      });
      return status;
    });
  }

  /**
   * Pays an approved run: posts salary transactions charged to projects in proportion to the days each person
   * worked there (office share has no project), recovers advances oldest first, and tells each person.
   */
  async pay(member: MemberContext, runId: string, p: { date: Date; accountId: string | null; paymentMode: string }) {
    const run = await this.prisma.payrollRun.findFirstOrThrow({ where: { id: runId, companyId: member.companyId }, include: { items: true } });
    if (run.status !== 'approved') throw new BadRequestException(run.status === 'paid' ? 'This run is already paid' : 'Get the run approved before paying it');
    if (p.accountId && !(await this.prisma.account.count({ where: { id: p.accountId, companyId: member.companyId, deletedAt: null } }))) {
      throw new BadRequestException({ message: 'Pick a valid account', errors: [{ path: 'accountId', message: 'Pick a valid account' }] });
    }
    const shares = new Map<string, number>();
    for (const item of run.items) {
      const parts = allocateByWeight(Number(item.net), item.projectDays as Record<string, number>);
      for (const [k, v] of Object.entries(parts)) shares.set(k, round2((shares.get(k) ?? 0) + v));
    }
    const label = payrollMonthLabel(run.month);
    await this.prisma.$transaction(async (tx) => {
      for (const [key, total] of shares) {
        if (total <= 0) continue;
        await tx.transaction.create({
          data: {
            companyId: member.companyId,
            projectId: key === 'office' ? null : key,
            type: 'salary',
            date: p.date,
            accountId: p.accountId,
            paymentMode: p.paymentMode,
            reference: `PAYROLL-${run.month}`,
            notes: `Salary ${label}`,
            subtotal: total,
            total,
            approvalStatus: 'approved',
            createdById: member.userId,
          },
        });
      }
      for (const item of run.items) {
        let left = Number(item.advanceRecovery);
        if (left <= 0) continue;
        const advances = await tx.salaryAdvance.findMany({ where: { memberId: item.memberId, deletedAt: null }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] });
        for (const a of advances) {
          const outstanding = round2(Number(a.amount) - Number(a.recovered));
          if (outstanding <= 0 || left <= 0) continue;
          const take = Math.min(outstanding, left);
          await tx.salaryAdvance.update({ where: { id: a.id }, data: { recovered: round2(Number(a.recovered) + take) } });
          left = round2(left - take);
        }
      }
      await tx.payrollRun.update({ where: { id: runId }, data: { status: 'paid', paidAt: new Date(), accountId: p.accountId } });
    });
    await this.notifications.notify(
      member.companyId,
      run.items.map((i) => i.memberId),
      { type: 'payslip_ready', title: `Your payslip for ${label} is ready`, link: `/c/${member.companyId}/me` },
    );
  }

  async findRun(companyId: string, runId: string) {
    const run = await this.prisma.payrollRun.findFirst({ where: { id: runId, companyId } });
    if (!run) throw new NotFoundException('Payroll run not found');
    return run;
  }
}

