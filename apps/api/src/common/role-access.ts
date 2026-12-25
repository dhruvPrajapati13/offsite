import { ForbiddenException } from '@nestjs/common';
import type { ActionKey, ModuleKey, PermissionMatrix } from '@offsite/shared';
import { hasPermission, type MemberContext } from './request-context.js';

/** True when the permissions include something the member doesn't have. */
export function exceeds(member: MemberContext, permissions: unknown) {
  if (member.isAdmin) return false;
  return Object.entries((permissions ?? {}) as PermissionMatrix).some(([module, actions]) =>
    (actions ?? []).some((a) => !hasPermission(member, module as ModuleKey, a as ActionKey)),
  );
}

/** Someone who isn't an Admin can only hand out, or manage people and roles with, access they have themselves. */
export function assertWithinOwnAccess(member: MemberContext, role: { isAdmin?: boolean; permissions: unknown }) {
  if (member.isAdmin) return;
  if (role.isAdmin) throw new ForbiddenException('Only an Admin can do this for the Admin role');
  if (exceeds(member, role.permissions)) throw new ForbiddenException('This role can do more than yours, so only an Admin can do this');
}
