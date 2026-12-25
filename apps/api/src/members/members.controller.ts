import {
  BadRequestException,
  Body,
  ConflictException,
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
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { inviteMemberSchema, updateMemberSchema } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../common/audit.service.js';
import { CurrentMember, RequirePermission, type MemberContext } from '../common/request-context.js';
import { assertWithinOwnAccess } from '../common/role-access.js';
import { MailService } from '../mail/mail.service.js';
import { AuthService, INVITE_DAYS } from '../auth/auth.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { linkPartiesToMember } from '../common/staff-link.js';

const uuid = { schema: z.uuid() };

function temporaryPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < 10; i++) out += chars[randomInt(chars.length)];
  return out;
}

@Controller('companies/:companyId/members')
export class MembersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly mail: MailService,
  ) {}

  /** Lightweight list for pickers (project team etc.). Any member can read names. */
  @Get('directory')
  async directory(@CurrentMember() member: MemberContext) {
    const rows = await this.prisma.companyMember.findMany({
      where: { companyId: member.companyId, status: 'active' },
      include: { user: { select: { name: true, email: true } }, role: { select: { id: true, name: true, isAdmin: true } } },
      orderBy: { user: { name: 'asc' } },
    });
    return rows.map((m) => ({
      id: m.id,
      name: m.user.name,
      email: m.user.email,
      roleId: m.role.id,
      roleName: m.role.name,
      allProjects: m.allProjects || m.role.isAdmin,
    }));
  }

  @Get()
  @RequirePermission('settings', 'view')
  async list(@CurrentMember() member: MemberContext) {
    const rows = await this.prisma.companyMember.findMany({
      where: { companyId: member.companyId, status: 'active' },
      include: {
        user: { select: { id: true, name: true, email: true, phone: true } },
        role: { select: { id: true, name: true, isAdmin: true } },
        department: { select: { id: true, name: true } },
        projectMembers: { select: { projectId: true }, where: { project: { deletedAt: null } } },
      },
      orderBy: { user: { name: 'asc' } },
    });
    return rows.map((m) => ({
      id: m.id,
      userId: m.user.id,
      name: m.user.name,
      email: m.user.email,
      phone: m.user.phone,
      role: m.role,
      department: m.department,
      allProjects: m.allProjects || m.role.isAdmin,
      projectIds: m.projectMembers.map((p) => p.projectId),
      isYou: m.id === member.id,
      joinedAt: m.createdAt,
    }));
  }

  /**
   * Adds someone to the company. A new person is mailed a link to choose a password; when mail isn't set up they
   * get a temporary password instead, returned once so the admin can share it.
   */
  @Post()
  @RequirePermission('settings', 'edit')
  async invite(@CurrentMember() member: MemberContext, @Body({ schema: inviteMemberSchema }) body: z.output<typeof inviteMemberSchema>) {
    const companyId = member.companyId;
    assertWithinOwnAccess(member, await this.assertRole(companyId, body.roleId));
    await this.assertProjects(companyId, body.projectIds);
    await this.assertProjectAccess(member, body.allProjects, body.projectIds);
    const [company, seatsUsed] = await Promise.all([
      this.prisma.company.findUniqueOrThrow({ where: { id: companyId } }),
      this.prisma.companyMember.count({ where: { companyId, status: 'active' } }),
    ]);
    if (seatsUsed >= company.seatLimit) {
      throw new BadRequestException(`All ${company.seatLimit} seats are in use. Remove someone or raise the seat limit.`);
    }
    let tempPassword: string | null = null;
    let isNew = false;
    const result = await this.prisma.$transaction(async (tx) => {
      let user = await tx.user.findUnique({ where: { email: body.email } });
      if (!user) {
        isNew = true;
        const password = temporaryPassword();
        if (!this.mail.enabled) tempPassword = password;
        user = await tx.user.create({
          data: {
            name: body.name,
            email: body.email,
            phone: body.phone,
            passwordHash: await this.auth.hashPassword(password),
            mustChangePassword: true,
          },
        });
      }
      const existing = await tx.companyMember.findUnique({ where: { companyId_userId: { companyId, userId: user.id } } });
      if (existing?.status === 'active') throw new ConflictException(`${user.name} is already a member of this company`);
      const data = { roleId: body.roleId, allProjects: body.allProjects, status: 'active' as const };
      const m = existing
        ? await tx.companyMember.update({ where: { id: existing.id }, data })
        : await tx.companyMember.create({ data: { ...data, companyId, userId: user.id } });
      await this.setProjects(tx, m.id, body.projectIds);
      // Staff and worker parties with this mobile number become this person's petty cash.
      await linkPartiesToMember(tx, companyId, m.id, user.phone ?? body.phone);
      return { memberId: m.id, name: user.name, email: user.email, userId: user.id };
    });
    await this.audit.log({ companyId, userId: member.userId, entity: 'member', entityId: result.memberId, action: 'invite', changes: { email: body.email, roleId: body.roleId } });
    const { userId, ...added } = result;
    if (this.mail.enabled) {
      this.mail.sendAfterCommit({
        to: { name: added.name, address: added.email },
        subject: `You’ve been added to ${company.name} on Offsite`,
        lines: isNew
          ? [`${company.name} added you to its projects on Offsite. Choose a password to start.`, `The link works once, for ${INVITE_DAYS} days.`]
          : [`${company.name} added you to its projects on Offsite. Sign in with your usual password.`],
        action: isNew ? { url: await this.auth.passwordLink(userId, INVITE_DAYS * 24), label: 'Choose a password' } : { url: '/login', label: 'Sign in' },
      });
    }
    return { ...added, temporaryPassword: tempPassword, emailed: this.mail.enabled };
  }

  @Patch(':memberId')
  @RequirePermission('settings', 'edit')
  async update(
    @CurrentMember() member: MemberContext,
    @Param('memberId', uuid) memberId: string,
    @Body({ schema: updateMemberSchema }) body: z.output<typeof updateMemberSchema>,
  ) {
    const target = await this.findMember(member.companyId, memberId);
    assertWithinOwnAccess(member, target.role);
    if (body.roleId && body.roleId !== target.roleId) {
      const newRole = await this.assertRole(member.companyId, body.roleId);
      if (target.role.isAdmin && !newRole.isAdmin) await this.assertNotLastAdmin(member.companyId, memberId);
      if (memberId === member.id) throw new ForbiddenException('You can’t change your own role; ask another Admin');
      assertWithinOwnAccess(member, newRole);
    }
    if (body.projectIds) await this.assertProjects(member.companyId, body.projectIds);
    const current = target.projectMembers.map((p) => p.projectId);
    const added = (body.projectIds ?? []).filter((id) => !current.includes(id));
    const removed = body.projectIds ? current.filter((id) => !body.projectIds!.includes(id)) : [];
    const hadAll = target.allProjects || target.role.isAdmin;
    const allChanged = body.allProjects !== undefined && body.allProjects !== hadAll;
    if (memberId === member.id && (allChanged || added.length || removed.length)) throw new ForbiddenException('You can’t change your own project access; ask another Admin');
    await this.assertProjectAccess(member, allChanged && !!body.allProjects, added);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: target.userId }, select: { name: true, email: true } });
    const identity: { name?: string; email?: string } = {};
    if (body.name && body.name !== user.name) identity.name = body.name;
    if (body.email && body.email !== user.email) identity.email = body.email;
    if (identity.name || identity.email) await this.assertIdentityEditable(member.companyId, target.userId, identity.email);
    await this.prisma.$transaction(async (tx) => {
      if (identity.name || identity.email) await tx.user.update({ where: { id: target.userId }, data: identity });
      // A link mailed to the old address must not set this account's password.
      if (identity.email) await tx.passwordReset.deleteMany({ where: { userId: target.userId } });
      await tx.companyMember.update({
        where: { id: memberId },
        data: { roleId: body.roleId, allProjects: body.allProjects },
      });
      if (body.projectIds) await this.setProjects(tx, memberId, body.projectIds);
      if (body.phone !== undefined) {
        const phone = body.phone || null;
        await tx.user.update({ where: { id: target.userId }, data: { phone } });
        // Staff and worker parties with this number become theirs (their petty cash).
        await linkPartiesToMember(tx, member.companyId, memberId, phone);
      }
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'member', entityId: memberId, action: 'update', changes: body });
    return { ok: true };
  }

  /** For someone who can't sign in: mails a link, or gives a new temporary password when mail isn't set up. */
  @Post(':memberId/reset-password')
  @RequirePermission('settings', 'edit')
  @HttpCode(200)
  async resetPassword(@CurrentMember() member: MemberContext, @Param('memberId', uuid) memberId: string) {
    if (memberId === member.id) throw new BadRequestException('Change your own password from your profile menu');
    const target = await this.findMember(member.companyId, memberId);
    assertWithinOwnAccess(member, target.role);
    await this.assertOnlyHere(member.companyId, target.userId, 'reset their password');
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: target.userId }, select: { name: true, email: true } });
    let password: string | null = null;
    if (this.mail.enabled) {
      this.mail.sendAfterCommit({
        to: { name: user.name, address: user.email },
        subject: 'Choose a new Offsite password',
        lines: [`An Admin sent you this link to choose a new password. It works once, for ${INVITE_DAYS} days.`],
        action: { url: await this.auth.passwordLink(target.userId, INVITE_DAYS * 24), label: 'Choose a new password' },
      });
    } else {
      password = temporaryPassword();
      await this.auth.setPassword(this.prisma, target.userId, await this.auth.hashPassword(password), true);
    }
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'member', entityId: memberId, action: 'reset_password', changes: { email: user.email } });
    return { name: user.name, email: user.email, temporaryPassword: password, emailed: this.mail.enabled };
  }

  @Delete(':memberId')
  @RequirePermission('settings', 'edit')
  @HttpCode(204)
  async remove(@CurrentMember() member: MemberContext, @Param('memberId', uuid) memberId: string) {
    if (memberId === member.id) throw new BadRequestException("You can't remove yourself");
    const target = await this.findMember(member.companyId, memberId);
    assertWithinOwnAccess(member, target.role);
    if (target.role.isAdmin) await this.assertNotLastAdmin(member.companyId, memberId);
    await this.prisma.$transaction([
      this.prisma.companyMember.update({ where: { id: memberId }, data: { status: 'removed' } }),
      this.prisma.projectMember.deleteMany({ where: { memberId } }),
    ]);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'member', entityId: memberId, action: 'remove' });
  }

  private async findMember(companyId: string, memberId: string) {
    const m = await this.prisma.companyMember.findFirst({
      where: { id: memberId, companyId, status: 'active' },
      include: { role: true, projectMembers: { select: { projectId: true }, where: { project: { deletedAt: null } } } },
    });
    if (!m) throw new NotFoundException('Member not found');
    return m;
  }

  private async assertRole(companyId: string, roleId: string) {
    const role = await this.prisma.role.findFirst({ where: { id: roleId, companyId } });
    if (!role) throw new BadRequestException('Pick a valid role');
    return role;
  }

  private async assertProjects(companyId: string, projectIds: string[]) {
    if (!projectIds.length) return;
    const count = await this.prisma.project.count({ where: { id: { in: projectIds }, companyId, deletedAt: null } });
    if (count !== new Set(projectIds).size) throw new BadRequestException('One or more projects were not found');
  }

  /** Someone who can't open every project can only give access to the ones they can. */
  private async assertProjectAccess(member: MemberContext, allProjects: boolean, projectIds: string[]) {
    if (member.isAdmin || member.allProjects) return;
    if (allProjects) throw new ForbiddenException('Only someone with access to every project can give it');
    const ids = [...new Set(projectIds)];
    if (ids.length && (await this.prisma.projectMember.count({ where: { memberId: member.id, projectId: { in: ids } } })) !== ids.length) {
      throw new ForbiddenException('You can only give access to projects you can open');
    }
  }

  /**
   * A login can belong to several companies; an Admin here may only rename it, or change the email it signs in
   * with, when it belongs to this company alone. The new email must not be in use by another login.
   */
  private async assertIdentityEditable(companyId: string, userId: string, email?: string) {
    await this.assertOnlyHere(companyId, userId, 'change their name or email');
    if (email) {
      const taken = await this.prisma.user.findUnique({ where: { email }, select: { id: true } });
      if (taken && taken.id !== userId) {
        throw new ConflictException({ statusCode: 409, message: 'Another account already uses this email', errors: [{ path: 'email', message: 'Another account already uses this email' }] });
      }
    }
  }

  private async assertOnlyHere(companyId: string, userId: string, what: string) {
    if (await this.prisma.companyMember.count({ where: { userId, status: 'active', companyId: { not: companyId } } })) {
      throw new BadRequestException(`This person's login is also used in another company, so only they can ${what}.`);
    }
  }

  private async assertNotLastAdmin(companyId: string, exceptMemberId: string) {
    const admins = await this.prisma.companyMember.count({
      where: { companyId, status: 'active', role: { isAdmin: true }, id: { not: exceptMemberId } },
    });
    if (!admins) throw new BadRequestException('The company needs at least one Admin');
  }

  private async setProjects(tx: Prisma.TransactionClient, memberId: string, projectIds: string[]) {
    await tx.projectMember.deleteMany({ where: { memberId, projectId: { notIn: projectIds } } });
    if (projectIds.length) {
      await tx.projectMember.createMany({
        data: projectIds.map((projectId) => ({ projectId, memberId })),
        skipDuplicates: true,
      });
    }
  }
}
