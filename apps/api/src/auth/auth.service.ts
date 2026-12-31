import { BadRequestException, ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { MeResponse, PermissionMatrix, ProjectSections, SignupPending } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { config } from '../config.js';
import { createCompanyWithOwner } from '../companies/company-setup.js';
import { FilesService } from '../files/files.service.js';
import { MailService } from '../mail/mail.service.js';
import { LoginLimiter } from './login-limiter.service.js';

export interface Session {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
  me: MeResponse & { mustChangePassword: boolean; hasPassword: boolean };
}

const RESET_HOURS = 2;
export const INVITE_DAYS = 7;
const CODE_MINUTES = 15;
/** How long an unfinished sign-up can still ask for a new code. */
const SIGNUP_HOURS = 24;

export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');
/** Six digits are quick to guess from a plain hash, so this one needs the server's key too. */
const hashCode = (signupId: string, code: string) => createHmac('sha256', config.jwtAccessSecret).update(`${signupId}:${code}`).digest('hex');
const newCode = () => String(randomInt(1_000_000)).padStart(6, '0');

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly files: FilesService,
    private readonly limiter: LoginLimiter,
    private readonly mail: MailService,
  ) {}

  hashPassword(password: string) {
    return argon2.hash(password);
  }

  /** Mails a code to prove the address is theirs. Without mail the account is made at once. */
  async register(input: { name: string; email: string; password: string; companyName: string }): Promise<Session | SignupPending> {
    await this.assertNoAccount(input.email);
    const { password, ...rest } = input;
    if (!this.mail.enabled) return this.createOwner({ ...rest, passwordHash: await this.hashPassword(password) });
    await this.limiter.attempt(`signup:${input.email}`, 'codes asked for');
    await this.prisma.pendingSignup.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - SIGNUP_HOURS * 3_600_000) } } });
    // Its code only works with this id, so nobody else's sign-up for the same address can be finished with it.
    const { id, email } = await this.prisma.pendingSignup.create({
      data: { ...rest, passwordHash: await this.hashPassword(password), codeHash: '', expiresAt: new Date() },
    });
    await this.sendCode(id, input);
    return { verification: { id, email } };
  }

  async resendCode(id: string) {
    const row = await this.pendingSignup(id);
    await this.limiter.attempt(`signup:${row.email}`, 'codes asked for');
    await this.sendCode(id, row);
  }

  /** The right code makes the account and its company, and signs in. */
  async verifySignup(id: string, code: string) {
    const row = await this.pendingSignup(id);
    const key = `code:${row.email}`;
    const refuse = (message: string) => new BadRequestException({ message, errors: [{ path: 'code', message }] });
    await this.limiter.attempt(key, 'wrong codes');
    if (row.expiresAt < new Date()) throw refuse('This code has expired. Ask for a new one.');
    const expected = Buffer.from(row.codeHash);
    const given = Buffer.from(hashCode(id, code));
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw refuse('That code isn’t right. Check the latest mail.');
    await this.assertNoAccount(row.email);
    const session = await this.createOwner(row);
    await this.limiter.succeeded(key);
    await this.limiter.succeeded(`signup:${row.email}`);
    return session;
  }

  private async sendCode(id: string, to: { name: string; email: string }) {
    const code = newCode();
    await this.prisma.pendingSignup.update({ where: { id }, data: { codeHash: hashCode(id, code), expiresAt: new Date(Date.now() + CODE_MINUTES * 60_000) } });
    await this.mail.sendNow({
      to: { name: to.name, address: to.email },
      subject: 'Your Offsite sign-up code',
      lines: [`Enter this code to create your workspace. It works for ${CODE_MINUTES} minutes.`, 'If you didn’t sign up, ignore this mail: nothing is created without the code.'],
      code,
    });
  }

  private async pendingSignup(id: string) {
    const row = await this.prisma.pendingSignup.findUnique({ where: { id } });
    if (!row || row.createdAt < new Date(Date.now() - SIGNUP_HOURS * 3_600_000)) {
      throw new BadRequestException({ message: 'This sign-up has ended. Fill in the form again.', code: 'SIGNUP_ENDED' });
    }
    return row;
  }

  private async assertNoAccount(email: string) {
    if (await this.prisma.user.findUnique({ where: { email }, select: { id: true } })) {
      throw new ConflictException('An account with this email already exists. Sign in instead.');
    }
  }

  async createOwner(input: { name: string; email: string; companyName: string; passwordHash: string | null; googleSub?: string }) {
    const user = await this.prisma.$transaction(async (tx) => {
      const u = await tx.user.create({ data: { name: input.name, email: input.email, passwordHash: input.passwordHash, googleSub: input.googleSub } });
      await createCompanyWithOwner(tx, { name: input.companyName, ownerUserId: u.id });
      await tx.pendingSignup.deleteMany({ where: { email: input.email } });
      return u;
    });
    return this.issueSession(user.id);
  }

  /**
   * Whose email and password these are: an account, or, when the address has none, an invitation mailed with that
   * password (which may have expired). Null when neither. Guesses are limited per email.
   */
  async identify(email: string, password: string) {
    await this.limiter.attempt(email);
    const user = await this.prisma.user.findUnique({ where: { email } });
    const invitations = user ? [] : await this.prisma.invitation.findMany({ where: { email, passwordHash: { not: null } }, select: { id: true, passwordHash: true } });
    // Verify against a dummy hash when there is nothing to check, so timing doesn't reveal which emails exist.
    if (!user?.passwordHash && !invitations.length) {
      await argon2.verify(await this.dummyHash(), password);
      return null;
    }
    if (user) {
      if (!(await argon2.verify(user.passwordHash!, password))) return null;
      await this.limiter.succeeded(email);
      return { user };
    }
    for (const { id, passwordHash } of invitations) {
      if (!(await argon2.verify(passwordHash!, password))) continue;
      await this.limiter.succeeded(email);
      return { invitationId: id };
    }
    return null;
  }

  /** The account with this email and password, or null. */
  async withPassword(email: string, password: string) {
    return (await this.identify(email, password))?.user ?? null;
  }

  private dummy?: string;
  private async dummyHash() {
    this.dummy ??= await argon2.hash('not-a-real-password');
    return this.dummy;
  }

  /** Exchanges a refresh token for a new access + refresh token (rotation). */
  async refresh(refreshToken: string | undefined) {
    if (!refreshToken) throw new UnauthorizedException('Sign in to continue');
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(refreshToken) } });
    if (!row || row.revokedAt || row.expiresAt < new Date()) {
      if (row && row.revokedAt) {
        // A revoked token being reused suggests theft: end every session for this user.
        await this.prisma.refreshToken.updateMany({
          where: { userId: row.userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      throw new UnauthorizedException('Your session has expired');
    }
    await this.prisma.refreshToken.update({ where: { id: row.id }, data: { revokedAt: new Date() } });
    return this.issueSession(row.userId);
  }

  async logout(refreshToken: string | undefined) {
    if (!refreshToken) return;
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash: hashToken(refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** Sets a new password, ends every other session and returns a new one for this device. */
  async changePassword(userId: string, currentPassword: string, newPassword: string) {
    const key = `change:${userId}`;
    await this.limiter.attempt(key);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.passwordHash) throw new BadRequestException('You sign in with Google and have no password yet. Use “Forgot password?” to add one.');
    if (!(await argon2.verify(user.passwordHash, currentPassword))) {
      throw new BadRequestException({ message: 'Current password is incorrect', errors: [{ path: 'currentPassword', message: 'Current password is incorrect' }] });
    }
    if (currentPassword === newPassword) {
      throw new BadRequestException({ message: 'Choose a password different from the current one', errors: [{ path: 'newPassword', message: 'Choose a password different from the current one' }] });
    }
    await this.limiter.succeeded(key);
    const passwordHash = await this.hashPassword(newPassword);
    await this.prisma.$transaction((tx) => this.setPassword(tx, userId, passwordHash, false));
    return this.issueSession(userId);
  }

  async me(userId: string): Promise<Session['me']> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: {
        memberships: {
          where: { status: 'active' },
          include: { company: true, role: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    return {
      user: { id: user.id, name: user.name, email: user.email },
      mustChangePassword: user.mustChangePassword,
      hasPassword: !!user.passwordHash,
      companies: user.memberships.map((m) => ({
        id: m.company.id,
        name: m.company.name,
        logoUrl: m.company.logoFileId ? this.files.signedUrl(m.company.logoFileId) : null,
        memberId: m.id,
        projectSections: m.role.isAdmin ? {} : m.projectSections as ProjectSections,
        allProjects: m.allProjects || m.role.isAdmin,
        role: {
          id: m.role.id,
          key: m.role.key,
          name: m.role.name,
          isAdmin: m.role.isAdmin,
          permissions: m.role.permissions as PermissionMatrix,
        },
      })),
    };
  }

  /**
   * A link that sets a password, once. Only its hash is kept, and the token is after the # so it stays out of
   * server logs. An earlier link stops working.
   */
  async passwordLink(userId: string, hours: number) {
    const token = randomBytes(32).toString('base64url');
    await this.prisma.passwordReset.deleteMany({ where: { OR: [{ userId }, { expiresAt: { lt: new Date() } }] } });
    await this.prisma.passwordReset.create({ data: { userId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + hours * 3_600_000) } });
    return `${config.webOrigin}/reset-password#${token}`;
  }

  /** Mails a reset link if the account exists. Says the same either way, so it can't be used to find accounts. */
  async forgotPassword(email: string) {
    if (!this.mail.enabled) throw new BadRequestException('Email is not set up here. Ask an Admin of your company for a new password.');
    await this.limiter.attempt(`reset:${email}`, 'reset requests');
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) return;
    this.mail.sendAfterCommit({
      to: { name: user.name, address: user.email },
      subject: 'Reset your Offsite password',
      lines: [`Use this link to choose a new password. It works once, for ${RESET_HOURS} hours.`, 'If you didn’t ask for this, ignore this mail: your password stays the same.'],
      action: { url: await this.passwordLink(user.id, RESET_HOURS), label: 'Choose a new password' },
    });
  }

  /** Sets a password from a mailed link, ends every other session and signs this device in. */
  async resetPassword(token: string, newPassword: string) {
    const expired = () => new BadRequestException({ message: 'This link has expired or was already used. Ask for a new one.', code: 'LINK_EXPIRED' });
    const row = await this.prisma.passwordReset.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: { select: { email: true } } } });
    if (!row || row.expiresAt < new Date()) throw expired();
    const passwordHash = await this.hashPassword(newPassword);
    await this.prisma.$transaction(async (tx) => {
      // Two uses at once: only one gets to delete it.
      if (!(await tx.passwordReset.deleteMany({ where: { id: row.id } })).count) throw expired();
      await this.setPassword(tx, row.userId, passwordHash, false);
    });
    await this.limiter.succeeded(row.user.email);
    return this.issueSession(row.userId);
  }

  /** Changes the password and signs the person out everywhere. */
  async setPassword(tx: Prisma.TransactionClient | PrismaService, userId: string, passwordHash: string, temporary: boolean) {
    await tx.user.update({ where: { id: userId }, data: { passwordHash, mustChangePassword: temporary, sessionVersion: { increment: 1 } } });
    // Deleted rather than revoked: another device still sending its old one is signed out, not treated as theft.
    await tx.refreshToken.deleteMany({ where: { userId } });
    await tx.passwordReset.deleteMany({ where: { userId } });
  }

  async issueSession(userId: string): Promise<Session> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const accessToken = await this.jwt.signAsync(
      { sub: user.id, email: user.email, sv: user.sessionVersion },
      { secret: config.jwtAccessSecret, expiresIn: config.jwtAccessTtl as never },
    );
    const refreshToken = randomBytes(48).toString('base64url');
    const expiresAt = new Date(Date.now() + config.refreshTtlDays * 86_400_000);
    await this.prisma.refreshToken.create({
      data: { userId: user.id, tokenHash: hashToken(refreshToken), expiresAt },
    });
    return { accessToken, refreshToken, refreshExpiresAt: expiresAt, me: await this.me(user.id) };
  }
}
