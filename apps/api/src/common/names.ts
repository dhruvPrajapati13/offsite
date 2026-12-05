import type { PrismaService } from '../prisma/prisma.service.js';

/** Map of user id -> name for showing who did something. */
export async function userNames(prisma: PrismaService, ids: (string | null | undefined)[]) {
  const unique = [...new Set(ids.filter(Boolean))] as string[];
  if (!unique.length) return new Map<string, string>();
  const users = await prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
  return new Map(users.map((u) => [u.id, u.name]));
}

/** Map of company member id -> name. */
export async function memberNames(prisma: PrismaService, ids: (string | null | undefined)[]) {
  const unique = [...new Set(ids.filter(Boolean))] as string[];
  if (!unique.length) return new Map<string, string>();
  const rows = await prisma.companyMember.findMany({ where: { id: { in: unique } }, select: { id: true, user: { select: { name: true } } } });
  return new Map(rows.map((m) => [m.id, m.user.name]));
}
