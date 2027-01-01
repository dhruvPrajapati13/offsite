import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import type { ActionKey, ModuleKey, PermissionMatrix, ProjectSections } from '@offsite/shared';

export interface AuthUser {
  id: string;
  email: string;
}

/** The signed-in user's membership in the company named by the route's :companyId. */
export interface MemberContext {
  id: string;
  companyId: string;
  userId: string;
  roleId: string;
  isAdmin: boolean;
  allProjects: boolean;
  permissions: PermissionMatrix;
  /** Finance is limited to transactions on assigned projects, without office or bank balances. */
  projectFinanceOnly?: boolean;
  projectSections?: ProjectSections;
  visibleProjectIds?: string[];
}

export interface AppRequest extends Request {
  user?: AuthUser;
  member?: MemberContext;
}

export const IS_PUBLIC = 'offsite:isPublic';
/** Route needs no access token. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const ALLOW_TEMPORARY_PASSWORD = 'offsite:allowTemporaryPassword';
/** Route works while the user still has the temporary password an Admin gave them. */
export const AllowTemporaryPassword = () => SetMetadata(ALLOW_TEMPORARY_PASSWORD, true);

export const PERMISSION = 'offsite:permission';
export const RequireAdmin = () => SetMetadata(PERMISSION, 'admin');
export type RequiredPermission = 'admin' | {
  module: ModuleKey;
  action: ActionKey;
};
/** Route needs this permission in the company from the route's :companyId. */
export const RequirePermission = (module: ModuleKey, action: ActionKey) =>
  SetMetadata(PERMISSION, { module, action } satisfies RequiredPermission);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  const req = ctx.switchToHttp().getRequest<AppRequest>();
  return req.user!;
});

export const CurrentMember = createParamDecorator((_: unknown, ctx: ExecutionContext): MemberContext => {
  const req = ctx.switchToHttp().getRequest<AppRequest>();
  return req.member!;
});

/** Prisma filter limiting projects to those the member may see. */
export function projectAccessWhere(member: MemberContext) {
  const scope = member.isAdmin || member.allProjects ? {} : { members: { some: { memberId: member.id } } };
  return member.visibleProjectIds ? { ...scope, AND: [{ id: { in: member.visibleProjectIds } }] } : scope;
}

/** Same check as @RequirePermission, for handlers whose rule depends on the data. */
export function hasPermission(member: MemberContext, module: ModuleKey, action: ActionKey) {
  return member.isAdmin || !!member.permissions[module]?.includes(action);
}
