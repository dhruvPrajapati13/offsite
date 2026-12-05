/**
 * Payroll demo data: the Standard (PF + ESI) template, pay details for the demo staff, a salary advance and a
 * paid payroll run for last month (computed from the staff attendance the Team Schedule seed wrote).
 * Runs once per company (skipped if it already has a payroll run).
 */
import {
  allocateByWeight,
  computePay,
  DEFAULT_TEMPLATE_COMPONENTS,
  DEFAULT_TEMPLATE_NAME,
  payrollMonthLabel,
  round2,
  summarizePayrollMonth,
  type PayrollDayStatus,
} from '@offsite/shared';
import type { Prisma, PrismaClient } from '../src/generated/prisma/client.js';

const PAY: Record<string, { salary: number; ot: number; bank: string; account: string; ifsc: string; pan: string; uan: string }> = {
  'admin@offsite.test': { salary: 120000, ot: 0, bank: 'HDFC Bank', account: '50100234567811', ifsc: 'HDFC0001234', pan: 'AKMPM4521K', uan: '101234567801' },
  'pm@offsite.test': { salary: 85000, ot: 0, bank: 'HDFC Bank', account: '50100234567822', ifsc: 'HDFC0001234', pan: 'BQSPS7781L', uan: '101234567802' },
  'site@offsite.test': { salary: 45000, ot: 250, bank: 'State Bank of India', account: '38912345670', ifsc: 'SBIN0004321', pan: 'CVRPV3348M', uan: '101234567803' },
  'accounts@offsite.test': { salary: 55000, ot: 0, bank: 'ICICI Bank', account: '012301234567', ifsc: 'ICIC0000123', pan: 'DGNPG9902N', uan: '101234567804' },
  'hr@offsite.test': { salary: 50000, ot: 0, bank: 'Axis Bank', account: '917010012345678', ifsc: 'UTIB0000456', pan: 'EJKPJ1203P', uan: '101234567805' },
};

const iso = (d: Date) => d.toISOString().slice(0, 10);

export async function seedPayroll(prisma: PrismaClient, companyId: string) {
  if (await prisma.payrollRun.count({ where: { companyId } })) return false;
  // Opening Payroll creates the default template, so reuse it if it's already there.
  const template =
    (await prisma.salaryTemplate.findFirst({ where: { companyId, deletedAt: null, isDefault: true } })) ??
    (await prisma.salaryTemplate.create({
      data: { companyId, name: DEFAULT_TEMPLATE_NAME, isDefault: true, components: DEFAULT_TEMPLATE_COMPONENTS as unknown as Prisma.InputJsonValue },
    }));

  const members = await prisma.companyMember.findMany({ where: { companyId, status: 'active' }, include: { user: true } });
  for (const m of members) {
    const p = PAY[m.user.email];
    if (!p) continue;
    await prisma.companyMember.update({
      where: { id: m.id },
      data: {
        wageType: 'monthly',
        monthlySalary: p.salary,
        overtimeRate: p.ot,
        salaryTemplateId: template.id,
        bankName: p.bank,
        bankAccount: p.account,
        ifsc: p.ifsc,
        pan: p.pan,
        uan: p.uan,
      },
    });
  }

  // Last full month.
  const now = new Date();
  const prev = new Date(Date.UTC(now.getFullYear(), now.getMonth() - 1, 1));
  const month = iso(prev).slice(0, 7);
  const monthEnd = new Date(Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth() + 1, 0));
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const bank = await prisma.account.findFirst({ where: { companyId, deletedAt: null, type: 'bank' }, orderBy: { createdAt: 'asc' } });
  const admin = members.find((m) => m.user.email === 'admin@offsite.test');
  const accounts = members.find((m) => m.user.email === 'accounts@offsite.test') ?? admin;

  // A salary advance to the site engineer on the 10th of last month, recovered ₹2,500 a month.
  const site = members.find((m) => m.user.email === 'site@offsite.test');
  if (site && !(await prisma.salaryAdvance.count({ where: { companyId } }))) {
    const date = new Date(Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth(), 10));
    const t = await prisma.transaction.create({
      data: {
        companyId,
        type: 'salary_advance',
        date,
        accountId: bank?.id ?? null,
        notes: `Salary advance to ${site.user.name}: family function`,
        subtotal: 10000,
        total: 10000,
        approvalStatus: 'approved',
        createdById: accounts?.userId,
      },
    });
    await prisma.salaryAdvance.create({
      data: { companyId, memberId: site.id, date, amount: 10000, monthlyRecovery: 2500, note: 'Family function', accountId: bank?.id ?? null, transactionId: t.id, createdById: accounts?.userId },
    });
  }

  // The paid run for last month.
  const [company, payable, attendance, holidays, advances] = await Promise.all([
    prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { weekOffDays: true } }),
    prisma.companyMember.findMany({ where: { companyId, status: 'active', wageType: 'monthly', monthlySalary: { gt: 0 } } }),
    prisma.staffAttendance.findMany({ where: { companyId, date: { gte: prev, lte: monthEnd } } }),
    prisma.holiday.findMany({ where: { companyId, date: { gte: prev, lte: monthEnd } } }),
    prisma.salaryAdvance.findMany({ where: { companyId, deletedAt: null, date: { lte: monthEnd } } }),
  ]);
  if (!payable.length) return true;
  const holidaySet = new Set(holidays.map((h) => iso(h.date)));
  const items = payable.map((m) => {
    const entries = new Map(
      attendance
        .filter((a) => a.memberId === m.id)
        .map((a) => [iso(a.date), { status: a.status as PayrollDayStatus, overtimeHours: Number(a.overtimeHours), projectId: a.projectId, source: a.source }]),
    );
    const summary = summarizePayrollMonth({ month, entries, holidays: holidaySet, weekOffDays: company.weekOffDays, today, joiningDate: m.joiningDate ? iso(m.joiningDate) : null });
    const due = advances.filter((a) => a.memberId === m.id).reduce((s, a) => s + Math.min(Number(a.monthlyRecovery), Number(a.amount) - Number(a.recovered)), 0);
    const pay = computePay({ wageType: 'monthly', rate: Number(m.monthlySalary), overtimeRate: Number(m.overtimeRate), components: DEFAULT_TEMPLATE_COMPONENTS, summary, advanceDue: due });
    return { m, summary, pay };
  });
  const paidAt = new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1, 6));
  await prisma.payrollRun.create({
    data: {
      companyId,
      month,
      status: 'paid',
      totalGross: round2(items.reduce((s, i) => s + i.pay.gross + i.pay.overtimePay, 0)),
      totalDeductions: round2(items.reduce((s, i) => s + i.pay.totalDeductions + i.pay.tds + i.pay.advanceRecovery, 0)),
      totalNet: round2(items.reduce((s, i) => s + i.pay.net, 0)),
      accountId: bank?.id ?? null,
      createdById: accounts?.userId,
      approvedAt: paidAt,
      paidAt,
      items: {
        create: items.map(({ m, summary: s, pay }) => ({
          memberId: m.id,
          wageType: 'monthly',
          rate: Number(m.monthlySalary),
          daysInMonth: s.daysInMonth,
          presentDays: s.presentDays,
          halfDays: s.halfDays,
          paidLeaveDays: s.paidLeaveDays,
          unpaidLeaveDays: s.unpaidLeaveDays,
          absentDays: s.absentDays,
          weekOffDays: s.weekOffDays,
          holidayDays: s.holidayDays,
          payableDays: pay.payableDays,
          overtimeHours: s.overtimeHours,
          overtimePay: pay.overtimePay,
          earnings: pay.earnings as unknown as Prisma.InputJsonValue,
          deductions: pay.deductions as unknown as Prisma.InputJsonValue,
          gross: pay.gross,
          totalDeductions: pay.totalDeductions,
          advanceRecovery: pay.advanceRecovery,
          tds: 0,
          adjustment: 0,
          net: pay.net,
          projectDays: s.projectDays as unknown as Prisma.InputJsonValue,
        })),
      },
    },
  });

  // Salary charged to projects by days worked there, and advance recovery.
  const shares = new Map<string, number>();
  for (const { pay, summary } of items) {
    for (const [k, v] of Object.entries(allocateByWeight(pay.net, summary.projectDays))) shares.set(k, round2((shares.get(k) ?? 0) + v));
  }
  for (const [key, total] of shares) {
    if (total <= 0) continue;
    await prisma.transaction.create({
      data: {
        companyId,
        projectId: key === 'office' ? null : key,
        type: 'salary',
        date: paidAt,
        accountId: bank?.id ?? null,
        paymentMode: 'bank_transfer',
        reference: `PAYROLL-${month}`,
        notes: `Salary ${payrollMonthLabel(month)}`,
        subtotal: total,
        total,
        approvalStatus: 'approved',
        createdById: accounts?.userId,
      },
    });
  }
  for (const { m, pay } of items) {
    if (pay.advanceRecovery <= 0) continue;
    const adv = await prisma.salaryAdvance.findFirst({ where: { memberId: m.id, deletedAt: null }, orderBy: { date: 'asc' } });
    if (adv) await prisma.salaryAdvance.update({ where: { id: adv.id }, data: { recovered: pay.advanceRecovery } });
  }
  await prisma.notification.createMany({
    data: items.map(({ m }) => ({ companyId, memberId: m.id, type: 'payslip_ready', title: `Your payslip for ${payrollMonthLabel(month)} is ready`, link: `/c/${companyId}/me` })),
  });

  return true;
}
