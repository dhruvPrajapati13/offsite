import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { isoDay, leaveApplySchema, leaveListQuerySchema, leaveTypeSchema } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../common/audit.service.js';
import { num } from '../common/assert.js';
import { CurrentMember, hasPermission, RequirePermission, type MemberContext } from '../common/request-context.js';
import { ApprovalsService } from '../approvals/approvals.service.js';
import { AttachmentsService } from '../files/attachments.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { LeaveService } from './leave.service.js';

const uuid = { schema: z.uuid() };
const yearQuery = z.object({ year: z.coerce.number().int().min(2000).max(2100).optional() });
type LeaveRow = Prisma.LeaveRequestGetPayload<{ include: { leaveType: true; member: { include: { user: { select: { name: true } } } } } }>;

@Controller('companies/:companyId/team')
export class LeaveController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly leave: LeaveService,
    private readonly approvals: ApprovalsService,
    private readonly attachments: AttachmentsService,
  ) {}

  private async toDtos(rows: LeaveRow[]) {
    const [approvals, files] = await Promise.all([
      this.approvals.latestFor('leave_request', rows.map((r) => r.id)),
      this.attachments.listFor('leave_request', rows.map((r) => r.id)),
    ]);
    return rows.map((r) => ({
      id: r.id,
      member: { id: r.memberId, name: r.member.user.name },
      leaveType: { id: r.leaveType.id, name: r.leaveType.name, code: r.leaveType.code, paid: r.leaveType.paid },
      fromDate: isoDay(r.fromDate),
      toDate: isoDay(r.toDate),
      halfDay: r.halfDay,
      days: num(r.days)!,
      reason: r.reason,
      status: r.status,
      waitingOn: approvals.get(r.id)?.waitingOn ?? null,
      createdAt: r.createdAt,
      decidedAt: r.decidedAt,
      attachments: files.get(r.id) ?? [],
    }));
  }

  private include = { leaveType: true, member: { include: { user: { select: { name: true } } } } } as const;

  // ---------- Leave types ----------

  /** Any member may read leave types (they apply with them). */
  @Get('leave-types')
  async types(@CurrentMember() member: MemberContext) {
    const rows = await this.prisma.leaveType.findMany({ where: { companyId: member.companyId, deletedAt: null }, orderBy: { name: 'asc' } });
    return rows.map((t) => ({ id: t.id, name: t.name, code: t.code, yearlyQuota: num(t.yearlyQuota)!, paid: t.paid, carryForward: t.carryForward }));
  }

  @Post('leave-types')
  @RequirePermission('teamSchedule', 'edit')
  async createType(@CurrentMember() member: MemberContext, @Body({ schema: leaveTypeSchema }) body: z.output<typeof leaveTypeSchema>) {
    const t = await this.prisma.leaveType.create({ data: { ...body, companyId: member.companyId } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'leave_type', entityId: t.id, action: 'create', changes: body });
    return { id: t.id };
  }

  @Patch('leave-types/:typeId')
  @RequirePermission('teamSchedule', 'edit')
  async updateType(@CurrentMember() member: MemberContext, @Param('typeId', uuid) typeId: string, @Body({ schema: leaveTypeSchema }) body: z.output<typeof leaveTypeSchema>) {
    await this.findType(member, typeId);
    await this.prisma.leaveType.update({ where: { id: typeId }, data: body });
    return { id: typeId };
  }

  @Delete('leave-types/:typeId')
  @RequirePermission('teamSchedule', 'edit')
  @HttpCode(204)
  async deleteType(@CurrentMember() member: MemberContext, @Param('typeId', uuid) typeId: string) {
    await this.findType(member, typeId);
    await this.prisma.leaveType.update({ where: { id: typeId }, data: { deletedAt: new Date() } });
  }

  // ---------- Requests (managers) ----------

  @Get('leave')
  @RequirePermission('teamSchedule', 'view')
  async list(@CurrentMember() member: MemberContext, @Query({ schema: leaveListQuerySchema }) q: z.output<typeof leaveListQuerySchema>) {
    const rows = await this.prisma.leaveRequest.findMany({
      where: { companyId: member.companyId, ...(q.status ? { status: q.status } : {}), ...(q.memberId ? { memberId: q.memberId } : {}) },
      include: this.include,
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    return this.toDtos(rows);
  }

  /** Balances of every active member for a year. */
  @Get('leave/balances')
  @RequirePermission('teamSchedule', 'view')
  async allBalances(@CurrentMember() member: MemberContext, @Query({ schema: yearQuery }) q: z.output<typeof yearQuery>) {
    const year = q.year ?? LeaveService.currentYear();
    const members = await this.prisma.companyMember.findMany({
      where: { companyId: member.companyId, status: 'active' },
      include: { user: { select: { name: true } } },
      orderBy: { user: { name: 'asc' } },
    });
    return {
      year,
      rows: await Promise.all(members.map(async (m) => ({ member: { id: m.id, name: m.user.name }, balances: await this.leave.balances(member.companyId, m.id, year) }))),
    };
  }

  /** One request: the applicant, or anyone who can view Team Schedule. */
  @Get('leave/:leaveId')
  async detail(@CurrentMember() member: MemberContext, @Param('leaveId', uuid) leaveId: string) {
    const row = await this.prisma.leaveRequest.findFirst({ where: { id: leaveId, companyId: member.companyId }, include: this.include });
    if (!row) throw new NotFoundException('Leave request not found');
    if (row.memberId !== member.id && !hasPermission(member, 'teamSchedule', 'view')) throw new ForbiddenException("Your role doesn't allow this action");
    const [dto] = await this.toDtos([row]);
    return dto;
  }

  // ---------- Self service ----------

  @Get('me/leave')
  async mine(@CurrentMember() member: MemberContext, @Query({ schema: yearQuery }) q: z.output<typeof yearQuery>) {
    const year = q.year ?? LeaveService.currentYear();
    const rows = await this.prisma.leaveRequest.findMany({ where: { companyId: member.companyId, memberId: member.id }, include: this.include, orderBy: { fromDate: 'desc' }, take: 100 });
    return { year, balances: await this.leave.balances(member.companyId, member.id, year), requests: await this.toDtos(rows) };
  }

  @Post('me/leave')
  async apply(@CurrentMember() member: MemberContext, @Body({ schema: leaveApplySchema }) body: z.output<typeof leaveApplySchema>) {
    const { id } = await this.leave.apply(member, body);
    return this.detail(member, id);
  }

  @Delete('me/leave/:leaveId')
  @HttpCode(204)
  async cancel(@CurrentMember() member: MemberContext, @Param('leaveId', uuid) leaveId: string) {
    await this.leave.cancel(member, leaveId);
  }

  private async findType(member: MemberContext, id: string) {
    const t = await this.prisma.leaveType.findFirst({ where: { id, companyId: member.companyId, deletedAt: null } });
    if (!t) throw new NotFoundException('Leave type not found');
    return t;
  }
}
