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
import { can, SUPERVISOR_ROLE, type ProjectSection, type ProjectSections, type PermissionMatrix } from '@offsite/shared';
import { sectionMember } from './project-access.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { config } from '../config.js';
import { ALLOW_TEMPORARY_PASSWORD, IS_PUBLIC, PERMISSION, type AppRequest, type RequiredPermission } from './request-context.js';

// Match the registered Nest route template, never a user-supplied URL fragment.
const projectRoutes: Record<string, ProjectSection> = {
  dashboard: 'dashboard', drawings: 'design', boqs: 'boq', budget: 'boq', parties: 'party',
  transactions: 'transaction', 'payment-requests': 'transaction', proformas: 'transaction',
  tasks: 'task', todos: 'todo', workers: 'attendance', attendance: 'attendance',
  materials: 'material', 'material-entries': 'material', 'material-requests': 'material', 'material-bills': 'material',
  'purchase-orders': 'purchase-orders', 'work-orders': 'subcontracts', folders: 'files', files: 'files',
  members: 'settings', status: 'settings',
};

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
      const overrides = membership.role.isAdmin ? {} : membership.projectSections as ProjectSections;
      req.member = {
        id: membership.id,
        companyId,
        userId: membership.userId,
        roleId: membership.roleId,
        isAdmin: membership.role.isAdmin,
        allProjects: membership.allProjects,
        permissions: (membership.role.permissions ?? {}) as PermissionMatrix,
        projectSections: overrides,
        projectFinanceOnly: !membership.role.isAdmin && membership.role.key === SUPERVISOR_ROLE,
      };
      const m = req.member;
      const path: string = req.route.path;
      const projectId = req.params.projectId;
      if (typeof projectId === 'string') {
        const resource = path.split(':projectId')[1]?.split('/')[1] ?? '';
        const section = !resource && req.method !== 'GET' ? 'settings' : projectRoutes[resource];
        req.member = sectionMember(m, projectId, section);
      } else if (!m.isAdmin && !can(m.permissions, 'project', 'view') && Object.keys(overrides).length &&
        req.method === 'GET' && /\/projects(?:\/(?:summary|export))?$/.test(path)) {
        // A person without general project access can list only the projects explicitly granted.
        m.visibleProjectIds = Object.keys(overrides);
        m.permissions = { ...m.permissions, project: ['view'] };
      }
      if (Object.keys(overrides).length && path.endsWith('/equipment') && typeof req.query.projectId === 'string') {
        req.member = sectionMember(m, req.query.projectId, 'equipment');
      } else if (Object.keys(overrides).length && path.endsWith('/equipment/:id') && req.method === 'GET' &&
        typeof req.params.id === 'string' && UUID_RE.test(req.params.id)) {
        // Machine detail is addressed by equipment id alone, so resolve the actual project.
        const row = await this.prisma.equipment.findFirst({ where: { companyId, id: req.params.id }, select: { projectId: true } });
        if (row?.projectId) req.member = sectionMember(m, row.projectId, 'equipment');
      }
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
