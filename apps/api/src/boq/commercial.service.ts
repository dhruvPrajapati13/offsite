import { Injectable } from '@nestjs/common';
import { COST_SIGNS, COST_TYPES, costKind, INCOME_SIGNS, INCOME_TYPES, round2, type ProjectBudgetView, type ProjectCommercial, type TransactionKind } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { groupRows } from '../common/group-rows.js';
import { POSTED } from '../common/money.js';
import { hasPermission, type MemberContext } from '../common/request-context.js';
import { BoqService, type LoadedBoq } from './boq.service.js';

type Sums = Record<'total' | 'cgst' | 'sgst' | 'igst', unknown>;
const net = (s: Sums) => Number(s.total ?? 0) - Number(s.cgst ?? 0) - Number(s.sgst ?? 0) - Number(s.igst ?? 0);
const SUM = { total: true, cgst: true, sgst: true, igst: true } as const;

/** One project's figures, from its BOQs, its income and its cost. */
function commercial(boqs: LoadedBoq[], money: { type: TransactionKind; _sum: Sums }[], cost: number): ProjectCommercial {
  const of = (type: string) => money.find((m) => m.type === type)?._sum;
  const add = (f: (b: LoadedBoq) => number) => round2(boqs.reduce((s, b) => s + f(b), 0));
  // Invoices less credit notes and what the client will not pay.
  const invoiced = round2(money.reduce((s, m) => s + (INCOME_SIGNS[m.type] ?? 0) * net(m._sum), 0));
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

/** What a project earns and costs. Income and cost are before GST (GST is passed on, not earned); money received includes it. */
@Injectable()
export class CommercialService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly boqs: BoqService,
  ) {}

  /** Approved costs before GST, with returns and credits deducted. */
  private async costsByProject(projectIds: string[]) {
    const rows = await this.prisma.transaction.groupBy({
      by: ['projectId', 'type', 'otherParty'],
      where: { projectId: { in: projectIds }, ...POSTED, type: { in: [...COST_TYPES, 'payment_out'] } },
      _sum: SUM,
    });
    const totals = new Map(projectIds.map((id) => [id, 0]));
    for (const r of rows) {
      const kind = costKind(r);
      if (kind === 'payment_out') continue;
      totals.set(r.projectId!, round2(totals.get(r.projectId!)! + COST_SIGNS[kind]! * net(r._sum)));
    }
    return totals;
  }

  /** The project's agreed BOQs (at their agreed value) against what is billed, received and spent. */
  async project(member: MemberContext, projectId: string): Promise<ProjectCommercial> {
    return (await this.projects(member, [projectId])).get(projectId)!;
  }

  /** The same for several projects, asking the database once for all of them. */
  async projects(member: MemberContext, projectIds: string[]): Promise<Map<string, ProjectCommercial>> {
    const [boqs, money, costs] = await Promise.all([
      this.boqs.load({ companyId: member.companyId, projectId: { in: projectIds }, revision: { gt: 0 } }, { approvedOnly: true }),
      this.prisma.transaction.groupBy({ by: ['projectId', 'type'], where: { projectId: { in: projectIds }, ...POSTED, type: { in: [...INCOME_TYPES, 'payment_in'] } }, _sum: SUM }),
      this.costsByProject(projectIds),
    ]);
    const boqsOf = groupRows(boqs, (b) => b.row.projectId);
    const moneyOf = groupRows(money, (m) => m.projectId);
    return new Map(projectIds.map((id) => [id, commercial(boqsOf.get(id) ?? [], moneyOf.get(id) ?? [], costs.get(id)!)]));
  }

  async budget(member: MemberContext, projectId: string): Promise<ProjectBudgetView> {
    const [project, boqs, costs] = await Promise.all([
      this.prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { estimatedBudget: true } }),
      this.boqs.load({ companyId: member.companyId, projectId }),
      hasPermission(member, 'finance', 'view') ? this.costsByProject([projectId]) : null,
    ]);
    const boqCost = round2(boqs.flatMap((b) => b.items).reduce((sum, i) => sum + i.quantity * i.unitCost, 0));
    return { budget: Number(project.estimatedBudget ?? 0), boqCost, actual: costs?.get(projectId) ?? null };
  }

  async setBudget(projectId: string, amount: number) {
    const total = round2(amount);
    await this.prisma.project.update({ where: { id: projectId }, data: { estimatedBudget: total || null, version: { increment: 1 } } });
    return total;
  }
}
