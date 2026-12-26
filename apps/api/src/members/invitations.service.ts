import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { newPasswordSchema, type InvitationView, type PendingInvitation } from '@offsite/shared';
import { z } from 'zod';
import { AuthService, hashToken, INVITE_DAYS } from '../auth/auth.service.js';
import { AuditService } from '../common/audit.service.js';
import { parseOrThrow } from '../common/http.js';
import type { MemberContext } from '../common/request-context.js';
import { assertWithinOwnAccess } from '../common/role-access.js';
import { linkPartiesToMember } from '../common/staff-link.js';
import { config } from '../config.js';
import type { Prisma } from '../generated/prisma/client.js';
import { MailService } from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** Where someone fits in a company, decided by whoever adds them. */
export interface Access {
  roleId: string;
  allProjects: boolean;
  projectIds: string[];
}

const newToken = () => {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000) };
};

/**
 * Invitations by mail. The person becomes a member only when they accept, with the link and a password: a new one, or
 * the one of the account they already have, so neither a forwarded link nor an account someone else made with their
 * address is enough.
 */
@Injectable()
export class InvitationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
  ) {}

  async list(companyId: string): Promise<PendingInvitation[]> {
    const rows = await this.prisma.invitation.findMany({
      where: { companyId },
      include: { role: { select: { id: true, name: true, isAdmin: true } }, invitedBy: { select: { name: true } } },
      orderBy: { name: 'asc' },
    });
    return rows.map((i) => ({
      id: i.id,
      name: i.name,
      email: i.email,
      role: i.role,
      allProjects: i.allProjects || i.role.isAdmin,
      projectIds: i.projectIds,
      invitedBy: i.invitedBy.name,
      expiresAt: i.expiresAt.toISOString(),
      expired: i.expiresAt < new Date(),
    }));
  }

  /** The caller has checked the role, the projects and the seat. */
  async invite(member: MemberContext, person: { name: string; email: string; phone: string | null } & Access) {
    const { companyId, userId } = member;
    const { name, email, phone, roleId, allProjects, projectIds } = person;
    this.mail.assertDeliverable(email);
    const joined = await this.prisma.companyMember.findFirst({ where: { companyId, status: 'active', user: { email } }, include: { user: { select: { name: true } } } });
    if (joined) throw new ConflictException(`${joined.user.name} is already a member of this company`);
    await this.prisma.invitation.deleteMany({ where: { companyId, email, expiresAt: { lt: new Date() } } });
    if (await this.prisma.invitation.count({ where: { companyId, email } })) {
      const message = 'They already have an invite. Send it again from Pending invites, or cancel it first.';
      throw new ConflictException({ message, errors: [{ path: 'email', message }] });
    }
    const { token, ...link } = newToken();
    const { id } = await this.prisma.invitation.create({ data: { companyId, name, email, phone, roleId, allProjects, projectIds, invitedById: userId, ...link } });
    await this.audit.log({ companyId, userId, entity: 'invitation', entityId: id, action: 'invite', changes: { name, email, roleId } });
    await this.send(id, token);
  }

  /** A new link; the one mailed before stops working. */
  async resend(member: MemberContext, id: string) {
    if (!this.mail.enabled) throw new BadRequestException('Email is not set up here. Cancel the invite and add them again to get a temporary password.');
    const row = await this.find(member, id);
    await this.assertSeat(member.companyId, id);
    const { token, ...link } = newToken();
    await this.prisma.invitation.update({ where: { id }, data: link });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'invitation', entityId: id, action: 'resend', changes: { name: row.name, email: row.email } });
    await this.send(id, token);
  }

  async cancel(member: MemberContext, id: string) {
    const row = await this.find(member, id);
    await this.prisma.invitation.delete({ where: { id } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'invitation', entityId: id, action: 'cancel', changes: { name: row.name, email: row.email } });
  }

  /** What the link is for, shown before accepting. */
  async view(token: string): Promise<InvitationView> {
    const i = await this.open(token);
    return {
      companyName: i.company.name,
      roleName: i.role.name,
      invitedBy: i.invitedBy.name,
      name: i.name,
      email: i.email,
      hasAccount: !!(await this.prisma.user.count({ where: { email: i.email } })),
    };
  }

  /** Makes them a member and signs them in. */
  async accept(token: string, password: string) {
    const i = await this.open(token);
    const hasAccount = !!(await this.prisma.user.count({ where: { email: i.email } }));
    const existing = hasAccount ? await this.auth.withPassword(i.email, password) : null;
    if (hasAccount && !existing) {
      const message = 'That isn’t the password of your Offsite account';
      throw new BadRequestException({ message, errors: [{ path: 'password', message }] });
    }
    const passwordHash = existing ? '' : await this.auth.hashPassword(parseOrThrow(z.object({ password: newPasswordSchema }), { password }).password);
    const { memberId, userId } = await this.prisma.$transaction(async (tx) => {
      // Two uses at once, or a cancel or resend meanwhile: only one gets to delete it.
      if (!(await tx.invitation.deleteMany({ where: { id: i.id, tokenHash: i.tokenHash } })).count) throw this.gone();
      const user = existing ?? (await tx.user.create({ data: { name: i.name, email: i.email, phone: i.phone, passwordHash } }));
      if ((await tx.companyMember.count({ where: { companyId: i.companyId, status: 'active' } })) >= i.company.seatLimit) {
        throw new BadRequestException(`${i.company.name} has no free seat. Ask ${i.invitedBy.name} to make room, then open this link again.`);
      }
      return { memberId: await this.addMember(tx, i.companyId, user, i, i.phone), userId: user.id };
    });
    await this.audit.log({ companyId: i.companyId, userId, entity: 'member', entityId: memberId, action: 'join', changes: { email: i.email, roleId: i.roleId } });
    return { companyId: i.companyId, session: await this.auth.issueSession(userId) };
  }

  /** Adds someone to the company, or brings them back, with this access. */
  async addMember(tx: Prisma.TransactionClient, companyId: string, user: { id: string; name: string; phone: string | null }, access: Access, phone: string | null) {
    const existing = await tx.companyMember.findUnique({ where: { companyId_userId: { companyId, userId: user.id } } });
    if (existing?.status === 'active') throw new ConflictException(`${user.name} is already a member of this company`);
    const data = { roleId: access.roleId, allProjects: access.allProjects, status: 'active' as const };
    const m = existing ? await tx.companyMember.update({ where: { id: existing.id }, data }) : await tx.companyMember.create({ data: { ...data, companyId, userId: user.id } });
    // Projects deleted since they were invited are left out.
    const projects = await tx.project.findMany({ where: { id: { in: access.projectIds }, companyId, deletedAt: null }, select: { id: true } });
    await this.setProjects(tx, m.id, projects.map((p) => p.id));
    // Staff and worker parties with this mobile number become this person's petty cash.
    await linkPartiesToMember(tx, companyId, m.id, user.phone ?? phone);
    return m.id;
  }

  async setProjects(tx: Prisma.TransactionClient, memberId: string, projectIds: string[]) {
    await tx.projectMember.deleteMany({ where: { memberId, projectId: { notIn: projectIds } } });
    if (projectIds.length) await tx.projectMember.createMany({ data: projectIds.map((projectId) => ({ projectId, memberId })), skipDuplicates: true });
  }

  /** Members and open invitations together may not pass the company's seats. */
  async assertSeat(companyId: string, exceptInvitationId?: string) {
    const { seatLimit } = await this.prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { seatLimit: true } });
    const members = await this.prisma.companyMember.count({ where: { companyId, status: 'active' } });
    const invited = await this.prisma.invitation.count({ where: { companyId, expiresAt: { gte: new Date() }, ...(exceptInvitationId ? { id: { not: exceptInvitationId } } : {}) } });
    if (members + invited < seatLimit) return;
    throw new BadRequestException(
      invited ? `All ${seatLimit} seats are taken, counting pending invites. Remove someone, cancel an invite or raise the seat limit.` : `All ${seatLimit} seats are in use. Remove someone or raise the seat limit.`,
    );
  }

  private async send(id: string, token: string) {
    const i = await this.prisma.invitation.findUniqueOrThrow({ where: { id }, include: { company: true, role: true, invitedBy: true } });
    this.mail.sendAfterCommit({
      to: { name: i.name, address: i.email },
      subject: `Join ${i.company.name} on Offsite`,
      lines: [`${i.invitedBy.name} invited you to join ${i.company.name} on Offsite as ${i.role.name}.`, `The link works once, for ${INVITE_DAYS} days. If you weren’t expecting this, ignore this mail.`],
      // After the #, so the token stays out of server logs.
      action: { url: `${config.webOrigin}/join#${token}`, label: 'Accept the invite' },
    });
  }

  private async find(member: MemberContext, id: string) {
    const row = await this.prisma.invitation.findFirst({ where: { id, companyId: member.companyId }, include: { role: true } });
    if (!row) throw new NotFoundException('This invite was already accepted or cancelled');
    assertWithinOwnAccess(member, row.role);
    return row;
  }

  private async open(token: string) {
    const row = await this.prisma.invitation.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { company: { select: { name: true, seatLimit: true } }, role: { select: { name: true } }, invitedBy: { select: { name: true } } },
    });
    if (!row) throw this.gone();
    if (row.expiresAt < new Date()) throw new BadRequestException({ message: `This invite has expired. Ask ${row.invitedBy.name} to send it again.`, code: 'INVITE_ENDED' });
    return row;
  }

  private gone() {
    return new BadRequestException({ message: 'This invite was already used, cancelled, or replaced by a newer mail.', code: 'INVITE_ENDED' });
  }
}
