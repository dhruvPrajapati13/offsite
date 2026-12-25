import { Injectable } from '@nestjs/common';
import { COST_SIGNS, COST_TYPES, costKind, INCOME_SIGNS, INCOME_TYPES, round2, type ProjectBudgetView, type ProjectCommercial } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { POSTED } from '../common/money.js';
import { hasPermission, type MemberContext } from '../common/request-context.js';
import { fieldError } from '../materials/common.js';
import { BoqService, type LoadedBoq } from './boq.service.js';

const net = (s: { total: unknown; cgst: unknown; sgst: unknown; igst: unknown }) => Number(s.total ?? 0) - Number(s.cgst ?? 0) - Number(s.sgst ?? 0) - Number(s.igst ?? 0);
const SUM = { total: true, cgst: true, sgst: true, igst: true } as const;

/** What a project earns and costs. Income and cost are before GST (GST is passed on, not earned); money received includes it. */
@Injectable()
export class CommercialService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly boqs: BoqService,
  ) {}

  /** Cost booked on a project before GST, by cost code ("" when not coded): bills, expenses and salaries, less returns and debit notes. */
  async costByCode(projectId: string) {
    const rows = await this.prisma.transaction.groupBy({
      by: ['costCodeId', 'type', 'otherParty'],
      where: { projectId, ...POSTED, type: { in: [...COST_TYPES, 'payment_out'] } },
      _sum: SUM,
    });
    const byCode = new Map<string, number>();
    for (const r of rows) {
      const kind = costKind(r);
      // Payments to a party settle bills already counted.
      if (kind === 'payment_out') continue;
      const key = r.costCodeId ?? '';
      byCode.set(key, round2((byCode.get(key) ?? 0) + COST_SIGNS[kind]! * net(r._sum)));
    }
    return byCode;
  }

  /** The project's agreed BOQs (at their agreed value) against what is billed, received and spent. */
  async project(member: MemberContext, projectId: string): Promise<ProjectCommercial> {
    const [boqs, money, costs] = await Promise.all([
      this.boqs.load({ companyId: member.companyId, projectId, revision: { gt: 0 } }, { approvedOnly: true }),
      this.prisma.transaction.groupBy({ by: ['type'], where: { projectId, ...POSTED, type: { in: [...INCOME_TYPES, 'payment_in'] } }, _sum: SUM }),
      this.costByCode(projectId),
    ]);
    const of = (type: string) => money.find((m) => m.type === type)?._sum;
    const add = (f: (b: LoadedBoq) => number) => round2(boqs.reduce((s, b) => s + f(b), 0));
    // Invoices less credit notes and what the client will not pay.
    const invoiced = round2(money.reduce((s, m) => s + (INCOME_SIGNS[m.type] ?? 0) * net(m._sum), 0));
    const cost = round2([...costs.values()].reduce((s, v) => s + v, 0));
    const workDone = add((b) => b.totals.workDone);
    const margin = round2(invoiced - cost);
    return {
      boqCount: boqs.length,
      boqValue: add((b) => Number(b.row.agreedValue ?? 0)),
      workDone,
      invoiced,
      unbilled: round2(workDone - add((b) => b.totals.billed)),
      received: round2(Number(of('payment_in')?.total ?? 0)),
      cost,
      margin,
      marginPct: invoiced > 0 ? round2((margin / invoiced) * 100) : null,
    };
  }

  // ---------- Budget ----------

  /** Budget per cost code, next to what the BOQ expects it to cost and what it has cost so far. */
  async budget(member: MemberContext, projectId: string): Promise<ProjectBudgetView> {
    const canCost = hasPermission(member, 'finance', 'view');
    const [lines, codes, boqs, costs] = await Promise.all([
      this.prisma.projectBudgetLine.findMany({ where: { projectId } }),
      this.prisma.costCode.findMany({ where: { companyId: member.companyId }, orderBy: { code: 'asc' } }),
      this.boqs.load({ companyId: member.companyId, projectId }),
      canCost ? this.costByCode(projectId) : null,
    ]);
    const budget = new Map(lines.map((l) => [l.costCodeId ?? '', Number(l.amount)]));
    const boqCost = new Map<string, number>();
    for (const b of boqs) for (const i of b.items) boqCost.set(i.costCodeId ?? '', round2((boqCost.get(i.costCodeId ?? '') ?? 0) + i.quantity * i.unitCost));
    const rows = [...codes.filter((c) => !c.deletedAt || budget.has(c.id) || costs?.get(c.id)), null].map((c) => {
      const key = c?.id ?? '';
      const actual = costs ? costs.get(key) ?? 0 : null;
      const amount = budget.get(key) ?? 0;
      return { costCodeId: c?.id ?? null, code: c?.code ?? '—', name: c?.name ?? 'No cost code', groupId: c?.groupId ?? null, budget: amount, boqCost: boqCost.get(key) ?? 0, actual, left: actual === null ? null : round2(amount - actual) };
    });
    const total = (f: (r: (typeof rows)[number]) => number) => round2(rows.reduce((s, r) => s + f(r), 0));
    return { lines: rows, budget: total((r) => r.budget), boqCost: total((r) => r.boqCost), actual: costs ? total((r) => r.actual ?? 0) : null };
  }

  /** Replaces the budget; its total becomes the project's estimated budget. */
  async setBudget(member: MemberContext, projectId: string, lines: { costCodeId: string | null; amount: number }[]) {
    const ids = lines.map((l) => l.costCodeId).filter((id): id is string => !!id);
    if ((await this.prisma.costCode.count({ where: { id: { in: ids }, companyId: member.companyId } })) !== ids.length) throw fieldError('lines', 'Pick cost codes of this company');
    const kept = lines.filter((l) => l.amount > 0);
    await this.prisma.projectBudgetLine.deleteMany({ where: { projectId } });
    await this.prisma.projectBudgetLine.createMany({ data: kept.map((l) => ({ ...l, projectId })) });
    const total = round2(kept.reduce((s, l) => s + l.amount, 0));
    await this.prisma.project.update({ where: { id: projectId }, data: { estimatedBudget: kept.length ? total : null, version: { increment: 1 } } });
    return total;
  }
}
