import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);
  constructor(private readonly prisma: PrismaService) {}

  /** Records a change. Never throws: a failed audit write must not fail the user's action. */
  async log(params: {
    companyId: string;
    userId?: string | null;
    entity: string;
    entityId?: string | null;
    action: string;
    changes?: unknown;
  }) {
    try {
      await this.prisma.auditLog.create({
        data: {
          companyId: params.companyId,
          userId: params.userId ?? null,
          entity: params.entity,
          entityId: params.entityId ?? null,
          action: params.action,
          changes: params.changes === undefined ? undefined : JSON.parse(JSON.stringify(params.changes)),
        },
      });
    } catch (err) {
      this.logger.warn(`Audit write failed: ${(err as Error).message}`);
    }
  }
}
