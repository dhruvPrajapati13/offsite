import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { Response } from 'express';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import {
  PROJECT_CATEGORY_LABELS,
  PROJECT_STAGE_LABELS,
  PROJECT_STATUS_LABELS,
  projectListQuerySchema,
  projectMembersSchema,
  projectSchema,
  projectStatusSchema,
  type Paginated,
  type ProjectListItem,
} from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { POSTED } from '../common/money.js';
import { AuditService } from '../common/audit.service.js';
import { CurrentMember, hasPermission, projectAccessWhere, RequirePermission, type MemberContext } from '../common/request-context.js';
import { getAccessibleProject } from '../common/project-access.js';
import type { Prisma } from '../generated/prisma/client.js';

const uuid = { schema: z.uuid() };
const PALETTE = ['#4F46E5', '#0D9488', '#D97706', '#DB2777', '#2563EB', '#7C3AED', '#059669', '#DC2626'];

type ProjectRow = Prisma.ProjectGetPayload<object>;
type ProjectStats = Pick<ProjectListItem, 'moneyIn' | 'moneyOut' | 'openTodos'>;
const num = (d: Prisma.Decimal | null) => (d === null ? null : Number(d));
const isoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

@Controller('companies/:companyId/projects')
export class ProjectsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private where(member: MemberContext, q: Partial<z.output<typeof projectListQuerySchema>> = {}): Prisma.ProjectWhereInput {
    return {
      companyId: member.companyId,
      deletedAt: null,
      ...projectAccessWhere(member),
      status: q.status ?? { not: 'archived' },
      ...(q.stage ? { stage: q.stage } : {}),
      ...(q.category ? { category: q.category } : {}),
      ...(q.search
        ? {
            OR: [
              { name: { contains: q.search, mode: 'insensitive' } },
              { code: { contains: q.search, mode: 'insensitive' } },
              { city: { contains: q.search, mode: 'insensitive' } },
              { clientName: { contains: q.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
  }

  /** Money in/out (payments in vs payments out + expenses) and open to-dos per project. */
  private async stats(member: MemberContext, projectIds: string[]) {
    const showMoney = hasPermission(member, 'finance', 'view');
    const [money, todos] = await Promise.all([
      showMoney && projectIds.length
        ? this.prisma.transaction.groupBy({
            by: ['projectId', 'type'],
            where: { projectId: { in: projectIds }, ...POSTED, type: { in: ['payment_in', 'payment_out', 'expense', 'salary', 'salary_advance'] } },
            _sum: { total: true },
          })
        : [],
      projectIds.length
        ? this.prisma.todo.groupBy({ by: ['projectId'], where: { projectId: { in: projectIds }, deletedAt: null, status: 'open' }, _count: { _all: true } })
        : [],
    ]);
    const map = new Map<string, ProjectStats>();
    for (const id of projectIds) map.set(id, { moneyIn: showMoney ? 0 : null, moneyOut: showMoney ? 0 : null, openTodos: 0 });
    for (const m of money) {
      const s = map.get(m.projectId!)!;
      const total = Number(m._sum.total ?? 0);
      if (m.type === 'payment_in') s.moneyIn = (s.moneyIn ?? 0) + total;
      else s.moneyOut = (s.moneyOut ?? 0) + total;
    }
    for (const t of todos) map.get(t.projectId)!.openTodos = t._count._all;
    return map;
  }

  private toListItem(p: ProjectRow, pinned: boolean, stats: ProjectStats): ProjectListItem {
    return {
      id: p.id,
      name: p.name,
      code: p.code,
      city: p.city,
      address: p.address,
      status: p.status,
      stage: p.stage,
      category: p.category,
      progress: Number(p.progress),
      ...stats,
      pinned,
      color: p.color,
      startDate: isoDate(p.startDate),
      endDate: isoDate(p.endDate),
    };
  }

  @Get()
  @RequirePermission('project', 'view')
  async list(
    @CurrentMember() member: MemberContext,
    @Query({ schema: projectListQuerySchema }) q: z.output<typeof projectListQuerySchema>,
  ): Promise<Paginated<ProjectListItem>> {
    const [rows, pins] = await Promise.all([
      this.prisma.project.findMany({ where: this.where(member, q), orderBy: { updatedAt: 'desc' } }),
      this.prisma.projectPin.findMany({ where: { memberId: member.id }, select: { projectId: true } }),
    ]);
    const pinned = new Set(pins.map((p) => p.projectId));
    // Pinned projects first. Companies have hundreds of projects at most, so sorting in memory is fine.
    rows.sort((a, b) => Number(pinned.has(b.id)) - Number(pinned.has(a.id)));
    const start = (q.page - 1) * q.pageSize;
    const page = rows.slice(start, start + q.pageSize);
    const stats = await this.stats(member, page.map((p) => p.id));
    return {
      items: page.map((p) => this.toListItem(p, pinned.has(p.id), stats.get(p.id)!)),
      total: rows.length,
      page: q.page,
      pageSize: q.pageSize,
    };
  }

  @Get('summary')
  @RequirePermission('project', 'view')
  async summary(@CurrentMember() member: MemberContext) {
    const base = { companyId: member.companyId, deletedAt: null, ...projectAccessWhere(member) };
    const [active, onHold, completed, pendingTodos, pendingDrawings] = await Promise.all([
      this.prisma.project.count({ where: { ...base, status: 'ongoing' } }),
      this.prisma.project.count({ where: { ...base, status: 'on_hold' } }),
      this.prisma.project.count({ where: { ...base, status: 'completed' } }),
      // Open to-dos assigned to the signed-in member.
      this.prisma.todo.count({ where: { companyId: member.companyId, assigneeId: member.id, status: 'open', deletedAt: null, project: base } }),
      // Drawing versions waiting for review, for members who can approve.
      hasPermission(member, 'project', 'approve')
        ? this.prisma.drawingVersion.count({ where: { status: 'pending', drawing: { deletedAt: null, project: base } } })
        : 0,
    ]);
    // Finance approvals arrive in Milestone 3; drawing reviews count as approvals now.
    return { pendingApprovals: pendingDrawings, pendingTodos, activeProjects: active, onHoldProjects: onHold, completedProjects: completed };
  }

  @Get('export')
  @RequirePermission('project', 'view')
  async export(
    @CurrentMember() member: MemberContext,
    @Query({ schema: projectListQuerySchema }) q: z.output<typeof projectListQuerySchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const rows = await this.prisma.project.findMany({
      where: this.where(member, q),
      orderBy: { name: 'asc' },
      include: { branch: { select: { name: true } } },
    });
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Projects');
    ws.columns = [
      { header: 'Project', key: 'name', width: 32 },
      { header: 'Code', key: 'code', width: 12 },
      { header: 'Client', key: 'clientName', width: 24 },
      { header: 'City', key: 'city', width: 16 },
      { header: 'Branch', key: 'branch', width: 16 },
      { header: 'Status', key: 'status', width: 12 },
      { header: 'Stage', key: 'stage', width: 14 },
      { header: 'Category', key: 'category', width: 14 },
      { header: 'Start date', key: 'startDate', width: 12 },
      { header: 'End date', key: 'endDate', width: 12 },
      { header: 'Estimated budget (₹)', key: 'estimatedBudget', width: 20 },
      { header: 'Progress %', key: 'progress', width: 12 },
    ];
    ws.getRow(1).font = { bold: true };
    for (const p of rows) {
      ws.addRow({
        name: p.name,
        code: p.code,
        clientName: p.clientName,
        city: p.city,
        branch: p.branch?.name,
        status: PROJECT_STATUS_LABELS[p.status],
        stage: PROJECT_STAGE_LABELS[p.stage as keyof typeof PROJECT_STAGE_LABELS] ?? p.stage,
        category: PROJECT_CATEGORY_LABELS[p.category as keyof typeof PROJECT_CATEGORY_LABELS] ?? p.category,
        startDate: p.startDate,
        endDate: p.endDate,
        estimatedBudget: num(p.estimatedBudget),
        progress: Number(p.progress),
      });
    }
    ws.getColumn('estimatedBudget').numFmt = '#,##,##0.00';
    ws.getColumn('startDate').numFmt = 'dd mmm yyyy';
    ws.getColumn('endDate').numFmt = 'dd mmm yyyy';
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(buffer, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: 'attachment; filename="projects.xlsx"',
    });
  }

  @Post()
  @RequirePermission('project', 'create')
  async create(@CurrentMember() member: MemberContext, @Body({ schema: projectSchema }) body: z.output<typeof projectSchema>) {
    await this.assertBranch(member, body.branchId);
    const count = await this.prisma.project.count({ where: { companyId: member.companyId } });
    const project = await this.prisma.project.create({
      data: {
        ...body,
        siteRadiusM: body.siteRadiusM === null ? null : Math.round(body.siteRadiusM),
        companyId: member.companyId,
        createdById: member.userId,
        color: PALETTE[count % PALETTE.length],
        members: { create: { memberId: member.id } },
      },
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'project', entityId: project.id, action: 'create', changes: body });
    return this.detail(member, project.id);
  }

  /** Everyone who can be given work on the project: its team plus admins and members who see all projects. */
  @Get(':projectId/assignees')
  @RequirePermission('project', 'view')
  async assignees(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    const rows = await this.prisma.companyMember.findMany({
      where: {
        companyId: member.companyId,
        status: 'active',
        OR: [{ allProjects: true }, { role: { isAdmin: true } }, { projectMembers: { some: { projectId } } }],
      },
      include: { user: { select: { name: true } }, role: { select: { name: true } } },
    });
    return rows
      .map((m) => ({ memberId: m.id, name: m.user.name, roleName: m.role.name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  @Get(':projectId')
  @RequirePermission('project', 'view')
  async detail(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    const p = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      include: {
        branch: { select: { id: true, name: true } },
        members: {
          where: { member: { status: 'active' } },
          include: { member: { include: { user: { select: { name: true, email: true } }, role: { select: { name: true } } } } },
        },
      },
    });
    const pinned = await this.prisma.projectPin.findUnique({ where: { projectId_memberId: { projectId, memberId: member.id } } });
    const stats = await this.stats(member, [projectId]);
    return {
      ...this.toListItem(p, !!pinned, stats.get(projectId)!),
      clientName: p.clientName,
      latitude: num(p.latitude),
      longitude: num(p.longitude),
      siteRadiusM: p.siteRadiusM,
      estimatedBudget: num(p.estimatedBudget),
      branch: p.branch,
      createdAt: p.createdAt,
      team: p.members
        .map((pm) => ({
          memberId: pm.memberId,
          name: pm.member.user.name,
          email: pm.member.user.email,
          roleName: pm.member.role.name,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  @Patch(':projectId')
  @RequirePermission('project', 'edit')
  async update(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Body({ schema: projectSchema }) body: z.output<typeof projectSchema>,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.assertBranch(member, body.branchId);
    await this.prisma.project.update({
      where: { id: projectId },
      data: { ...body, siteRadiusM: body.siteRadiusM === null ? null : Math.round(body.siteRadiusM) },
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'project', entityId: projectId, action: 'update', changes: body });
    return this.detail(member, projectId);
  }

  @Patch(':projectId/status')
  @RequirePermission('project', 'edit')
  async setStatus(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Body({ schema: projectStatusSchema }) body: z.output<typeof projectStatusSchema>,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.prisma.project.update({ where: { id: projectId }, data: { status: body.status } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'project', entityId: projectId, action: 'status', changes: body });
    return { ok: true };
  }

  @Post(':projectId/pin')
  @RequirePermission('project', 'view')
  @HttpCode(204)
  async pin(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.prisma.projectPin.upsert({
      where: { projectId_memberId: { projectId, memberId: member.id } },
      create: { projectId, memberId: member.id },
      update: {},
    });
  }

  @Delete(':projectId/pin')
  @RequirePermission('project', 'view')
  @HttpCode(204)
  async unpin(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string) {
    await this.prisma.projectPin.deleteMany({ where: { projectId, memberId: member.id } });
  }

  @Put(':projectId/members')
  @RequirePermission('project', 'edit')
  async setMembers(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Body({ schema: projectMembersSchema }) body: z.output<typeof projectMembersSchema>,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    const ids = [...new Set(body.memberIds)];
    const valid = await this.prisma.companyMember.count({ where: { id: { in: ids }, companyId: member.companyId, status: 'active' } });
    if (valid !== ids.length) throw new BadRequestException('One or more people are not members of this company');
    await this.prisma.$transaction([
      this.prisma.projectMember.deleteMany({ where: { projectId, memberId: { notIn: ids } } }),
      this.prisma.projectMember.createMany({ data: ids.map((memberId) => ({ projectId, memberId })), skipDuplicates: true }),
    ]);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'project', entityId: projectId, action: 'team', changes: { memberIds: ids } });
    return this.detail(member, projectId);
  }

  @Delete(':projectId')
  @RequirePermission('project', 'delete')
  @HttpCode(204)
  async remove(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.prisma.project.update({ where: { id: projectId }, data: { deletedAt: new Date() } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'project', entityId: projectId, action: 'delete' });
  }

  private async assertBranch(member: MemberContext, branchId: string | null) {
    if (!branchId) return;
    const ok = await this.prisma.branch.count({ where: { id: branchId, companyId: member.companyId, deletedAt: null } });
    if (!ok) throw new BadRequestException('Pick a valid branch');
  }
}
