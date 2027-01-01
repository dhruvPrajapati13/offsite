import { Injectable, Logger } from '@nestjs/common';
import { SUPERVISOR_ROLE, type ProjectSections } from '@offsite/shared';
import { MailService } from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface NotificationInput {
  type: string;
  title: string;
  body?: string | null;
  link?: string | null;
}

type Tx = Pick<PrismaService, 'notification' | 'companyMember' | 'mailQueue'>;

/** Also sent by mail when it is set up: someone is waiting on these. */
const MAILED = new Set(['approval_needed', 'approval_approved', 'approval_rejected']);

/** In-app notifications (the bell), and mail for approvals. Never throws: a failed notification must not fail the user's action. */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  async notify(companyId: string, memberIds: (string | null | undefined)[], n: NotificationInput, tx: Tx = this.prisma) {
    const ids = [...new Set(memberIds.filter(Boolean))] as string[];
    if (!ids.length) return;
    try {
      await tx.notification.createMany({
        data: ids.map((memberId) => ({ companyId, memberId, type: n.type, title: n.title, body: n.body ?? null, link: n.link ?? null })),
      });
      if (this.mail.enabled && MAILED.has(n.type)) {
        const people = await tx.companyMember.findMany({ where: { id: { in: ids }, status: 'active' }, select: { user: { select: { name: true, email: true } } } });
        await this.mail.queue(people.map((p) => ({ name: p.user.name, address: p.user.email })), { subject: n.title, body: n.body, link: n.link }, tx);
      }
    } catch (err) {
      this.logger.warn(`Notification failed: ${(err as Error).message}`);
    }
  }

  /** Active members holding a role. */
  async membersWithRole(companyId: string, roleId: string, tx: Tx = this.prisma) {
    const rows = await tx.companyMember.findMany({ where: { companyId, roleId, status: 'active' }, select: { id: true } });
    return rows.map((r) => r.id);
  }

  /** Active admins of the company. */
  async admins(companyId: string, tx: Tx = this.prisma) {
    const rows = await tx.companyMember.findMany({ where: { companyId, status: 'active', role: { isAdmin: true } }, select: { id: true } });
    return rows.map((r) => r.id);
  }

  /** Active members, other than Admins, who may approve in company Finance and open the project. */
  async financeApprovers(companyId: string, projectId: string | null, tx: Tx = this.prisma) {
    const rows = await tx.companyMember.findMany({
      where: {
        companyId,
        status: 'active',
        role: { isAdmin: false, permissions: { path: ['companyFinance'], array_contains: ['approve'] } },
        ...(projectId ? { OR: [{ allProjects: true }, { projectMembers: { some: { projectId } } }] } : {}),
      },
      select: { id: true, role: { select: { key: true } }, projectSections: true },
    });
    return rows.filter((r) => r.role.key !== SUPERVISOR_ROLE ||
      (projectId && ((r.projectSections as ProjectSections)[projectId]?.includes('transaction') ?? true))
    ).map((r) => r.id);
  }
}
