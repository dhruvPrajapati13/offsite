import { Controller, Get, Param, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { reportQuerySchema, type ReportQuery } from '@offsite/shared';
import { CurrentMember, RequirePermission, type MemberContext } from '../common/request-context.js';
import { ReportsService } from './reports.service.js';
import { reportWorkbook } from './excel.js';

const keyParam = { schema: z.string().regex(/^[a-z0-9-]{2,60}$/, 'Unknown report') };

/** Reports section: catalogue, on-screen results and Excel downloads. */
@Controller('companies/:companyId/reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  /** Reports the member may run, grouped. */
  @Get()
  @RequirePermission('reports', 'view')
  catalogue(@CurrentMember() member: MemberContext) {
    return this.reports.catalogue(member);
  }

  @Get(':key')
  @RequirePermission('reports', 'view')
  run(@CurrentMember() member: MemberContext, @Param('key', keyParam) key: string, @Query({ schema: reportQuerySchema }) q: ReportQuery) {
    return this.reports.run(member, key, q);
  }

  @Get(':key/export')
  @RequirePermission('reports', 'view')
  async export(
    @CurrentMember() member: MemberContext,
    @Param('key', keyParam) key: string,
    @Query({ schema: reportQuerySchema }) q: ReportQuery,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.reports.run(member, key, q);
    const buffer = await reportWorkbook(result);
    const range = result.filters.month ?? `${result.filters.from}_${result.filters.to}`;
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(buffer, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="${key}-${range}.xlsx"`,
    });
  }
}
