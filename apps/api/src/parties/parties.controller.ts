import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  PARTY_TYPES,
  partyBalanceEffect,
  partySchema,
  projectPartySchema,
  round2,
  type TransactionKind,
} from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { POSTED } from '../common/money.js';
import { AuditService } from '../common/audit.service.js';
import { isoDate, num } from '../common/assert.js';
import { CurrentMember, hasPermission, RequirePermission, type MemberContext } from '../common/request-context.js';
import { getAccessibleProject } from '../common/project-access.js';
import { partyMemberId } from '../common/staff-link.js';

const uuid = { schema: z.uuid() };
const listQuery = z.object({ type: z.enum(PARTY_TYPES).optional(), search: z.string().trim().max(100).optional() });

@Controller('companies/:companyId')
export class PartiesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ---------- Company-wide party list ----------

  /** Any member may read the list: it feeds party pickers. */
  @Get('parties')
  list(@CurrentMember() member: MemberContext, @Query({ schema: listQuery }) q: z.output<typeof listQuery>) {
    return this.prisma.party.findMany({
      where: {
        companyId: member.companyId,
        deletedAt: null,
        ...(q.type ? { type: q.type } : {}),
        ...(q.search ? { name: { contains: q.search, mode: 'insensitive' } } : {}),
      },
      orderBy: { name: 'asc' },
      select: { id: true, type: true, name: true, phone: true, email: true, gstin: true, address: true, openingBalance: true, memberId: true },
    });
  }

  @Post('parties')
  @RequirePermission('finance', 'create')
  async create(@CurrentMember() member: MemberContext, @Body({ schema: partySchema }) body: z.output<typeof partySchema>) {
    const memberId = await partyMemberId(this.prisma, member.companyId, body);
    const party = await this.prisma.party.create({ data: { ...body, memberId, companyId: member.companyId, createdById: member.userId } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'party', entityId: party.id, action: 'create', changes: body });
    return party;
  }

  @Patch('parties/:partyId')
  @RequirePermission('finance', 'edit')
  async update(
    @CurrentMember() member: MemberContext,
    @Param('partyId', uuid) partyId: string,
    @Body({ schema: partySchema }) body: z.output<typeof partySchema>,
  ) {
    await this.findParty(member, partyId);
    const memberId = await partyMemberId(this.prisma, member.companyId, body);
    const party = await this.prisma.party.update({ where: { id: partyId }, data: { ...body, memberId } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'party', entityId: partyId, action: 'update', changes: body });
    return party;
  }

  @Delete('parties/:partyId')
  @RequirePermission('finance', 'delete')
  @HttpCode(204)
  async remove(@CurrentMember() member: MemberContext, @Param('partyId', uuid) partyId: string) {
    await this.findParty(member, partyId);
    const used = await this.prisma.transaction.count({ where: { partyId, deletedAt: null } });
    if (used) throw new BadRequestException('This party has transactions; it can’t be deleted');
    await this.prisma.party.update({ where: { id: partyId }, data: { deletedAt: new Date() } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'party', entityId: partyId, action: 'delete' });
  }

  // ---------- Parties on a project ----------

  /** Parties linked to the project. Balances are included for members who can view finance. */
  @Get('projects/:projectId/parties')
  @RequirePermission('project', 'view')
  async projectParties(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    const showMoney = hasPermission(member, 'finance', 'view');
    const links = await this.prisma.projectParty.findMany({
      where: { projectId, party: { deletedAt: null } },
      include: { party: true },
      orderBy: { party: { name: 'asc' } },
    });
    const sums = showMoney
      ? await this.prisma.transaction.groupBy({
          by: ['partyId', 'type'],
          where: { projectId, ...POSTED, partyId: { not: null } },
          _sum: { total: true },
        })
      : [];
    const balance = new Map<string, { balance: number; billed: number; paid: number }>();
    for (const s of sums) {
      const b = balance.get(s.partyId!) ?? { balance: 0, billed: 0, paid: 0 };
      const total = Number(s._sum.total ?? 0);
      b.balance = round2(b.balance + partyBalanceEffect(s.type as TransactionKind, total));
      if (s.type === 'purchase' || s.type === 'sales_invoice') b.billed = round2(b.billed + total);
      if (s.type === 'payment_in' || s.type === 'payment_out') b.paid = round2(b.paid + total);
      balance.set(s.partyId!, b);
    }
    return links.map(({ party: p }) => ({
      id: p.id,
      type: p.type,
      name: p.name,
      phone: p.phone,
      email: p.email,
      gstin: p.gstin,
      address: p.address,
      ...(showMoney ? balance.get(p.id) ?? { balance: 0, billed: 0, paid: 0 } : { balance: null, billed: null, paid: null }),
    }));
  }

  @Post('projects/:projectId/parties')
  @RequirePermission('project', 'view')
  @HttpCode(204)
  async addToProject(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Body({ schema: projectPartySchema }) body: z.output<typeof projectPartySchema>,
  ) {
    this.assertCanLink(member);
    await getAccessibleProject(this.prisma, member, projectId);
    await this.findParty(member, body.partyId);
    await this.prisma.projectParty.upsert({
      where: { projectId_partyId: { projectId, partyId: body.partyId } },
      create: { projectId, partyId: body.partyId },
      update: {},
    });
  }

  @Delete('projects/:projectId/parties/:partyId')
  @RequirePermission('project', 'view')
  @HttpCode(204)
  async removeFromProject(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('partyId', uuid) partyId: string,
  ) {
    this.assertCanLink(member);
    await getAccessibleProject(this.prisma, member, projectId);
    const used = await this.prisma.transaction.count({ where: { projectId, partyId, deletedAt: null } });
    if (used) throw new BadRequestException('This party has transactions on this project; it can’t be removed');
    await this.prisma.projectParty.deleteMany({ where: { projectId, partyId } });
  }

  /** Every transaction with the party on this project, oldest first, with a running balance. */
  @Get('projects/:projectId/parties/:partyId/ledger')
  @RequirePermission('finance', 'view')
  async ledger(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('partyId', uuid) partyId: string,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    const party = await this.findParty(member, partyId);
    const rows = await this.prisma.transaction.findMany({
      where: { projectId, partyId, ...POSTED },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    });
    let running = 0;
    const entries = rows.map((t) => {
      const effect = partyBalanceEffect(t.type as TransactionKind, Number(t.total));
      running = round2(running + effect);
      return {
        id: t.id,
        date: isoDate(t.date),
        type: t.type,
        reference: t.reference,
        total: num(t.total),
        debit: effect > 0 ? effect : 0,
        credit: effect < 0 ? -effect : 0,
        balance: running,
      };
    });
    return { party: { id: party.id, name: party.name, type: party.type }, entries, balance: running };
  }

  /** Linking parties is part of project setup (project edit) or of entering money (finance create). */
  private assertCanLink(member: MemberContext) {
    if (hasPermission(member, 'project', 'edit') || hasPermission(member, 'finance', 'create')) return;
    throw new ForbiddenException("Your role doesn't allow this action");
  }

  private async findParty(member: MemberContext, partyId: string) {
    const party = await this.prisma.party.findFirst({ where: { id: partyId, companyId: member.companyId, deletedAt: null } });
    if (!party) throw new NotFoundException('Party not found');
    return party;
  }
}

