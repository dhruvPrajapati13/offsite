import { BadRequestException, Injectable, OnModuleInit } from '@nestjs/common';
import { dayDate, isoDay, workingDays, type leaveApplySchema } from '@offsite/shared';
import type { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../common/audit.service.js';
import type { MemberContext } from '../common/request-context.js';
import { ApprovalsService } from '../approvals/approvals.service.js';
import { AttachmentsService } from '../files/attachments.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { loadCalendar, todayIso } from './calendar.js';

type Tx = Prisma.TransactionClient;
const fieldError = (path: string, message: string) => new BadRequestException({ message, errors: [{ path, message }] });

export interface LeaveBalance {
  leaveType: { id: string; name: string; code: string; paid: boolean; carryForward: boolean };
  quota: number;
  carried: number;
  used: number;
  pending: number;
  /** null for unpaid types, which have no limit. */
  available: number | null;
}

/**
 * Leave applications. Applying submits to the approval engine ('leave_request'); on approval the working days
 * get staff attendance entries (paid or unpaid leave, or half day), unless the person was already marked present.
 */
@Injectable()
export class LeaveService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalsService,
    private readonly attachments: AttachmentsService,
  ) {}

  onModuleInit() {
    this.approvals.register('leave_request', {
      onDecided: async ({ docId, status }, tx) => {
        await tx.leaveRequest.update({ where: { id: docId }, data: { status, decidedAt: new Date() } });
        // Applicants hear the outcome from the approval engine's own notification.
        if (status === 'approved') await this.applyApproved(tx, docId);
      },
    });
  }

  /** Balances for a year per leave type; for one member. */
  async balances(companyId: string, memberId: string, year: number): Promise<LeaveBalance[]> {
    const types = await this.prisma.leaveType.findMany({ where: { companyId, deletedAt: null }, orderBy: { name: 'asc' } });
    const requests = await this.prisma.leaveRequest.findMany({
      where: { companyId, memberId, status: { in: ['approved', 'pending'] }, fromDate: { gte: dayDate(`${year - 1}-01-01`), lte: dayDate(`${year}-12-31`) } },
    });
    return types.map((t) => {
      const sum = (y: number, status: string) =>
        requests.filter((r) => r.leaveTypeId === t.id && r.status === status && r.fromDate.getUTCFullYear() === y).reduce((s, r) => s + Number(r.days), 0);
      const quota = Number(t.yearlyQuota);
      // Carry forward last year's unused quota (one year back), only if the type existed last year.
      const existedLastYear = t.createdAt < dayDate(`${year}-01-01`);
      const carried = t.paid && t.carryForward && existedLastYear ? Math.max(0, quota - sum(year - 1, 'approved')) : 0;
      const used = sum(year, 'approved');
      const pending = sum(year, 'pending');
      return {
        leaveType: { id: t.id, name: t.name, code: t.code, paid: t.paid, carryForward: t.carryForward },
        quota,
        carried,
        used,
        pending,
        available: t.paid ? quota + carried - used - pending : null,
      };
    });
  }

  async apply(member: MemberContext, body: z.output<typeof leaveApplySchema>) {
    const type = await this.prisma.leaveType.findFirst({ where: { id: body.leaveTypeId, companyId: member.companyId, deletedAt: null } });
    if (!type) throw fieldError('leaveTypeId', 'Pick a leave type');
    if (body.fromDate.slice(0, 4) !== body.toDate.slice(0, 4)) throw fieldError('toDate', 'Apply separately for each calendar year');
    const cal = await loadCalendar(this.prisma, member.companyId, body.fromDate, body.toDate);
    const working = workingDays(body.fromDate, body.toDate, cal);
    if (!working.length) throw fieldError('fromDate', 'These dates are all week-offs or holidays');
    const days = body.halfDay ? 0.5 : working.length;

    const overlap = await this.prisma.leaveRequest.findFirst({
      where: {
        memberId: member.id,
        status: { in: ['pending', 'approved'] },
        fromDate: { lte: dayDate(body.toDate) },
        toDate: { gte: dayDate(body.fromDate) },
      },
    });
    if (overlap) throw fieldError('fromDate', `You already have leave from ${isoDay(overlap.fromDate)} to ${isoDay(overlap.toDate)}`);
    if (type.paid) {
      const balance = (await this.balances(member.companyId, member.id, Number(body.fromDate.slice(0, 4)))).find((b) => b.leaveType.id === type.id)!;
      if (balance.available! < days) throw fieldError('leaveTypeId', `Only ${balance.available} day(s) of ${type.name} left`);
    }

    const { id, status } = await this.prisma.$transaction(async (tx) => {
      const req = await tx.leaveRequest.create({
        data: {
          companyId: member.companyId,
          memberId: member.id,
          leaveTypeId: type.id,
          fromDate: dayDate(body.fromDate),
          toDate: dayDate(body.toDate),
          halfDay: body.halfDay,
          days,
          reason: body.reason,
        },
      });
      await this.attachments.claim(body.attachmentIds, { companyId: member.companyId, projectId: null, userId: member.userId }, { type: 'leave_request', id: req.id }, tx);
      const name = (await tx.user.findUniqueOrThrow({ where: { id: member.userId }, select: { name: true } })).name;
      const result = await this.approvals.submit(
        {
          companyId: member.companyId,
          docType: 'leave_request',
          docId: req.id,
          title: `${type.name} for ${name}: ${days} day${days === 1 ? '' : 's'} from ${body.fromDate}`,
          amount: null,
          link: `/c/${member.companyId}/team-schedule/leave?open=${req.id}`,
          requestedBy: member,
        },
        tx,
      );
      // No approval rule: approved straight away.
      if (result === 'approved') {
        await tx.leaveRequest.update({ where: { id: req.id }, data: { status: 'approved', decidedAt: new Date() } });
        await this.applyApproved(tx, req.id);
      }
      return { id: req.id, status: result };
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'leave', entityId: id, action: 'apply', changes: { ...body, days } });
    return { id, status };
  }

  async cancel(member: MemberContext, id: string) {
    const req = await this.prisma.leaveRequest.findFirst({ where: { id, companyId: member.companyId, memberId: member.id } });
    if (!req) throw new BadRequestException('Leave request not found');
    if (req.status !== 'pending') throw new BadRequestException('Only pending requests can be cancelled');
    await this.prisma.$transaction(async (tx) => {
      await this.approvals.cancel('leave_request', id, tx);
      await this.attachments.removeFor('leave_request', [id], tx);
      await tx.leaveRequest.delete({ where: { id } });
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'leave', entityId: id, action: 'cancel' });
  }

  /** Marks the leave's working days, skipping days the person already worked. */
  private async applyApproved(tx: Tx, id: string) {
    const req = await tx.leaveRequest.findUniqueOrThrow({ where: { id }, include: { leaveType: true } });
    const from = isoDay(req.fromDate);
    const to = isoDay(req.toDate);
    const cal = await loadCalendar(tx, req.companyId, from, to);
    const status = req.halfDay ? 'half_day' : req.leaveType.paid ? 'paid_leave' : 'unpaid_leave';
    const note = req.halfDay ? `Half-day leave (${req.leaveType.code})` : req.leaveType.name;
    for (const d of workingDays(from, to, cal)) {
      const date = dayDate(d);
      const existing = await tx.staffAttendance.findUnique({ where: { memberId_date: { memberId: req.memberId, date } } });
      if (existing && ['present', 'half_day'].includes(existing.status) && existing.source !== 'leave') continue;
      await tx.staffAttendance.upsert({
        where: { memberId_date: { memberId: req.memberId, date } },
        create: { companyId: req.companyId, memberId: req.memberId, date, status, source: 'leave', note },
        update: { status, source: 'leave', note },
      });
    }
  }

  static currentYear() {
    return Number(todayIso().slice(0, 4));
  }
}
