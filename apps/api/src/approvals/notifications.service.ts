import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

export interface NotificationInput {
  type: string;
  title: string;
  body?: string | null;
  link?: string | null;
}

type Tx = Pick<PrismaService, 'notification' | 'companyMember'>;

/** In-app notifications (the bell). Never throws: a failed notification must not fail the user's action. */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  constructor(private readonly prisma: PrismaService) {}

  async notify(companyId: string, memberIds: (string | null | undefined)[], n: NotificationInput, tx: Tx = this.prisma) {
    const ids = [...new Set(memberIds.filter(Boolean))] as string[];
    if (!ids.length) return;
    try {
      await tx.notification.createMany({
        data: ids.map((memberId) => ({ companyId, memberId, type: n.type, title: n.title, body: n.body ?? null, link: n.link ?? null })),
      });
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
}
