import type { ActionKey, ModuleKey, ReportCell, ReportColumn, ReportFilterKey, ReportGroup, ReportQuery } from '@offsite/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { BoqService } from '../boq/boq.service.js';
import type { CommercialService } from '../boq/commercial.service.js';
import type { MemberContext } from '../common/request-context.js';
import type { Prisma } from '../generated/prisma/client.js';

/** Filters after defaults are applied: a date range always exists; month only when the report uses it. */
export interface ResolvedQuery extends ReportQuery {
  from: string;
  to: string;
}

export interface ReportContext {
  prisma: PrismaService;
  boqs: BoqService;
  commercial: CommercialService;
  member: MemberContext;
  q: ResolvedQuery;
  /** Projects the member may see (and, when a project filter is set, just that one). */
  projectIds: string[];
  /** Transactions in scope: visible projects, plus office entries only for admins without a project filter. */
  txScope: Prisma.TransactionWhereInput;
  /** Inclusive date filter for @db.Date columns. */
  dateWhere: { gte: Date; lte: Date };
}

export interface ReportOutput {
  columns: ReportColumn[];
  rows: Record<string, ReportCell>[];
  notes?: string[];
  /** Extra text for the filter line (e.g. which payroll month was picked). */
  summary?: string;
  /** Overrides the summed totals row (e.g. a statement's closing balance). */
  totals?: Record<string, ReportCell> | null;
}

export interface ReportDef {
  key: string;
  group: ReportGroup;
  title: string;
  description: string;
  filters: ReportFilterKey[];
  required?: ReportFilterKey[];
  /** Default date range when none is given. */
  defaultRange?: 'month' | 'fy' | 'last7';
  /** Month filter default: the current month, or none (the report picks, e.g. the latest payroll run). */
  monthDefault?: 'current' | 'none';
  /** Permissions on top of Reports "view" (the data's own module). */
  adminOnly?: boolean;
  needs: { module: ModuleKey; action: ActionKey }[];
  run(ctx: ReportContext): Promise<ReportOutput>;
}

export const money = (n: unknown) => Math.round(Number(n ?? 0) * 100) / 100;
export const iso = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
