import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { projectPermissions, type ProjectSection } from '@offsite/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { projectAccessWhere, type MemberContext } from './request-context.js';

/** Loads a project the member may see, or throws 404 (also for other companies' projects). */
export async function getAccessibleProject(prisma: PrismaService, member: MemberContext, projectId: string) {
  const project = await prisma.project.findFirst({
    where: { id: projectId, companyId: member.companyId, deletedAt: null, ...projectAccessWhere(member) },
  });
  if (!project) throw new NotFoundException('Project not found');
  return project;
}

/** Apply an admin's explicit exception within one project. The normal assignment check still applies. */
export function sectionMember(member: MemberContext, projectId: string, section?: ProjectSection): MemberContext {
  const sections = member.projectSections?.[projectId.toLowerCase()];
  if (member.isAdmin || !sections) return member;
  if (section && !sections.includes(section)) throw new ForbiddenException('This project section is unavailable');
  return { ...member, permissions: projectPermissions(member.permissions, sections) };
}

export function excludedProjects(member: MemberContext, section: ProjectSection) {
  return Object.entries(member.projectSections ?? {}).filter(([, tabs]) => !tabs.includes(section)).map(([id]) => id);
}

/** Finance queries must check both the assignment and the Transactions tab. */
export function financeProjectWhere(member: MemberContext) {
  return {
    companyId: member.companyId, deletedAt: null, ...projectAccessWhere(member),
    ...(member.projectFinanceOnly ? { id: { notIn: excludedProjects(member, 'transaction') } } : {}),
  };
}

/** Restrict otherwise company-wide queries, including aggregates and exports. */
export function financeRestriction(member: MemberContext) {
  return member.projectFinanceOnly ? { project: financeProjectWhere(member) } : {};
}

/** Project and office entries available through the Finance section. */
export function financeEntries(member: MemberContext) {
  const project = financeProjectWhere(member);
  return member.projectFinanceOnly ? { project } : { OR: [{ projectId: null }, { project }] };
}
