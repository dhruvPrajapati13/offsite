import { Injectable, OnModuleInit } from '@nestjs/common';
import { dayDate, isoDay, workingDays } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { ApprovalsService } from '../approvals/approvals.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { todayIso } from '../common/today.js';
import { loadCalendar } from './calendar.js';

type Tx = Prisma.TransactionClient;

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
 * Leave balances and the decision side of leave requests. New requests can no longer be made (self-service was
 * removed); requests already waiting can still be decided: on approval the working days get staff attendance entries
 * (paid or unpaid leave, or half day), unless the person was already marked present.
 */
@Injectable()
export class LeaveService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly approvals: ApprovalsService,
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
