import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  PARTY_TYPES,
  partyActiveSchema,
  partyBalanceEffect,
  partySchema,
  projectPartySchema,
  round2,
  type TransactionKind,
} from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { effectOnParty, entryLabel, LABEL_ITEMS, POSTED, touchesParty } from '../common/money.js';
import { claimVersion } from '../common/unit-of-work.js';
import { AuditService } from '../common/audit.service.js';
import { isoDate, num } from '../common/assert.js';
import { CurrentMember, hasPermission, RequirePermission, type MemberContext } from '../common/request-context.js';
import { getAccessibleProject } from '../common/project-access.js';
import { seenBy } from '../common/own-transactions.js';
import { partyMemberId } from '../common/staff-link.js';
import { claimPartyCode, nextPartyCode } from '../common/numbering.js';
import { AttachmentsService } from '../files/attachments.service.js';

const uuid = { schema: z.uuid() };
/** Aadhaar and PAN stay out of every answer except the edit form's. */
const PRIVATE = { aadhaar: true, pan: true } as const;
type PartyBody = z.output<typeof partySchema>;
const teamQuery = z.object({ projectId: z.uuid().optional() });
const teamMemberBody = z.object({ memberId: z.uuid() });
const listQuery = z.object({ type: z.enum(PARTY_TYPES).optional(), search: z.string().trim().max(100).optional() });

@Controller('companies/:companyId')
export class PartiesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly attachments: AttachmentsService,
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
      select: { id: true, type: true, code: true, active: true, name: true, phone: true, email: true, gstin: true, address: true, openingBalance: !member.projectFinanceOnly, memberId: true, role: { select: { id: true, name: true } } },
    });
  }

  /** The Party ID a new party gets if it's left as suggested. */
  @Get('parties/next-code')
  @RequirePermission('finance', 'create')
  async nextCode(@CurrentMember() member: MemberContext) {
    return { code: await nextPartyCode(this.prisma, member.companyId) };
  }

  /**
   * Team members with no party yet, so they can be paid without adding one by hand: those on the project, or
   * everyone for an office entry. The signed-in member is left out.
   */
  @Get('parties/team-members')
  @RequirePermission('finance', 'create')
  async teamMembers(@CurrentMember() member: MemberContext, @Query({ schema: teamQuery }) q: z.output<typeof teamQuery>) {
    if (q.projectId) await getAccessibleProject(this.prisma, member, q.projectId);
    const rows = await this.prisma.companyMember.findMany({
      where: {
        companyId: member.companyId,
        status: 'active',
        id: { not: member.id },
        parties: { none: { deletedAt: null } },
        ...(q.projectId ? { OR: [{ allProjects: true }, { role: { isAdmin: true } }, { projectMembers: { some: { projectId: q.projectId } } }] } : {}),
      },
      select: { id: true, user: { select: { name: true } }, role: { select: { name: true } } },
      orderBy: { user: { name: 'asc' } },
    });
    return rows.map((m) => ({ memberId: m.id, name: m.user.name, role: m.role.name }));
  }

  /** The staff party of a team member, added from their profile the first time they're paid. */
  @Post('parties/team-members')
  @RequirePermission('finance', 'create')
  async partyForMember(@CurrentMember() member: MemberContext, @Body({ schema: teamMemberBody }) body: z.output<typeof teamMemberBody>) {
    const m = await this.prisma.companyMember.findFirst({
      where: { id: body.memberId, companyId: member.companyId, status: 'active' },
      select: { id: true, roleId: true, departmentId: true, joiningDate: true, user: { select: { name: true, phone: true, email: true } } },
    });
    if (!m) throw new NotFoundException('Team member not found');
    const { id, created } = await this.prisma.$transaction(async (tx) => {
      // Takes the company's party lock, so two people paying the same member at once share one party.
      const code = await claimPartyCode(tx, member.companyId, null);
      const existing = await tx.party.findFirst({ where: { companyId: member.companyId, memberId: m.id, deletedAt: null }, orderBy: { createdAt: 'asc' }, select: { id: true } });
      if (existing) return { id: existing.id, created: false };
      const p = await tx.party.create({
        data: {
          companyId: member.companyId,
          createdById: member.userId,
          type: 'staff',
          code,
          name: m.user.name,
          phone: m.user.phone,
          email: m.user.email,
          memberId: m.id,
          roleId: m.roleId,
          departmentId: m.departmentId,
          joiningDate: m.joiningDate,
        },
        select: { id: true },
      });
      return { id: p.id, created: true };
    });
    if (created) await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'party', entityId: id, action: 'create', changes: { name: m.user.name, memberId: m.id } });
    return { id };
  }

  /** Everything the edit form needs, including the Aadhaar and PAN numbers and their scans. */
  @Get('parties/:partyId')
  @RequirePermission('finance', 'edit')
  async detail(@CurrentMember() member: MemberContext, @Param('partyId', uuid) partyId: string) {
    const p = await this.findParty(member, partyId);
    const [role, aadhaarFiles, panFiles] = await Promise.all([
      p.roleId ? this.prisma.role.findUnique({ where: { id: p.roleId }, select: { id: true, name: true } }) : null,
      this.attachments.listFor('party_aadhaar', [p.id]),
      this.attachments.listFor('party_pan', [p.id]),
    ]);
    return {
      id: p.id,
      type: p.type,
      code: p.code,
      active: p.active,
      name: p.name,
      phone: p.phone,
      email: p.email,
      gstin: p.gstin,
      address: p.address,
      openingBalance: member.projectFinanceOnly ? 0 : num(p.openingBalance),
      memberId: p.memberId,
      role,
      departmentId: p.departmentId,
      joiningDate: p.joiningDate ? isoDate(p.joiningDate) : null,
      aadhaar: p.aadhaar,
      pan: p.pan,
      aadhaarFiles: aadhaarFiles.get(p.id) ?? [],
      panFiles: panFiles.get(p.id) ?? [],
    };
  }

  @Post('parties')
  @RequirePermission('finance', 'create')
  async create(@CurrentMember() member: MemberContext, @Body({ schema: partySchema }) body: PartyBody) {
    const { aadhaarFileIds, panFileIds, ...fields } = body;
    const links = await this.links(member, body);
    const party = await this.prisma.$transaction(async (tx) => {
      const code = await claimPartyCode(tx, member.companyId, body.code);
      const p = await tx.party.create({ data: { ...fields, ...links, code, openingBalance: member.projectFinanceOnly ? 0 : fields.openingBalance, companyId: member.companyId, createdById: member.userId }, omit: PRIVATE });
      const ctx = { companyId: member.companyId, projectId: null, userId: member.userId };
      await this.attachments.claim(aadhaarFileIds, ctx, { type: 'party_aadhaar', id: p.id }, tx);
      await this.attachments.claim(panFileIds, ctx, { type: 'party_pan', id: p.id }, tx);
      return p;
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'party', entityId: party.id, action: 'create', changes: body });
    return party;
  }

  @Patch('parties/:partyId')
  @RequirePermission('finance', 'edit')
  async update(
    @CurrentMember() member: MemberContext,
    @Param('partyId', uuid) partyId: string,
    @Body({ schema: partySchema }) body: PartyBody,
  ) {
    const existing = await this.findParty(member, partyId);
    await claimVersion(this.prisma, 'party', partyId);
    const { aadhaarFileIds, panFileIds, ...fields } = body;
    const links = await this.links(member, body, existing.departmentId);
    const party = await this.prisma.$transaction(async (tx) => {
      // Left empty, the party keeps the ID it has.
      const code = existing.code && (!body.code || body.code === existing.code) ? existing.code : await claimPartyCode(tx, member.companyId, body.code, partyId);
      const ctx = { companyId: member.companyId, projectId: null, userId: member.userId };
      await this.attachments.sync(aadhaarFileIds, ctx, { type: 'party_aadhaar', id: partyId }, tx);
      await this.attachments.sync(panFileIds, ctx, { type: 'party_pan', id: partyId }, tx);
      return tx.party.update({ where: { id: partyId }, data: { ...fields, ...links, code, openingBalance: member.projectFinanceOnly ? undefined : fields.openingBalance }, omit: PRIVATE });
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'party', entityId: partyId, action: 'update', changes: body });
    return member.projectFinanceOnly ? { ...party, openingBalance: 0 } : party;
  }

  /** An inactive party keeps its ledger and balance, but isn't offered for new entries. */
  @Patch('parties/:partyId/active')
  @RequirePermission('finance', 'edit')
  @HttpCode(204)
  async setActive(@CurrentMember() member: MemberContext, @Param('partyId', uuid) partyId: string, @Body({ schema: partyActiveSchema }) body: z.output<typeof partyActiveSchema>) {
    await this.findParty(member, partyId);
    await this.prisma.party.update({ where: { id: partyId }, data: { active: body.active } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'party', entityId: partyId, action: 'update', changes: body });
  }

  @Delete('parties/:partyId')
  @RequirePermission('finance', 'delete')
  @HttpCode(204)
  async remove(@CurrentMember() member: MemberContext, @Param('partyId', uuid) partyId: string) {
    await this.findParty(member, partyId);
    // Theirs, and what they paid for the company: petty cash spent, or another party paid.
    const used = await this.prisma.transaction.count({ where: { ...touchesParty(partyId), deletedAt: null } });
    if (used) throw new BadRequestException('This party has transactions; it can’t be deleted');
    const [orders, work, machines] = await Promise.all([
      this.prisma.purchaseOrder.count({ where: { vendorId: partyId, status: 'open' } }),
      this.prisma.workOrder.count({ where: { partyId, status: 'open' } }),
      this.prisma.equipment.count({ where: { vendorId: partyId, active: true, deletedAt: null } }),
    ]);
    if (orders || work) throw new BadRequestException('This party has open orders. Close or cancel them first');
    if (machines) throw new BadRequestException('Equipment is rented from this party. Mark it inactive first');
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
      include: { party: { include: { role: { select: { id: true, name: true } } } } },
      orderBy: { party: { name: 'asc' } },
    });
    const [sums, spent] = showMoney
      ? await Promise.all([
          this.prisma.transaction.groupBy({ by: ['partyId', 'type'], where: { projectId, ...POSTED, partyId: { not: null } }, _sum: { total: true } }),
          this.prisma.transaction.groupBy({ by: ['chargedToPartyId', 'type'], where: { projectId, ...POSTED, chargedToPartyId: { not: null } }, _sum: { total: true } }),
        ])
      : [[], []];
    const balance = new Map<string, { balance: number; billed: number; paid: number }>();
    for (const s of sums) {
      const b = balance.get(s.partyId!) ?? { balance: 0, billed: 0, paid: 0 };
      const total = Number(s._sum.total ?? 0);
      b.balance = round2(b.balance + partyBalanceEffect(s.type as TransactionKind, total));
      if (s.type === 'purchase' || s.type === 'sales_invoice') b.billed = round2(b.billed + total);
      if (s.type === 'payment_in' || s.type === 'payment_out' || s.type === 'party_payment') b.paid = round2(b.paid + total);
      balance.set(s.partyId!, b);
    }
    // Petty cash they spent, or what they paid another party, is no longer owed by them.
    for (const s of spent) {
      const b = balance.get(s.chargedToPartyId!) ?? { balance: 0, billed: 0, paid: 0 };
      const total = Number(s._sum.total ?? 0);
      balance.set(s.chargedToPartyId!, { ...b, balance: round2(b.balance - total), paid: s.type === 'party_payment' ? round2(b.paid + total) : b.paid });
    }
    return links.map(({ party: p }) => ({
      id: p.id,
      type: p.type,
      code: p.code,
      active: p.active,
      name: p.name,
      phone: p.phone,
      email: p.email,
      gstin: p.gstin,
      address: p.address,
      openingBalance: member.projectFinanceOnly ? 0 : p.openingBalance,
      memberId: p.memberId,
      role: p.role,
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
    const used = await this.prisma.transaction.count({ where: { projectId, ...touchesParty(partyId), deletedAt: null } });
    if (used) throw new BadRequestException('This party has transactions on this project; it can’t be removed');
    await this.prisma.projectParty.deleteMany({ where: { projectId, partyId } });
  }

  /** Every transaction with the party on this project (and what they spent from petty cash), oldest first, with a running balance. */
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
      where: { projectId, ...touchesParty(partyId), ...POSTED },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
      include: { items: LABEL_ITEMS },
    });
    let running = 0;
    const entries = rows.map((t) => {
      const effect = effectOnParty(partyId, t, Number(t.total));
      running = round2(running + effect);
      const type = seenBy(member, { ...t, party: t.partyId === partyId ? party : null }).myType ?? t.type;
      return {
        id: t.id,
        date: isoDate(t.date),
        type,
        label: entryLabel({ ...t, type }),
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

  /** The login, role and department a party points at, checked against the company's. The department it already has may since be deleted. */
  private async links(member: MemberContext, body: PartyBody, department: string | null = null) {
    const [memberId, roleId, departmentOk] = await Promise.all([
      partyMemberId(this.prisma, member.companyId, body),
      this.partyRoleId(member, body),
      body.departmentId && body.departmentId !== department ? this.prisma.department.count({ where: { id: body.departmentId, companyId: member.companyId, deletedAt: null } }) : 1,
    ]);
    if (!departmentOk) throw new BadRequestException({ message: 'Pick a valid department', errors: [{ path: 'departmentId', message: 'Pick a valid department' }] });
    return { memberId, roleId };
  }

  /** Only staff parties carry a role; it must be one of the company's. */
  private async partyRoleId(member: MemberContext, body: PartyBody) {
    if (body.type !== 'staff' || !body.roleId) return null;
    if (!(await this.prisma.role.count({ where: { id: body.roleId, companyId: member.companyId } }))) {
      throw new BadRequestException({ message: 'Pick a valid role', errors: [{ path: 'type', message: 'Pick a valid role' }] });
    }
    return body.roleId;
  }

  private async findParty(member: MemberContext, partyId: string) {
    const party = await this.prisma.party.findFirst({ where: { id: partyId, companyId: member.companyId, deletedAt: null } });
    if (!party) throw new NotFoundException('Party not found');
    return party;
  }
}

