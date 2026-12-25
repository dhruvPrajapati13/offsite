import { BadRequestException, ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { createHash, randomBytes } from 'node:crypto';
import type { MeResponse, PermissionMatrix } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { config } from '../config.js';
import { createCompanyWithOwner } from '../companies/company-setup.js';
import { FilesService } from '../files/files.service.js';
import { LoginLimiter } from './login-limiter.service.js';

export interface Session {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
  me: MeResponse & { mustChangePassword: boolean };
}

const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly files: FilesService,
    private readonly limiter: LoginLimiter,
  ) {}

  hashPassword(password: string) {
    return argon2.hash(password);
  }

  async register(input: { name: string; email: string; password: string; companyName: string }) {
    const existing = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (existing) throw new ConflictException('An account with this email already exists. Sign in instead.');
    const passwordHash = await this.hashPassword(input.password);
    const user = await this.prisma.$transaction(async (tx) => {
      const u = await tx.user.create({ data: { name: input.name, email: input.email, passwordHash } });
      await createCompanyWithOwner(tx, { name: input.companyName, ownerUserId: u.id });
      return u;
    });
    return this.issueSession(user.id);
  }

  async login(email: string, password: string) {
    await this.limiter.attempt(email);
    const user = await this.prisma.user.findUnique({ where: { email } });
    // Verify against a dummy hash when the user is missing so timing doesn't reveal which emails exist.
    const ok = user
      ? await argon2.verify(user.passwordHash, password)
      : await argon2.verify(await this.dummyHash(), password).then(() => false);
    if (!user || !ok) throw new UnauthorizedException('Email or password is incorrect');
    await this.limiter.succeeded(email);
    return this.issueSession(user.id);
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
    if (!(await argon2.verify(user.passwordHash, currentPassword))) {
      throw new BadRequestException({ message: 'Current password is incorrect', errors: [{ path: 'currentPassword', message: 'Current password is incorrect' }] });
    }
    if (currentPassword === newPassword) {
      throw new BadRequestException({ message: 'Choose a password different from the current one', errors: [{ path: 'newPassword', message: 'Choose a password different from the current one' }] });
    }
    await this.limiter.succeeded(key);
    const passwordHash = await this.hashPassword(newPassword);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { passwordHash, mustChangePassword: false, sessionVersion: { increment: 1 } } }),
      // Deleted rather than revoked: another device still sending its old one is signed out, not treated as theft.
      this.prisma.refreshToken.deleteMany({ where: { userId } }),
    ]);
    return this.issueSession(userId);
  }

  async me(userId: string): Promise<MeResponse & { mustChangePassword: boolean }> {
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
      companies: user.memberships.map((m) => ({
        id: m.company.id,
        name: m.company.name,
        logoUrl: m.company.logoFileId ? this.files.signedUrl(m.company.logoFileId) : null,
        memberId: m.id,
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

  private async issueSession(userId: string): Promise<Session> {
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
