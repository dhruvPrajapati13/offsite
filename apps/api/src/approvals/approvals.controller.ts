import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { approvalDecisionSchema, approvalListQuerySchema, approvalRuleSchema } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { claimVersion } from '../common/unit-of-work.js';
import { AuditService } from '../common/audit.service.js';
import { nextCursor, page, pageQuery } from '../common/paging.js';
import { num } from '../common/assert.js';
import { financeProjectWhere } from '../common/project-access.js';
import { canOpenLink } from '../common/links.js';
import { CurrentMember, RequirePermission, type MemberContext } from '../common/request-context.js';
import type { Prisma } from '../generated/prisma/client.js';
import { ApprovalsService } from './approvals.service.js';

const uuid = { schema: z.uuid() };
const listQuerySchema = approvalListQuerySchema.extend(pageQuery.shape);
type RuleBody = z.output<typeof approvalRuleSchema>;

@Controller('companies/:companyId')
export class ApprovalsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly approvals: ApprovalsService,
    private readonly audit: AuditService,
  ) {}

  // ---------- Inbox ----------

  /** inbox: waiting for me · mine: raised by me · all: every request, for Admins. */
  @Get('approvals')
  @RequirePermission('approvalInbox', 'view')
  async list(@CurrentMember() member: MemberContext, @Query({ schema: listQuerySchema }) q: z.output<typeof listQuerySchema>, @Res({ passthrough: true }) res: Response) {
    if (q.view === 'all' && !member.isAdmin) throw new ForbiddenException('Only Admins can see every request');
    const where: Prisma.ApprovalRequestWhereInput = {
      companyId: member.companyId,
      ...(q.docType ? { docType: q.docType } : {}),
      ...(q.view === 'mine' ? { requestedById: member.id } : {}),
      ...(q.view === 'inbox' ? { status: 'pending' } : q.status ? { status: q.status } : {}),
    };
    if (member.projectFinanceOnly && q.view === 'mine') {
      const projects = await this.prisma.project.findMany({ where: financeProjectWhere(member), select: { id: true } });
      where.OR = [{ docType: { notIn: ['transaction', 'payment_request'] } }, { projectId: { in: projects.map((p) => p.id) } }];
    }
    const include = { actions: { orderBy: { createdAt: 'asc' } } } as const;
    const orderBy = [{ createdAt: 'desc' }, { id: 'desc' }] as const satisfies Prisma.ApprovalRequestOrderByWithRelationInput[];
    if (q.view === 'inbox') {
      // Whose turn it is comes from the levels, so it is worked out over everything pending and paged after.
      const pending = await this.prisma.approvalRequest.findMany({ where, include, orderBy: [...orderBy] });
      const mine = await this.approvals.toViews(await this.approvals.actionable(pending, member), member);
      const start = q.cursor ? mine.findIndex((v) => v.id === q.cursor) + 1 : 0;
      return nextCursor(res, mine.slice(start, start + q.limit + 1), q);
    }
    const rows = await this.prisma.approvalRequest.findMany({ where, include, orderBy: [...orderBy], ...page(q) });
    return this.approvals.toViews(nextCursor(res, rows, q), member);
  }

  @Get('approvals/count')
  @RequirePermission('approvalInbox', 'view')
  async count(@CurrentMember() member: MemberContext) {
    return { pending: await this.approvals.pendingCount(member) };
  }

  @Post('approvals/:requestId/decision')
  @HttpCode(200)
  async decide(
    @CurrentMember() member: MemberContext,
    @Param('requestId', uuid) requestId: string,
    @Body({ schema: approvalDecisionSchema }) body: z.output<typeof approvalDecisionSchema>,
  ) {
    const result = await this.approvals.decide(requestId, member, body.decision, body.comment);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'approval', entityId: requestId, action: body.decision, changes: body });
    const row = await this.prisma.approvalRequest.findUniqueOrThrow({ where: { id: requestId }, include: { actions: { orderBy: { createdAt: 'asc' } } } });
    const [view] = await this.approvals.toViews([row], member);
    return { ...result, request: view };
  }

  /** Approval history of one document (for its detail view). */
  @Get('approvals/for/:docType/:docId')
  async forDocument(@CurrentMember() member: MemberContext, @Param('docType') docType: string, @Param('docId', uuid) docId: string) {
    const rows = await this.prisma.approvalRequest.findMany({
      where: { companyId: member.companyId, docType: docType as never, docId },
      include: { actions: { orderBy: { createdAt: 'asc' } } },
      orderBy: { createdAt: 'desc' },
      take: 1,
    });
    if (rows[0]) await this.approvals.assertDocumentAccess(member, rows[0]);
    const [view] = await this.approvals.toViews(rows, member);
    if (view && !view.canAct && !this.approvals.seesAmount(member, view.docType)) view.amount = null;
    return view ?? null;
  }

  // ---------- Rules (Settings → Multi-level approval) ----------

  @Get('approval-rules')
  @RequirePermission('settings', 'view')
  async rules(@CurrentMember() member: MemberContext) {
    const rules = await this.prisma.approvalRule.findMany({
      where: { companyId: member.companyId },
      include: { levels: { orderBy: { level: 'asc' } } },
      orderBy: [{ docType: 'asc' }, { minAmount: 'asc' }],
    });
    const roleIds = rules.flatMap((r) => r.levels.map((l) => l.roleId)).filter(Boolean) as string[];
    const memberIds = rules.flatMap((r) => r.levels.map((l) => l.memberId)).filter(Boolean) as string[];
    const [roles, members] = await Promise.all([
      this.prisma.role.findMany({ where: { id: { in: roleIds } }, select: { id: true, name: true } }),
      this.prisma.companyMember.findMany({ where: { id: { in: memberIds } }, select: { id: true, user: { select: { name: true } } } }),
    ]);
    const roleName = new Map(roles.map((r) => [r.id, r.name]));
    const memberName = new Map(members.map((m) => [m.id, m.user.name]));
    return rules.map((r) => ({
      id: r.id,
      version: r.version,
      docType: r.docType,
      name: r.name,
      minAmount: num(r.minAmount),
      maxAmount: num(r.maxAmount),
      active: r.active,
      allowSkip: r.allowSkip,
      levels: r.levels.map((l) => ({
        level: l.level,
        roleId: l.roleId,
        memberId: l.memberId,
        label: l.roleId ? roleName.get(l.roleId) ?? 'Removed role' : memberName.get(l.memberId!) ?? 'Removed member',
      })),
    }));
  }

  @Post('approval-rules')
  @RequirePermission('settings', 'edit')
  async createRule(@CurrentMember() member: MemberContext, @Body({ schema: approvalRuleSchema }) body: RuleBody) {
    await this.assertApprovers(member, body);
    const rule = await this.prisma.approvalRule.create({ data: { ...this.ruleData(member, body), levels: { create: this.levels(body) } } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'approval_rule', entityId: rule.id, action: 'create', changes: body });
    return { id: rule.id };
  }

  /** Changes apply to new submissions; requests already in progress keep the levels they started with. */
  @Patch('approval-rules/:ruleId')
  @RequirePermission('settings', 'edit')
  async updateRule(@CurrentMember() member: MemberContext, @Param('ruleId', uuid) ruleId: string, @Body({ schema: approvalRuleSchema }) body: RuleBody) {
    await this.findRule(member, ruleId);
    await this.assertApprovers(member, body);
    await claimVersion(this.prisma, 'approvalRule', ruleId);
    await this.prisma.$transaction([
      this.prisma.approvalLevel.deleteMany({ where: { ruleId } }),
      this.prisma.approvalRule.update({ where: { id: ruleId }, data: { ...this.ruleData(member, body), levels: { create: this.levels(body) } } }),
    ]);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'approval_rule', entityId: ruleId, action: 'update', changes: body });
    return { id: ruleId };
  }

  @Delete('approval-rules/:ruleId')
  @RequirePermission('settings', 'edit')
  @HttpCode(204)
  async deleteRule(@CurrentMember() member: MemberContext, @Param('ruleId', uuid) ruleId: string) {
    await this.findRule(member, ruleId);
    await this.prisma.approvalRule.delete({ where: { id: ruleId } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'approval_rule', entityId: ruleId, action: 'delete' });
  }

  // ---------- Notifications ----------

  @Get('notifications')
  async notificationsList(@CurrentMember() member: MemberContext) {
    const rows = await this.prisma.notification.findMany({ where: { memberId: member.id }, orderBy: { createdAt: 'desc' }, take: 50 });
    const unread = await this.prisma.notification.count({ where: { memberId: member.id, readAt: null } });
    return {
      unread,
      items: rows.map((n) => ({ id: n.id, type: n.type, title: n.title, body: n.body, link: n.link && canOpenLink(member, n.link) ? n.link : null, read: !!n.readAt, createdAt: n.createdAt.toISOString() })),
    };
  }

  @Get('notifications/unread-count')
  async unread(@CurrentMember() member: MemberContext) {
    return { unread: await this.prisma.notification.count({ where: { memberId: member.id, readAt: null } }) };
  }

  @Post('notifications/:notificationId/read')
  @HttpCode(204)
  async markRead(@CurrentMember() member: MemberContext, @Param('notificationId', uuid) id: string) {
    await this.prisma.notification.updateMany({ where: { id, memberId: member.id, readAt: null }, data: { readAt: new Date() } });
  }

  @Post('notifications/read-all')
  @HttpCode(204)
  async markAllRead(@CurrentMember() member: MemberContext) {
    await this.prisma.notification.updateMany({ where: { memberId: member.id, readAt: null }, data: { readAt: new Date() } });
  }

  private ruleData(member: MemberContext, body: RuleBody) {
    return {
      companyId: member.companyId,
      docType: body.docType,
      name: body.name,
      minAmount: body.minAmount ?? 0,
      maxAmount: body.maxAmount,
      active: body.active,
      allowSkip: body.allowSkip,
    };
  }

  private levels(body: RuleBody) {
    return body.levels.map((l, i) => ({ level: i + 1, roleId: l.roleId, memberId: l.memberId }));
  }

  private async assertApprovers(member: MemberContext, body: RuleBody) {
    const roleIds = [...new Set(body.levels.map((l) => l.roleId).filter(Boolean))] as string[];
    const memberIds = [...new Set(body.levels.map((l) => l.memberId).filter(Boolean))] as string[];
    const [roles, members] = await Promise.all([
      this.prisma.role.count({ where: { companyId: member.companyId, id: { in: roleIds } } }),
      this.prisma.companyMember.count({ where: { companyId: member.companyId, id: { in: memberIds }, status: 'active' } }),
    ]);
    if (roles !== roleIds.length || members !== memberIds.length) throw new NotFoundException('An approver was not found');
  }

  private async findRule(member: MemberContext, ruleId: string) {
    const rule = await this.prisma.approvalRule.findFirst({ where: { id: ruleId, companyId: member.companyId } });
    if (!rule) throw new NotFoundException('Rule not found');
    return rule;
  }
}

