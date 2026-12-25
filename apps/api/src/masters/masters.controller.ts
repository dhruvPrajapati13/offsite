import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { branchSchema, costCodeSchema, departmentSchema, unitSchema } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../common/audit.service.js';
import { parseOrThrow } from '../common/http.js';
import { CurrentMember, RequirePermission, type MemberContext } from '../common/request-context.js';

/**
 * Simple company-level lists edited in Settings and used in dropdowns elsewhere:
 * branches, departments, cost codes and units.
 */
const KINDS = {
  branches: { schema: branchSchema, model: 'branch', orderBy: { name: 'asc' } },
  departments: { schema: departmentSchema, model: 'department', orderBy: { name: 'asc' } },
  'cost-codes': { schema: costCodeSchema, model: 'costCode', orderBy: { code: 'asc' } },
  units: { schema: unitSchema, model: 'unit', orderBy: { name: 'asc' } },
} as const;
type Kind = keyof typeof KINDS;

const kindParam = { schema: z.enum(Object.keys(KINDS) as [Kind, ...Kind[]]) };
const uuid = { schema: z.uuid() };

// Minimal shape shared by the four Prisma delegates used here.
interface Delegate {
  findMany(args: object): Promise<unknown[]>;
  findFirst(args: object): Promise<unknown>; // the row, or null
  create(args: object): Promise<{ id: string }>;
  update(args: object): Promise<unknown>;
}

@Controller('companies/:companyId/masters/:kind')
export class MastersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private delegate(kind: Kind): Delegate {
    return this.prisma[KINDS[kind].model] as unknown as Delegate;
  }

  /** Any member may read these lists (they feed dropdowns). */
  @Get()
  list(@CurrentMember() member: MemberContext, @Param('kind', kindParam) kind: Kind) {
    return this.delegate(kind).findMany({
      where: { companyId: member.companyId, deletedAt: null },
      orderBy: KINDS[kind].orderBy,
    });
  }

  @Post()
  @RequirePermission('settings', 'edit')
  async create(@CurrentMember() member: MemberContext, @Param('kind', kindParam) kind: Kind, @Body() raw: unknown) {
    const data = parseOrThrow(KINDS[kind].schema, raw) as Record<string, unknown>;
    await this.assertGroup(member, kind, data);
    const row = await this.delegate(kind).create({ data: { ...data, companyId: member.companyId } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: kind, entityId: row.id, action: 'create', changes: data });
    return row;
  }

  @Patch(':id')
  @RequirePermission('settings', 'edit')
  async update(
    @CurrentMember() member: MemberContext,
    @Param('kind', kindParam) kind: Kind,
    @Param('id', uuid) id: string,
    @Body() raw: unknown,
  ) {
    const data = parseOrThrow(KINDS[kind].schema, raw) as Record<string, unknown>;
    await this.findOrThrow(member, kind, id);
    await this.assertGroup(member, kind, data, id);
    const row = await this.delegate(kind).update({ where: { id }, data });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: kind, entityId: id, action: 'update', changes: data });
    return row;
  }

  @Delete(':id')
  @RequirePermission('settings', 'edit')
  @HttpCode(204)
  async remove(@CurrentMember() member: MemberContext, @Param('kind', kindParam) kind: Kind, @Param('id', uuid) id: string) {
    await this.findOrThrow(member, kind, id);
    if (kind === 'cost-codes') await this.prisma.costCode.updateMany({ where: { groupId: id }, data: { groupId: null } });
    await this.delegate(kind).update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: kind, entityId: id, action: 'delete' });
  }

  /** Cost codes nest one level: a code with codes under it can't go under another. */
  private async assertGroup(member: MemberContext, kind: Kind, data: Record<string, unknown>, id?: string) {
    const groupId = data.groupId as string | null | undefined;
    if (kind !== 'cost-codes' || !groupId) return;
    const bad = (message: string) => new BadRequestException({ message, errors: [{ path: 'groupId', message }] });
    const group = await this.prisma.costCode.findFirst({ where: { id: groupId, companyId: member.companyId, deletedAt: null } });
    if (!group || group.id === id) throw bad('Pick another cost code');
    if (group.groupId) throw bad(`${group.name} is itself under another cost code`);
    if (id && (await this.prisma.costCode.count({ where: { groupId: id, deletedAt: null } }))) throw bad('This cost code has codes under it');
  }

  private async findOrThrow(member: MemberContext, kind: Kind, id: string) {
    const row = await this.delegate(kind).findFirst({ where: { id, companyId: member.companyId, deletedAt: null } });
    if (!row) throw new NotFoundException('Not found');
    return row;
  }
}
