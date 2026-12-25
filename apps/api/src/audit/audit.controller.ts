import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import type { AuditEntry } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { userNames } from '../common/names.js';
import { nextCursor, page, pageQuery } from '../common/paging.js';
import { CurrentMember, RequireAdmin, type MemberContext } from '../common/request-context.js';
import type { Prisma } from '../generated/prisma/client.js';
import { auditFields, auditTitle, referenceNames } from './audit-view.js';

const listQuery = pageQuery.extend({
  entity: z.string().max(50).optional(),
  userId: z.uuid().optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});

/** Who changed what in the company. Admins only: it covers every project, money and pay. */
@Controller('companies/:companyId/audit')
@RequireAdmin()
export class AuditController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@CurrentMember() member: MemberContext, @Query({ schema: listQuery }) q: z.output<typeof listQuery>, @Res({ passthrough: true }) res: Response) {
    // Dates are days in India: the log's times are UTC.
    const at = (day: string, end: boolean) => new Date(`${day}T${end ? '23:59:59.999' : '00:00:00.000'}+05:30`);
    const rows = await this.prisma.auditLog.findMany({
      where: {
        companyId: member.companyId,
        ...(q.entity ? { entity: q.entity } : {}),
        ...(q.userId ? { userId: q.userId } : {}),
        ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: at(q.from, false) } : {}), ...(q.to ? { lte: at(q.to, true) } : {}) } } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...page(q),
    });
    return this.view(nextCursor(res, rows, q));
  }

  /** What there is to filter by. */
  @Get('entities')
  async entities(@CurrentMember() member: MemberContext) {
    const rows = await this.prisma.auditLog.groupBy({ by: ['entity'], where: { companyId: member.companyId }, orderBy: { entity: 'asc' } });
    return rows.map((r) => r.entity);
  }

  /** The history of one record, newest first. */
  @Get('record/:recordId')
  async record(@CurrentMember() member: MemberContext, @Param('recordId', { schema: z.uuid() }) recordId: string) {
    const rows = await this.prisma.auditLog.findMany({ where: { companyId: member.companyId, entityId: recordId }, orderBy: { createdAt: 'desc' }, take: 200 });
    return this.view(rows);
  }

  private async view(rows: Prisma.AuditLogGetPayload<object>[]): Promise<AuditEntry[]> {
    const [people, names] = await Promise.all([userNames(this.prisma, rows.map((r) => r.userId)), referenceNames(this.prisma, rows)]);
    return rows.map((r) => ({
      id: r.id,
      at: r.createdAt.toISOString(),
      by: r.userId ? people.get(r.userId) ?? null : null,
      entity: r.entity,
      entityId: r.entityId,
      action: r.action,
      title: auditTitle(r, names),
      fields: auditFields(r, names),
    }));
  }
}
