import { NotFoundException } from '@nestjs/common';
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
