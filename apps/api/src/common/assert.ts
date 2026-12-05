import { ForbiddenException } from '@nestjs/common';
import type { ActionKey, ModuleKey } from '@offsite/shared';
import { hasPermission, type MemberContext } from './request-context.js';

export function assertPermission(member: MemberContext, module: ModuleKey, action: ActionKey) {
  if (!hasPermission(member, module, action)) throw new ForbiddenException("Your role doesn't allow this action");
}

/** Prisma Decimal (or null) to number. */
export const num = (d: { toString(): string } | null | undefined) => (d === null || d === undefined ? null : Number(d));
export const isoDate = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
