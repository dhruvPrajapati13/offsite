import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomBytes, randomInt } from 'node:crypto';
import type { InvitationView, PendingInvitation } from '@offsite/shared';
import { AuthService, hashToken, INVITE_DAYS } from '../auth/auth.service.js';
import { AuditService } from '../common/audit.service.js';
import type { MemberContext } from '../common/request-context.js';
import { assertWithinOwnAccess } from '../common/role-access.js';
import { linkPartiesToMember } from '../common/staff-link.js';
import { config } from '../config.js';
import type { Prisma, User } from '../generated/prisma/client.js';
import { MailService } from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const DETAILS = { company: { select: { name: true, seatLimit: true } }, role: { select: { name: true } }, invitedBy: { select: { name: true } } } as const;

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

export function temporaryPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < 10; i++) out += chars[randomInt(chars.length)];
  return out;
}

/**
 * Invitations by mail. The mail has the person's sign-in email and a temporary password, and they become a member when
 * they first sign in with it, from the link or the sign-in page. Someone who already has an account is mailed no
 * password: they join with the link and their own, so an account someone else made with their address isn't enough.
 */
@Injectable()
export class InvitationsService {
  private readonly logger = new Logger(InvitationsService.name);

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
    const { password, passwordHash } = await this.newPassword(email);
    const { id } = await this.prisma.invitation.create({ data: { companyId, name, email, phone, roleId, allProjects, projectIds, invitedById: userId, passwordHash, ...link } });
    await this.audit.log({ companyId, userId, entity: 'invitation', entityId: id, action: 'invite', changes: { name, email, roleId } });
    await this.send(id, token, password);
  }

  /** A new link and password; the ones mailed before stop working. */
  async resend(member: MemberContext, id: string) {
    if (!this.mail.enabled) throw new BadRequestException('Email is not set up here. Cancel the invite and add them again to get a temporary password.');
    const row = await this.find(member, id);
    await this.assertSeat(member.companyId, id);
    const { token, ...link } = newToken();
    const { password, passwordHash } = await this.newPassword(row.email);
    await this.prisma.invitation.update({ where: { id }, data: { ...link, passwordHash } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'invitation', entityId: id, action: 'resend', changes: { name: row.name, email: row.email } });
    await this.send(id, token, password);
  }

  async cancel(member: MemberContext, id: string) {
    const row = await this.find(member, id);
    await this.prisma.invitation.delete({ where: { id } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'invitation', entityId: id, action: 'cancel', changes: { name: row.name, email: row.email } });
  }

  /** What the link is for, shown before accepting. */
  async view(token: string): Promise<InvitationView> {
    const i = await this.open(token);
    const account = await this.prisma.user.findUnique({ where: { email: i.email }, select: { passwordHash: true } });
    if (!account && !i.passwordHash) throw this.noPassword(i.invitedBy.name);
    return {
      companyName: i.company.name,
      roleName: i.role.name,
      invitedBy: i.invitedBy.name,
      name: i.name,
      email: i.email,
      hasAccount: !!account,
      needsPassword: !!account && !account.passwordHash,
    };
  }

  /** Makes them a member and signs them in. */
  async accept(token: string, password: string) {
    const i = await this.open(token);
    const hasAccount = !!(await this.prisma.user.count({ where: { email: i.email } }));
    if (!hasAccount && !i.passwordHash) throw this.noPassword(i.invitedBy.name);
    const who = await this.auth.identify(i.email, password);
    if (!who?.user && who?.invitationId !== i.id) {
      const message = hasAccount ? 'That isn’t the password of your Offsite account' : 'That isn’t the password from the latest invite mail';
      throw new BadRequestException({ message, errors: [{ path: 'password', message }] });
    }
    return { companyId: i.companyId, session: await this.finish(i, who.user) };
  }

  /** For someone who signed in with the password mailed with this invitation. */
  async join(id: string) {
    const row = await this.prisma.invitation.findUnique({ where: { id }, include: DETAILS });
    return this.finish(this.assertOpen(row));
  }

  private async finish(i: Prisma.InvitationGetPayload<{ include: typeof DETAILS }>, existing?: User) {
    const { memberId, userId } = await this.prisma.$transaction(async (tx) => {
      // Two uses at once, or a cancel or resend meanwhile: only one gets to delete it.
      if (!(await tx.invitation.deleteMany({ where: { id: i.id, tokenHash: i.tokenHash } })).count) throw this.gone();
      const user = existing ?? (await tx.user.create({ data: { name: i.name, email: i.email, phone: i.phone, passwordHash: i.passwordHash, mustChangePassword: true } }));
      if ((await tx.companyMember.count({ where: { companyId: i.companyId, status: 'active' } })) >= i.company.seatLimit) {
        throw new BadRequestException(`${i.company.name} has no free seat. Ask ${i.invitedBy.name} to make room, then try again.`);
      }
      return { memberId: await this.addMember(tx, i.companyId, user, i, i.phone), userId: user.id };
    });
    await this.audit.log({ companyId: i.companyId, userId, entity: 'member', entityId: memberId, action: 'join', changes: { email: i.email, roleId: i.roleId } });
    return this.auth.issueSession(userId);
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

  /** A password for the mail, unless the address already has an account: its password is never changed or mailed. */
  private async newPassword(email: string) {
    if (await this.prisma.user.count({ where: { email } })) return { password: null, passwordHash: null };
    const password = temporaryPassword();
    return { password, passwordHash: await this.auth.hashPassword(password) };
  }

  private async send(id: string, token: string, password: string | null) {
    const i = await this.prisma.invitation.findUniqueOrThrow({ where: { id }, include: { company: true, role: true, invitedBy: true } });
    // Wait before committing the new credentials. If delivery fails, a resend keeps the previous link and password.
    await this.mail.sendNow({
      to: { name: i.name, address: i.email },
      subject: `Join ${i.company.name} on Offsite`,
      lines: [
        `${i.invitedBy.name} added you to ${i.company.name} on Offsite as ${i.role.name}.`,
        password ? 'Sign in with these details. You’ll choose your own password next.' : `You already have an Offsite account. Join with your own password for ${i.email}.`,
        `This works for ${INVITE_DAYS} days. If you weren’t expecting it, ignore this mail.`,
      ],
      ...(password ? { details: [{ label: 'Login ID', value: i.email }, { label: 'Password', value: password }] } : {}),
      // After the #, so the token stays out of server logs.
      action: { url: `${config.webOrigin}/join#${token}`, label: password ? 'Sign in to Offsite' : `Join ${i.company.name}` },
    });
    this.logger.log(`Mail transport accepted invitation ${id}`);
  }

  private async find(member: MemberContext, id: string) {
    const row = await this.prisma.invitation.findFirst({ where: { id, companyId: member.companyId }, include: { role: true } });
    if (!row) throw new NotFoundException('This invite was already accepted or cancelled');
    assertWithinOwnAccess(member, row.role);
    return row;
  }

  private async open(token: string) {
    return this.assertOpen(await this.prisma.invitation.findUnique({ where: { tokenHash: hashToken(token) }, include: DETAILS }));
  }

  private assertOpen<T extends { expiresAt: Date; invitedBy: { name: string } }>(row: T | null) {
    if (!row) throw this.gone();
    if (row.expiresAt < new Date()) throw new BadRequestException({ message: `This invite has expired. Ask ${row.invitedBy.name} to send it again.`, code: 'INVITE_ENDED' });
    return row;
  }

  /** Mailed to someone who had an account then, or before invitations came with a password. */
  private noPassword(invitedBy: string) {
    return new BadRequestException({ message: `This invite has no password. Ask ${invitedBy} to send it again.`, code: 'INVITE_ENDED' });
  }

  private gone() {
    return new BadRequestException({ message: 'This invite was already used, cancelled, or replaced by a newer mail.', code: 'INVITE_ENDED' });
  }
}
