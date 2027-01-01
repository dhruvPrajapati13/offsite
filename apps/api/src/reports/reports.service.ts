import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  REPORT_GROUP_LABELS,
  REPORT_GROUPS,
  payrollMonthLabel,
  reportRangePreset,
  type ReportCatalogueItem,
  type ReportCell,
  type ReportGroup,
  type ProjectSection,
  type ReportQuery,
  type ReportResult,
} from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { POSTED } from '../common/money.js';
import { hasPermission, projectAccessWhere, type MemberContext } from '../common/request-context.js';
import { todayIso } from '../common/today.js';
import type { ReportDef, ResolvedQuery } from './registry.js';
import { BoqService } from '../boq/boq.service.js';
import { CommercialService } from '../boq/commercial.service.js';
import { BOQ_REPORTS } from './defs/boq.js';
import { MONEY_REPORTS } from './defs/money.js';
import { PROGRESS_REPORTS } from './defs/progress.js';
import { TEAM_REPORTS } from './defs/team.js';
import { ORDER_REPORTS } from './defs/orders.js';
import { MATERIAL_REPORTS } from './defs/materials.js';

const REPORTS: ReportDef[] = [...MONEY_REPORTS, ...BOQ_REPORTS, ...ORDER_REPORTS, ...PROGRESS_REPORTS, ...MATERIAL_REPORTS, ...TEAM_REPORTS];
const BY_KEY = new Map(REPORTS.map((r) => [r.key, r]));

const dateFmt = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
const fmt = (isoDate: string) => dateFmt.format(new Date(`${isoDate}T00:00:00Z`));
const bad = (path: string, message: string) => new BadRequestException({ message, errors: [{ path, message }] });

/**
 * Runs reports from the registry. Every report needs Reports "view" (checked by the controller) and the permission
 * of its data (finance, project, Team Schedule or Payroll). Data is limited to the member's company and the projects
 * they can open; money counts approved entries only.
 */
@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly boqs: BoqService,
    private readonly commercial: CommercialService,
  ) {}

  private allowed(member: MemberContext, def: ReportDef) {
    return def.needs.every((n) => hasPermission(member, n.module, n.action));
  }

  catalogue(member: MemberContext) {
    const items: ReportCatalogueItem[] = REPORTS.filter((r) => this.allowed(member, r)).map((r) => ({
      key: r.key,
      group: r.group,
      title: r.title,
      description: r.description,
      filters: r.filters,
      required: r.required ?? [],
    }));
    return REPORT_GROUPS.map((g: ReportGroup) => ({ group: g, label: REPORT_GROUP_LABELS[g], reports: items.filter((i) => i.group === g) })).filter((g) => g.reports.length);
  }

  def(member: MemberContext, key: string) {
    const def = BY_KEY.get(key);
    if (!def) throw new NotFoundException('Report not found');
    if (!this.allowed(member, def)) throw new ForbiddenException("Your role doesn't allow this report");
    return def;
  }

  async run(member: MemberContext, key: string, raw: ReportQuery): Promise<ReportResult> {
    const def = this.def(member, key);
    const q = this.resolve(def, raw);
    for (const f of def.required ?? []) {
      const field = { party: 'partyId', account: 'accountId', project: 'projectId', member: 'memberId', month: 'month' }[f as string];
      const noun = { party: 'a party', account: 'an account', project: 'a project', member: 'a person', month: 'a month' }[f as string] ?? f;
      if (field && !q[field as keyof ResolvedQuery]) throw bad(field, `Pick ${noun} to run this report`);
    }

    // Projects the member can open; a project filter must be one of them.
    const projects = await this.prisma.project.findMany({
      where: { companyId: member.companyId, deletedAt: null, ...projectAccessWhere(member) },
      select: { id: true, name: true },
    });
    const sections: ProjectSection[] = [];
    if (def.group === 'progress') sections.push('task');
    if (def.group === 'materials' && def.key !== 'equipment-usage') sections.push('material');
    if (def.key === 'muster-roll') sections.push('attendance');
    for (const { module } of def.needs) {
      if (module === 'boq' || module === 'equipment' || module === 'subcontracts') sections.push(module);
      if (module === 'purchasing') sections.push('purchase-orders');
      if (module === 'finance' || (member.projectFinanceOnly && module === 'companyFinance')) sections.push('transaction');
    }
    const visible = projects.filter((p) => {
      const tabs = member.projectSections?.[p.id];
      return !tabs || sections.every((section) => tabs.includes(section));
    });
    if (q.projectId && !visible.some((p) => p.id === q.projectId)) throw bad('projectId', 'Pick a project you can open');
    const projectIds = q.projectId ? [q.projectId] : visible.map((p) => p.id);

    const [party, account, person, company] = await Promise.all([
      q.partyId ? this.prisma.party.findFirst({ where: { id: q.partyId, companyId: member.companyId }, select: { name: true } }) : null,
      q.accountId ? this.prisma.account.findFirst({ where: { id: q.accountId, companyId: member.companyId, deletedAt: null }, select: { name: true } }) : null,
      q.memberId ? this.prisma.companyMember.findFirst({ where: { id: q.memberId, companyId: member.companyId }, select: { user: { select: { name: true } } } }) : null,
      this.prisma.company.findUniqueOrThrow({ where: { id: member.companyId }, select: { name: true } }),
    ]);
    if (q.partyId && !party) throw bad('partyId', 'Pick a party from this company');
    if (q.accountId && !account) throw bad('accountId', 'Pick an account from this company');
    if (q.memberId && !person) throw bad('memberId', 'Pick someone from this company');

    const out = await def.run({
      prisma: this.prisma,
      boqs: this.boqs,
      commercial: this.commercial,
      member,
      q,
      projectIds,
      txScope: {
        companyId: member.companyId,
        ...POSTED,
        OR: [...(!member.projectFinanceOnly && hasPermission(member, 'companyFinance', 'view') && !q.projectId ? [{ projectId: null }] : []), { projectId: { in: projectIds } }],
      },
      dateWhere: { gte: new Date(`${q.from}T00:00:00Z`), lte: new Date(`${q.to}T00:00:00Z`) },
    });

    const summary: string[] = [];
    if (def.filters.includes('dateRange')) summary.push(`${fmt(q.from)} – ${fmt(q.to)}`);
    if (def.filters.includes('asOf')) summary.push(`As of ${fmt(q.to)}`);
    if (def.filters.includes('month') && q.month) summary.push(payrollMonthLabel(q.month));
    if (def.filters.includes('project')) summary.push(q.projectId ? `Project: ${visible.find((p) => p.id === q.projectId)!.name}` : 'All projects');
    if (party) summary.push(`Party: ${party.name}`);
    if (account) summary.push(`Account: ${account.name}`);
    if (person) summary.push(`Person: ${person.user.name}`);
    if (out.summary) summary.push(out.summary);

    return {
      key: def.key,
      title: def.title,
      group: def.group,
      columns: out.columns,
      rows: out.rows,
      totals: out.totals !== undefined ? out.totals : this.totals(out.columns, out.rows),
      notes: out.notes ?? [],
      filters: q,
      filterSummary: summary.join(' · '),
      companyName: company.name,
      generatedAt: new Date().toISOString(),
    };
  }

  /** Defaults: the report's usual date range, today for "as of" reports, the current month when it takes one. */
  private resolve(def: ReportDef, raw: ReportQuery): ResolvedQuery {
    const today = todayIso();
    let range: { from: string; to: string };
    if (raw.from && raw.to) range = { from: raw.from, to: raw.to };
    else if (def.filters.includes('asOf')) range = { from: raw.from ?? reportRangePreset('this_fy').from, to: raw.to ?? today };
    else if (def.defaultRange === 'last7') {
      const d = new Date(`${today}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() - 6);
      range = { from: raw.from ?? d.toISOString().slice(0, 10), to: raw.to ?? today };
    } else {
      const preset = reportRangePreset(def.defaultRange === 'fy' ? 'this_fy' : 'this_month');
      range = { from: raw.from ?? preset.from, to: raw.to ?? preset.to };
    }
    if (range.from > range.to) throw bad('to', '“To” must be on or after “From”');
    const month = def.filters.includes('month') ? (raw.month ?? (def.monthDefault === 'none' ? undefined : today.slice(0, 7))) : undefined;
    return { ...raw, ...range, month };
  }

  private totals(columns: { key: string; type: string; total?: boolean }[], rows: Record<string, ReportCell>[]) {
    const summed = columns.filter((c) => c.total);
    if (!summed.length || !rows.length) return null;
    const totals: Record<string, ReportCell> = {};
    for (const c of columns) {
      totals[c.key] = c.total ? Math.round(rows.reduce((s, r) => s + (typeof r[c.key] === 'number' ? (r[c.key] as number) : 0), 0) * 100) / 100 : null;
    }
    return totals;
  }
}
