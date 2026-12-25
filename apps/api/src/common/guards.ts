import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { can, type PermissionMatrix } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { config } from '../config.js';
import { ALLOW_TEMPORARY_PASSWORD, IS_PUBLIC, PERMISSION, type AppRequest, type RequiredPermission } from './request-context.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Global guard, in order:
 * 1. verifies the Bearer access token (unless the route is @Public), and that the password hasn't changed since it was
 *    issued. With a temporary password only @AllowTemporaryPassword routes work,
 * 2. when the route has :companyId, loads the user's active membership in that company
 *    (404 when there is none, so other companies' ids are not revealed),
 * 3. checks @RequireAdmin or @RequirePermission against the member's role.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== 'http') return true;
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) throw new UnauthorizedException('Sign in to continue');
    let sessionVersion: number;
    try {
      const payload = await this.jwt.verifyAsync<{ sub: string; email: string; sv?: number }>(token, {
        secret: config.jwtAccessSecret,
      });
      req.user = { id: payload.sub, email: payload.email };
      sessionVersion = payload.sv ?? 0;
    } catch {
      throw new UnauthorizedException('Your session has expired');
    }

    const user = await this.prisma.user.findUnique({ where: { id: req.user.id }, select: { sessionVersion: true, mustChangePassword: true } });
    if (!user || user.sessionVersion !== sessionVersion) throw new UnauthorizedException('Your session has expired');
    if (user.mustChangePassword && !this.reflector.getAllAndOverride<boolean>(ALLOW_TEMPORARY_PASSWORD, targets)) {
      throw new ForbiddenException('Set your own password to continue');
    }

    const companyId = req.params?.companyId;
    if (typeof companyId === 'string') {
      if (!UUID_RE.test(companyId)) throw new NotFoundException('Company not found');
      const membership = await this.prisma.companyMember.findFirst({
        where: { companyId, userId: req.user.id, status: 'active' },
        include: { role: true },
      });
      if (!membership) throw new NotFoundException('Company not found');
      req.member = {
        id: membership.id,
        companyId,
        userId: membership.userId,
        roleId: membership.roleId,
        isAdmin: membership.role.isAdmin,
        allProjects: membership.allProjects,
        permissions: (membership.role.permissions ?? {}) as PermissionMatrix,
      };
    }

    const required = this.reflector.getAllAndOverride<RequiredPermission | undefined>(PERMISSION, targets);
    if (required) {
      const m = req.member;
      if (!m) throw new ForbiddenException('No company selected');
      if (!m.isAdmin && (required === 'admin' || !can(m.permissions, required.module, required.action))) {
        throw new ForbiddenException("Your role doesn't allow this action");
      }
    }
    return true;
  }
}
