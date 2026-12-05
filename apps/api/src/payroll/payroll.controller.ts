import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import {
  contractorRangeSchema,
  contractorSettleSchema,
  payrollItemUpdateSchema,
  payrollMonthLabel,
  payrollPaySchema,
  payrollRunCreateSchema,
  round2,
  salaryAdvanceSchema,
  salaryTemplateSchema,
  staffPaySchema,
  transactionSchema,
  type PayLine,
} from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../common/audit.service.js';
import { isoDate, num } from '../common/assert.js';
import { CurrentMember, hasPermission, projectAccessWhere, RequirePermission, type MemberContext } from '../common/request-context.js';
import { getAccessibleProject } from '../common/project-access.js';
import { FilesService } from '../files/files.service.js';
import { TransactionsService } from '../transactions/transactions.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { monthEnd, PayrollService } from './payroll.service.js';

const uuid = { schema: z.uuid() };
type ItemRow = Prisma.PayrollItemGetPayload<object>;

const fmtDate = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });

/**
 * Payroll: salary templates, salary setup, monthly runs (compute → review → approve → pay), salary advances,
 * payslips and labour contractor settlement. Module permission "payroll"; payslips and "my payslips" are
 * open to the person they belong to.
 */
@Controller('companies/:companyId/payroll')
export class PayrollController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payroll: PayrollService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
    private readonly transactions: TransactionsService,
  ) {}

  // ---------- Salary templates ----------

  @Get('templates')
  @RequirePermission('payroll', 'view')
  async templates(@CurrentMember() member: MemberContext) {
    await this.payroll.ensureDefaultTemplate(member.companyId);
    const rows = await this.prisma.salaryTemplate.findMany({
      where: { companyId: member.companyId, deletedAt: null },
      include: { _count: { select: { members: { where: { status: 'active' } } } } },
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
    });
    return rows.map((t) => ({ id: t.id, name: t.name, isDefault: t.isDefault, components: t.components, memberCount: t._count.members }));
  }

  @Post('templates')
  @RequirePermission('payroll', 'edit')
  async createTemplate(@CurrentMember() member: MemberContext, @Body({ schema: salaryTemplateSchema }) body: z.output<typeof salaryTemplateSchema>) {
    const t = await this.prisma.$transaction(async (tx) => {
      if (body.isDefault) await tx.salaryTemplate.updateMany({ where: { companyId: member.companyId }, data: { isDefault: false } });
      return tx.salaryTemplate.create({ data: { companyId: member.companyId, name: body.name, isDefault: body.isDefault, components: body.components } });
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'salary_template', entityId: t.id, action: 'create', changes: body });
    return { id: t.id };
  }

  @Patch('templates/:templateId')
  @RequirePermission('payroll', 'edit')
  async updateTemplate(
    @CurrentMember() member: MemberContext,
    @Param('templateId', uuid) templateId: string,
    @Body({ schema: salaryTemplateSchema }) body: z.output<typeof salaryTemplateSchema>,
  ) {
    const existing = await this.findTemplate(member, templateId);
    await this.prisma.$transaction(async (tx) => {
      if (body.isDefault) await tx.salaryTemplate.updateMany({ where: { companyId: member.companyId, id: { not: templateId } }, data: { isDefault: false } });
      // Keep one default: unticking the default isn't possible without picking another.
      await tx.salaryTemplate.update({ where: { id: templateId }, data: { name: body.name, isDefault: body.isDefault || existing.isDefault, components: body.components } });
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'salary_template', entityId: templateId, action: 'update', changes: body });
    return { id: templateId };
  }

  /** People on a deleted template fall back to the default one. */
  @Delete('templates/:templateId')
  @RequirePermission('payroll', 'edit')
  @HttpCode(204)
  async deleteTemplate(@CurrentMember() member: MemberContext, @Param('templateId', uuid) templateId: string) {
    const t = await this.findTemplate(member, templateId);
    if (t.isDefault) throw new BadRequestException('Make another template the default before deleting this one');
    await this.prisma.$transaction([
      this.prisma.companyMember.updateMany({ where: { salaryTemplateId: templateId }, data: { salaryTemplateId: null } }),
      this.prisma.salaryTemplate.update({ where: { id: templateId }, data: { deletedAt: new Date() } }),
    ]);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'salary_template', entityId: templateId, action: 'delete' });
  }

  // ---------- Salary setup ----------

  @Get('staff')
  @RequirePermission('payroll', 'view')
  async staff(@CurrentMember() member: MemberContext) {
    const rows = await this.prisma.companyMember.findMany({
      where: { companyId: member.companyId, status: 'active' },
      include: { user: { select: { name: true, email: true } }, role: { select: { name: true } }, salaryTemplate: { select: { id: true, name: true, deletedAt: true } } },
    });
    const advances = await this.prisma.salaryAdvance.findMany({ where: { companyId: member.companyId, deletedAt: null } });
    const outstanding = new Map<string, number>();
    for (const a of advances) outstanding.set(a.memberId, round2((outstanding.get(a.memberId) ?? 0) + Number(a.amount) - Number(a.recovered)));
    return rows
      .map((m) => ({
        memberId: m.id,
        name: m.user.name,
        email: m.user.email,
        roleName: m.role.name,
        designation: m.designation,
        wageType: m.wageType,
        monthlySalary: num(m.monthlySalary),
        dailyRate: num(m.dailyRate),
        overtimeRate: num(m.overtimeRate)!,
        salaryTemplate: m.salaryTemplate && !m.salaryTemplate.deletedAt ? { id: m.salaryTemplate.id, name: m.salaryTemplate.name } : null,
        bankName: m.bankName,
        bankAccount: m.bankAccount,
        ifsc: m.ifsc,
        pan: m.pan,
        uan: m.uan,
        esiNumber: m.esiNumber,
        configured: (m.wageType === 'daily' ? Number(m.dailyRate ?? 0) : Number(m.monthlySalary ?? 0)) > 0,
        advanceOutstanding: outstanding.get(m.id) ?? 0,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  @Patch('staff/:memberId')
  @RequirePermission('payroll', 'edit')
  async updateStaff(@CurrentMember() member: MemberContext, @Param('memberId', uuid) memberId: string, @Body({ schema: staffPaySchema }) body: z.output<typeof staffPaySchema>) {
    const target = await this.prisma.companyMember.findFirst({ where: { id: memberId, companyId: member.companyId, status: 'active' } });
    if (!target) throw new NotFoundException('Person not found');
    if (body.salaryTemplateId) await this.findTemplate(member, body.salaryTemplateId);
    await this.prisma.companyMember.update({
      where: { id: memberId },
      data: {
        ...body,
        monthlySalary: body.wageType === 'monthly' ? body.monthlySalary : null,
        dailyRate: body.wageType === 'daily' ? body.dailyRate : null,
      },
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'staff_pay', entityId: memberId, action: 'update', changes: body });
    return { ok: true };
  }

  /** Bank and cash accounts, for paying salaries and advances. */
  @Get('accounts')
  @RequirePermission('payroll', 'view')
  accounts(@CurrentMember() member: MemberContext) {
    return this.prisma.account.findMany({ where: { companyId: member.companyId, deletedAt: null }, select: { id: true, name: true, type: true }, orderBy: [{ type: 'desc' }, { name: 'asc' }] });
  }

  // ---------- Runs ----------

  @Get('runs')
  @RequirePermission('payroll', 'view')
  async runs(@CurrentMember() member: MemberContext) {
    const rows = await this.prisma.payrollRun.findMany({
      where: { companyId: member.companyId },
      include: { _count: { select: { items: true } } },
      orderBy: { month: 'desc' },
    });
    return rows.map((r) => this.runDto(r, r._count.items));
  }

  @Post('runs')
  @RequirePermission('payroll', 'create')
  async createRun(@CurrentMember() member: MemberContext, @Body({ schema: payrollRunCreateSchema }) body: z.output<typeof payrollRunCreateSchema>) {
    const id = await this.payroll.createRun(member, body.month, body.notes);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'payroll_run', entityId: id, action: 'create', changes: body });
    return this.run(member, id);
  }

  @Get('runs/:runId')
  @RequirePermission('payroll', 'view')
  async run(@CurrentMember() member: MemberContext, @Param('runId', uuid) runId: string) {
    const run = await this.payroll.findRun(member.companyId, runId);
    const items = await this.prisma.payrollItem.findMany({
      where: { runId },
      include: { member: { include: { user: { select: { name: true } } } } },
    });
    const account = run.accountId ? await this.prisma.account.findUnique({ where: { id: run.accountId }, select: { id: true, name: true } }) : null;
    return {
      ...this.runDto(run, items.length),
      notes: run.notes,
      account,
      items: items
        .map((i) => ({ ...this.itemDto(i), name: i.member.user.name, designation: i.member.designation }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  @Post('runs/:runId/recalculate')
  @RequirePermission('payroll', 'edit')
  async recalculate(@CurrentMember() member: MemberContext, @Param('runId', uuid) runId: string) {
    await this.assertDraft(member, runId);
    await this.payroll.recalculate(runId, member.companyId);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'payroll_run', entityId: runId, action: 'recalculate' });
    return this.run(member, runId);
  }

  @Patch('runs/:runId/items/:itemId')
  @RequirePermission('payroll', 'edit')
  async updateItem(
    @CurrentMember() member: MemberContext,
    @Param('runId', uuid) runId: string,
    @Param('itemId', uuid) itemId: string,
    @Body({ schema: payrollItemUpdateSchema }) body: z.output<typeof payrollItemUpdateSchema>,
  ) {
    await this.assertDraft(member, runId);
    const item = await this.prisma.payrollItem.findFirst({ where: { id: itemId, runId } });
    if (!item) throw new NotFoundException('Pay line not found');
    // Recompute net with the new TDS/adjustment; the advance due is what was available when the run was made.
    const due = await this.advanceDue(item.memberId, runId);
    const before = round2(Number(item.gross) + Number(item.overtimePay) - Number(item.totalDeductions) - body.tds + body.adjustment);
    const advanceRecovery = round2(Math.max(0, Math.min(due, before)));
    await this.prisma.$transaction(async (tx) => {
      await tx.payrollItem.update({
        where: { id: itemId },
        data: { tds: body.tds, adjustment: body.adjustment, note: body.note, advanceRecovery, net: round2(before - advanceRecovery) },
      });
      await this.payroll.refreshTotals(runId, tx);
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'payroll_item', entityId: itemId, action: 'update', changes: body });
    return this.run(member, runId);
  }

  @Delete('runs/:runId')
  @RequirePermission('payroll', 'delete')
  @HttpCode(204)
  async deleteRun(@CurrentMember() member: MemberContext, @Param('runId', uuid) runId: string) {
    await this.assertDraft(member, runId);
    await this.prisma.payrollRun.delete({ where: { id: runId } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'payroll_run', entityId: runId, action: 'delete' });
  }

  @Post('runs/:runId/submit')
  @RequirePermission('payroll', 'edit')
  @HttpCode(200)
  async submit(@CurrentMember() member: MemberContext, @Param('runId', uuid) runId: string) {
    await this.assertDraft(member, runId);
    const status = await this.payroll.submit(member, runId);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'payroll_run', entityId: runId, action: 'submit', changes: { status } });
    return this.run(member, runId);
  }

  @Post('runs/:runId/pay')
  @RequirePermission('payroll', 'edit')
  @HttpCode(200)
  async pay(@CurrentMember() member: MemberContext, @Param('runId', uuid) runId: string, @Body({ schema: payrollPaySchema }) body: z.output<typeof payrollPaySchema>) {
    await this.payroll.findRun(member.companyId, runId);
    await this.payroll.pay(member, runId, body);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'payroll_run', entityId: runId, action: 'pay', changes: body });
    return this.run(member, runId);
  }

  /** Salary register for a run. */
  @Get('runs/:runId/export')
  @RequirePermission('payroll', 'view')
  async export(@CurrentMember() member: MemberContext, @Param('runId', uuid) runId: string, @Res({ passthrough: true }) res: Response) {
    const run = await this.run(member, runId);
    const earningNames = [...new Set(run.items.flatMap((i) => i.earnings.map((e) => e.name)))];
    const deductionNames = [...new Set(run.items.flatMap((i) => i.deductions.map((d) => d.name)))];
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(`Salary ${run.month}`);
    ws.columns = [
      { header: 'Name', key: 'name', width: 24 },
      { header: 'Designation', key: 'designation', width: 18 },
      { header: 'Wage type', key: 'wageType', width: 10 },
      { header: 'Rate (₹)', key: 'rate', width: 12 },
      { header: 'Days in month', key: 'daysInMonth', width: 8 },
      { header: 'Present', key: 'presentDays', width: 8 },
      { header: 'Half days', key: 'halfDays', width: 8 },
      { header: 'Paid leave', key: 'paidLeaveDays', width: 8 },
      { header: 'Unpaid leave', key: 'unpaidLeaveDays', width: 8 },
      { header: 'Absent', key: 'absentDays', width: 8 },
      { header: 'Week-offs', key: 'weekOffDays', width: 8 },
      { header: 'Holidays', key: 'holidayDays', width: 8 },
      { header: 'Payable days', key: 'payableDays', width: 9 },
      { header: 'OT hours', key: 'overtimeHours', width: 8 },
      ...earningNames.map((n) => ({ header: `${n} (₹)`, key: `e:${n}`, width: 14 })),
      { header: 'Gross (₹)', key: 'grossTotal', width: 14 },
      ...deductionNames.map((n) => ({ header: `${n} (₹)`, key: `d:${n}`, width: 14 })),
      { header: 'TDS (₹)', key: 'tds', width: 12 },
      { header: 'Advance recovery (₹)', key: 'advanceRecovery', width: 14 },
      { header: 'Adjustment (₹)', key: 'adjustment', width: 12 },
      { header: 'Net pay (₹)', key: 'net', width: 14 },
      { header: 'Note', key: 'note', width: 24 },
    ];
    ws.getRow(1).font = { bold: true };
    for (const i of run.items) {
      ws.addRow({
        ...i,
        grossTotal: round2(i.gross + i.overtimePay),
        ...Object.fromEntries(i.earnings.map((e) => [`e:${e.name}`, e.amount])),
        ...Object.fromEntries(i.deductions.map((d) => [`d:${d.name}`, d.amount])),
      });
    }
    const total = ws.addRow({ name: 'Total', grossTotal: run.totalGross, net: run.totalNet });
    total.font = { bold: true };
    ws.columns.forEach((c) => {
      if (String(c.header).includes('(₹)')) c.numFmt = '#,##,##0.00';
    });
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(buffer, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="salary-register-${run.month}.xlsx"`,
    });
  }

  // ---------- Payslips ----------

  /** One payslip: payroll viewers see any; everyone else only their own once the run is approved or paid. */
  @Get('items/:itemId')
  async payslip(@CurrentMember() member: MemberContext, @Param('itemId', uuid) itemId: string) {
    const item = await this.prisma.payrollItem.findFirst({
      where: { id: itemId, run: { companyId: member.companyId } },
      include: {
        run: true,
        member: { include: { user: { select: { name: true, email: true } }, department: { select: { name: true } }, branch: { select: { name: true } } } },
      },
    });
    if (!item) throw new NotFoundException('Payslip not found');
    const own = item.memberId === member.id && (item.run.status === 'approved' || item.run.status === 'paid');
    if (!own && !hasPermission(member, 'payroll', 'view')) throw new NotFoundException('Payslip not found');
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: member.companyId } });
    const m = item.member;
    return {
      ...this.itemDto(item),
      month: item.run.month,
      monthLabel: payrollMonthLabel(item.run.month),
      runStatus: item.run.status,
      paidAt: item.run.paidAt,
      employee: {
        name: m.user.name,
        email: m.user.email,
        designation: m.designation,
        department: m.department?.name ?? null,
        branch: m.branch?.name ?? null,
        joiningDate: isoDate(m.joiningDate),
        bankName: m.bankName,
        bankAccount: m.bankAccount,
        ifsc: m.ifsc,
        pan: m.pan,
        uan: m.uan,
        esiNumber: m.esiNumber,
      },
      company: {
        name: company.name,
        address: company.address,
        gstin: company.gstin,
        logoUrl: company.logoFileId ? this.files.signedUrl(company.logoFileId) : null,
      },
    };
  }

  /** The signed-in person's payslips from approved and paid runs. */
  @Get('me/payslips')
  async myPayslips(@CurrentMember() member: MemberContext) {
    const items = await this.prisma.payrollItem.findMany({
      where: { memberId: member.id, run: { companyId: member.companyId, status: { in: ['approved', 'paid'] } } },
      include: { run: { select: { month: true, status: true, paidAt: true } } },
      orderBy: { run: { month: 'desc' } },
    });
    return items.map((i) => ({
      id: i.id,
      month: i.run.month,
      monthLabel: payrollMonthLabel(i.run.month),
      status: i.run.status,
      paidAt: i.run.paidAt,
      net: num(i.net)!,
      gross: round2(Number(i.gross) + Number(i.overtimePay)),
    }));
  }

  // ---------- Advances ----------

  @Get('advances')
  @RequirePermission('payroll', 'view')
  async advances(@CurrentMember() member: MemberContext) {
    const rows = await this.prisma.salaryAdvance.findMany({
      where: { companyId: member.companyId, deletedAt: null },
      include: { member: { include: { user: { select: { name: true } } } } },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    });
    const accounts = new Map(
      (await this.prisma.account.findMany({ where: { companyId: member.companyId }, select: { id: true, name: true } })).map((a) => [a.id, a.name]),
    );
    return rows.map((a) => ({
      id: a.id,
      memberId: a.memberId,
      name: a.member.user.name,
      date: isoDate(a.date),
      amount: num(a.amount)!,
      monthlyRecovery: num(a.monthlyRecovery)!,
      recovered: num(a.recovered)!,
      outstanding: round2(Number(a.amount) - Number(a.recovered)),
      note: a.note,
      account: a.accountId ? accounts.get(a.accountId) ?? null : null,
    }));
  }

  /** Records the advance and the money that went out (a salary-advance transaction). */
  @Post('advances')
  @RequirePermission('payroll', 'create')
  async createAdvance(@CurrentMember() member: MemberContext, @Body({ schema: salaryAdvanceSchema }) body: z.output<typeof salaryAdvanceSchema>) {
    const person = await this.prisma.companyMember.findFirst({ where: { id: body.memberId, companyId: member.companyId, status: 'active' }, include: { user: { select: { name: true } } } });
    if (!person) throw new BadRequestException({ message: 'Pick a person', errors: [{ path: 'memberId', message: 'Pick a person' }] });
    if (body.accountId && !(await this.prisma.account.count({ where: { id: body.accountId, companyId: member.companyId, deletedAt: null } }))) {
      throw new BadRequestException({ message: 'Pick a valid account', errors: [{ path: 'accountId', message: 'Pick a valid account' }] });
    }
    const advance = await this.prisma.$transaction(async (tx) => {
      const t = await tx.transaction.create({
        data: {
          companyId: member.companyId,
          projectId: null,
          type: 'salary_advance',
          date: body.date,
          accountId: body.accountId,
          notes: `Salary advance to ${person.user.name}${body.note ? `: ${body.note}` : ''}`,
          subtotal: body.amount,
          total: body.amount,
          approvalStatus: 'approved',
          createdById: member.userId,
        },
      });
      return tx.salaryAdvance.create({
        data: {
          companyId: member.companyId,
          memberId: body.memberId,
          date: body.date,
          amount: body.amount,
          monthlyRecovery: body.monthlyRecovery,
          note: body.note,
          accountId: body.accountId,
          transactionId: t.id,
          createdById: member.userId,
        },
      });
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'salary_advance', entityId: advance.id, action: 'create', changes: body });
    return { id: advance.id };
  }

  @Delete('advances/:advanceId')
  @RequirePermission('payroll', 'delete')
  @HttpCode(204)
  async deleteAdvance(@CurrentMember() member: MemberContext, @Param('advanceId', uuid) advanceId: string) {
    const a = await this.prisma.salaryAdvance.findFirst({ where: { id: advanceId, companyId: member.companyId, deletedAt: null } });
    if (!a) throw new NotFoundException('Advance not found');
    if (Number(a.recovered) > 0) throw new BadRequestException('Part of this advance has been recovered, so it can’t be deleted');
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.salaryAdvance.update({ where: { id: advanceId }, data: { deletedAt: now } }),
      ...(a.transactionId ? [this.prisma.transaction.update({ where: { id: a.transactionId }, data: { deletedAt: now } })] : []),
    ]);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'salary_advance', entityId: advanceId, action: 'delete' });
  }

  // ---------- Labour contractor settlement ----------

  /** Labour wages per contractor and project in a date range, split into billed and not yet billed. */
  @Get('contractors')
  @RequirePermission('payroll', 'view')
  async contractors(@CurrentMember() member: MemberContext, @Query({ schema: contractorRangeSchema }) q: z.output<typeof contractorRangeSchema>) {
    const rows = await this.prisma.attendance.findMany({
      where: {
        companyId: member.companyId,
        date: { gte: new Date(q.from), lte: new Date(q.to) },
        status: { not: 'absent' },
        worker: { partyId: { not: null } },
        project: { deletedAt: null, ...projectAccessWhere(member) },
      },
      include: { worker: { select: { partyId: true } }, project: { select: { id: true, name: true } } },
    });
    const partyIds = [...new Set(rows.map((r) => r.worker.partyId!))];
    const parties = new Map((await this.prisma.party.findMany({ where: { id: { in: partyIds } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));
    type Acc = { partyId: string; partyName: string; projectId: string; projectName: string; workers: Set<string>; manDays: number; wages: number; settledManDays: number; settledWages: number };
    const groups = new Map<string, Acc>();
    for (const r of rows) {
      const key = `${r.worker.partyId}:${r.projectId}`;
      const g =
        groups.get(key) ??
        ({ partyId: r.worker.partyId!, partyName: parties.get(r.worker.partyId!) ?? 'Unknown', projectId: r.projectId, projectName: r.project.name, workers: new Set(), manDays: 0, wages: 0, settledManDays: 0, settledWages: 0 } as Acc);
      const days = r.status === 'half_day' ? 0.5 : 1;
      if (r.settlementId) {
        g.settledManDays += days;
        g.settledWages = round2(g.settledWages + Number(r.wage));
      } else {
        g.workers.add(r.workerId);
        g.manDays += days;
        g.wages = round2(g.wages + Number(r.wage));
      }
      groups.set(key, g);
    }
    return [...groups.values()]
      .map(({ workers, ...g }) => ({ ...g, workers: workers.size }))
      .sort((a, b) => a.partyName.localeCompare(b.partyName) || a.projectName.localeCompare(b.projectName));
  }

  /** Bills the unbilled labour wages as a purchase bill from the contractor (normal approval flow). */
  @Post('contractors/settle')
  @RequirePermission('payroll', 'create')
  async settle(@CurrentMember() member: MemberContext, @Body({ schema: contractorSettleSchema }) body: z.output<typeof contractorSettleSchema>) {
    await getAccessibleProject(this.prisma, member, body.projectId);
    const party = await this.prisma.party.findFirst({ where: { id: body.partyId, companyId: member.companyId, deletedAt: null, type: 'labour_contractor' } });
    if (!party) throw new NotFoundException('Labour contractor not found');
    const where = {
      companyId: member.companyId,
      projectId: body.projectId,
      date: { gte: new Date(body.from), lte: new Date(body.to) },
      status: { not: 'absent' as const },
      settlementId: null,
      worker: { partyId: body.partyId },
    };
    const rows = await this.prisma.attendance.findMany({ where });
    if (!rows.length) throw new BadRequestException('There are no unbilled wages for this contractor in these dates');
    const amount = round2(rows.reduce((s, r) => s + Number(r.wage), 0));
    const manDays = rows.reduce((s, r) => s + (r.status === 'half_day' ? 0.5 : 1), 0);
    const labourCode = await this.prisma.costCode.findFirst({
      where: { companyId: member.companyId, deletedAt: null, OR: [{ code: 'CC-06' }, { name: { equals: 'Labour', mode: 'insensitive' } }] },
    });
    const range = `${fmtDate.format(new Date(body.from))} – ${fmtDate.format(new Date(body.to))}`;
    const bill = transactionSchema.parse({
      type: 'purchase',
      date: isoDate(body.billDate ?? new Date())!,
      partyId: body.partyId,
      costCodeId: labourCode?.id ?? null,
      reference: `LAB-${body.from.replace(/-/g, '')}`,
      notes: `Labour wages from attendance, ${manDays} man-days`,
      gstRate: 0,
      items: [{ description: `Labour wages ${range}`, quantity: 1, unit: 'lot', rate: amount }],
    });
    const settlementId = await this.prisma.$transaction(async (tx) => {
      const transactionId = await this.transactions.create(member, body.projectId, bill, { tx });
      const s = await tx.labourSettlement.create({
        data: {
          companyId: member.companyId,
          projectId: body.projectId,
          partyId: body.partyId,
          fromDate: new Date(body.from),
          toDate: new Date(body.to),
          manDays,
          amount,
          transactionId,
          createdById: member.userId,
        },
      });
      await tx.attendance.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { settlementId: s.id } });
      return s.id;
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'labour_settlement', entityId: settlementId, action: 'create', changes: { ...body, amount, manDays } });
    return { id: settlementId, amount, manDays };
  }

  @Get('contractors/settlements')
  @RequirePermission('payroll', 'view')
  async settlements(@CurrentMember() member: MemberContext) {
    const rows = await this.prisma.labourSettlement.findMany({
      where: { companyId: member.companyId },
      include: { party: { select: { name: true } }, project: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const tx = new Map(
      (await this.prisma.transaction.findMany({ where: { id: { in: rows.map((r) => r.transactionId) } }, select: { id: true, approvalStatus: true, deletedAt: true } })).map((t) => [t.id, t]),
    );
    return rows.map((s) => ({
      id: s.id,
      partyName: s.party.name,
      projectId: s.projectId,
      projectName: s.project.name,
      from: isoDate(s.fromDate),
      to: isoDate(s.toDate),
      manDays: num(s.manDays)!,
      amount: num(s.amount)!,
      transactionId: s.transactionId,
      billStatus: tx.get(s.transactionId)?.deletedAt ? 'deleted' : tx.get(s.transactionId)?.approvalStatus ?? 'deleted',
      createdAt: s.createdAt,
    }));
  }

  // ---------- helpers ----------

  private runDto(r: Prisma.PayrollRunGetPayload<object>, people: number) {
    return {
      id: r.id,
      month: r.month,
      monthLabel: payrollMonthLabel(r.month),
      status: r.status,
      people,
      totalGross: num(r.totalGross)!,
      totalDeductions: num(r.totalDeductions)!,
      totalNet: num(r.totalNet)!,
      approvedAt: r.approvedAt,
      paidAt: r.paidAt,
      createdAt: r.createdAt,
    };
  }

  private itemDto(i: ItemRow) {
    return {
      id: i.id,
      memberId: i.memberId,
      wageType: i.wageType,
      rate: num(i.rate)!,
      daysInMonth: i.daysInMonth,
      presentDays: num(i.presentDays)!,
      halfDays: i.halfDays,
      paidLeaveDays: num(i.paidLeaveDays)!,
      unpaidLeaveDays: num(i.unpaidLeaveDays)!,
      absentDays: num(i.absentDays)!,
      weekOffDays: i.weekOffDays,
      holidayDays: i.holidayDays,
      payableDays: num(i.payableDays)!,
      overtimeHours: num(i.overtimeHours)!,
      overtimePay: num(i.overtimePay)!,
      earnings: i.earnings as unknown as PayLine[],
      deductions: i.deductions as unknown as PayLine[],
      gross: num(i.gross)!,
      totalDeductions: num(i.totalDeductions)!,
      advanceRecovery: num(i.advanceRecovery)!,
      tds: num(i.tds)!,
      adjustment: num(i.adjustment)!,
      net: num(i.net)!,
      note: i.note,
    };
  }

  /** What may be recovered from a person's advances in this run's month. */
  private async advanceDue(memberId: string, runId: string) {
    const run = await this.prisma.payrollRun.findUniqueOrThrow({ where: { id: runId } });
    const advances = await this.prisma.salaryAdvance.findMany({ where: { memberId, deletedAt: null, date: { lte: monthEnd(run.month) } } });
    return round2(advances.reduce((s, a) => s + Math.min(Number(a.monthlyRecovery), Math.max(0, Number(a.amount) - Number(a.recovered))), 0));
  }

  private async assertDraft(member: MemberContext, runId: string) {
    const run = await this.payroll.findRun(member.companyId, runId);
    if (run.status !== 'draft') throw new BadRequestException('Only a draft run can be changed');
    return run;
  }

  private async findTemplate(member: MemberContext, templateId: string) {
    const t = await this.prisma.salaryTemplate.findFirst({ where: { id: templateId, companyId: member.companyId, deletedAt: null } });
    if (!t) throw new NotFoundException('Template not found');
    return t;
  }
}

