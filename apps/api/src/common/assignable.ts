import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { MemberContext } from './request-context.js';

/** A task can only be assigned to an active member who can see the project. */
export async function assertAssignable(prisma: PrismaService, member: MemberContext, projectId: string, assigneeId: string | null) {
  if (!assigneeId) return;
  const m = await prisma.companyMember.findFirst({
    where: { id: assigneeId, companyId: member.companyId, status: 'active' },
    include: { role: { select: { isAdmin: true } }, projectMembers: { where: { projectId }, select: { id: true } } },
  });
  if (!m || (!m.role.isAdmin && !m.allProjects && !m.projectMembers.length)) {
    throw new BadRequestException({
      message: 'Pick someone on this project',
      errors: [{ path: 'assigneeId', message: 'Pick someone on this project' }],
    });
  }
}
