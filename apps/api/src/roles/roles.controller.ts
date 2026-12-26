import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { z } from 'zod';
import { roleSchema, type PermissionMatrix } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { claimVersion } from '../common/unit-of-work.js';
import { AuditService } from '../common/audit.service.js';
import { CurrentMember, RequirePermission, type MemberContext } from '../common/request-context.js';
import { assertWithinOwnAccess } from '../common/role-access.js';

const uuid = { schema: z.uuid() };

@Controller('companies/:companyId/roles')
export class RolesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermission('settings', 'view')
  async list(@CurrentMember() member: MemberContext) {
    const roles = await this.prisma.role.findMany({
      where: { companyId: member.companyId },
      orderBy: [{ isSystem: 'desc' }, { createdAt: 'asc' }],
      include: { _count: { select: { members: { where: { status: 'active' } } } } },
    });
    return roles.map((r) => ({
      id: r.id,
      version: r.version,
      key: r.key,
      name: r.name,
      isAdmin: r.isAdmin,
      isSystem: r.isSystem,
      permissions: r.permissions as PermissionMatrix,
      memberCount: r._count.members,
    }));
  }

  /** Names only, for pickers (a staff party's role). Any member can read them. */
  @Get('options')
  options(@CurrentMember() member: MemberContext) {
    return this.prisma.role.findMany({
      where: { companyId: member.companyId },
      orderBy: [{ isSystem: 'desc' }, { createdAt: 'asc' }],
      select: { id: true, name: true },
    });
  }

  @Post()
  @RequirePermission('settings', 'edit')
  async create(@CurrentMember() member: MemberContext, @Body({ schema: roleSchema }) body: z.output<typeof roleSchema>) {
    assertWithinOwnAccess(member, { permissions: body.permissions });
    const role = await this.prisma.role.create({
      data: { companyId: member.companyId, name: body.name, permissions: body.permissions },
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'role', entityId: role.id, action: 'create', changes: body });
    return role;
  }

  @Patch(':roleId')
  @RequirePermission('settings', 'edit')
  async update(
    @CurrentMember() member: MemberContext,
    @Param('roleId', uuid) roleId: string,
    @Body({ schema: roleSchema }) body: z.output<typeof roleSchema>,
  ) {
    const role = await this.find(member, roleId);
    if (role.isAdmin) throw new BadRequestException('The Admin role always has full access and cannot be changed');
    if (role.id === member.roleId) throw new ForbiddenException('You can’t change your own role; ask an Admin');
    assertWithinOwnAccess(member, role);
    assertWithinOwnAccess(member, { permissions: body.permissions });
    await claimVersion(this.prisma, 'role', roleId);
    const updated = await this.prisma.role.update({
      where: { id: roleId },
      // System roles keep their names so they stay recognisable; their permissions can change.
      data: { name: role.isSystem ? role.name : body.name, permissions: body.permissions },
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'role', entityId: roleId, action: 'update', changes: body });
    return updated;
  }

  @Delete(':roleId')
  @RequirePermission('settings', 'edit')
  @HttpCode(204)
  async remove(@CurrentMember() member: MemberContext, @Param('roleId', uuid) roleId: string) {
    const role = await this.find(member, roleId);
    if (role.isSystem) throw new BadRequestException('Built-in roles cannot be deleted');
    assertWithinOwnAccess(member, role);
    const inUse = await this.prisma.companyMember.count({ where: { roleId, status: 'active' } });
    if (inUse) throw new BadRequestException('Move the members in this role to another role first');
    if (await this.prisma.invitation.count({ where: { roleId, expiresAt: { gte: new Date() } } })) {
      throw new BadRequestException('Someone is invited with this role. Cancel that invite first');
    }
    await this.prisma.$transaction([
      this.prisma.companyMember.deleteMany({ where: { roleId, status: 'removed' } }),
      this.prisma.invitation.deleteMany({ where: { roleId } }),
      this.prisma.role.delete({ where: { id: roleId } }),
    ]);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'role', entityId: roleId, action: 'delete', changes: { name: role.name } });
  }

  private async find(member: MemberContext, roleId: string) {
    const role = await this.prisma.role.findFirst({ where: { id: roleId, companyId: member.companyId } });
    if (!role) throw new NotFoundException('Role not found');
    return role;
  }
}
