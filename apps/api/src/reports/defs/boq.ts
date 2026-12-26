/** BOQ, client billing and margin reports. Values are before GST unless a column says otherwise. */
import { boqAmount, INVOICE_KIND_LABELS, round2, type InvoiceKind } from '@offsite/shared';
import { iso, money, type ReportDef } from '../registry.js';

const BOQ = [{ module: 'boq' as const, action: 'view' as const }];
const WITH_FINANCE = [...BOQ, { module: 'finance' as const, action: 'view' as const }];

const boqStatus: ReportDef = {
  key: 'boq-status',
  group: 'boq',
  title: 'BOQ item status',
  description: 'Each BOQ item: what was agreed, what is done, what is billed and what is left to bill.',
  filters: ['project'],
  needs: BOQ,
  async run(ctx) {
    const [boqs, projects] = await Promise.all([
      ctx.boqs.load({ companyId: ctx.member.companyId, projectId: { in: ctx.projectIds } }),
      ctx.prisma.project.findMany({ where: { id: { in: ctx.projectIds } }, select: { id: true, name: true } }),
    ]);
    const project = new Map(projects.map((p) => [p.id, p.name]));
    return {
      columns: [
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'boq', label: 'BOQ', type: 'text' },
        { key: 'code', label: 'Code', type: 'text' },
        { key: 'item', label: 'Item', type: 'text' },
        { key: 'unit', label: 'Unit', type: 'text' },
        { key: 'quantity', label: 'BOQ qty', type: 'number' },
        { key: 'rate', label: 'Sale rate', type: 'money' },
        { key: 'value', label: 'BOQ value', type: 'money', total: true },
        { key: 'doneQty', label: 'Done qty', type: 'number' },
        { key: 'done', label: 'Work done', type: 'money', total: true },
        { key: 'billedQty', label: 'Billed qty', type: 'number' },
        { key: 'billed', label: 'Billed', type: 'money', total: true },
        { key: 'unbilled', label: 'Done, not billed', type: 'money', total: true },
      ],
      rows: boqs.flatMap((b) =>
        b.items.map((i) => {
          const worth = (q: number) => boqAmount(q, i.saleRate, Number(b.row.discountPct));
          const done = worth(Math.min(i.doneQty, i.quantity));
          const billed = worth(i.billedQty);
          return {
            project: project.get(b.row.projectId) ?? null, boq: b.row.number, code: i.code, item: i.name, unit: i.unit, quantity: i.quantity, rate: i.saleRate, value: i.amount,
            doneQty: i.doneQty, done, billedQty: i.billedQty, billed, unbilled: round2(done - billed),
          };
        }),
      ),
      notes: ['Values are before GST, after the BOQ discount. Milestone bills aren’t tied to items, so they show in the client bill register instead.', 'Billed includes bills awaiting approval.'],
    };
  },
};

const clientBills: ReportDef = {
  key: 'client-bills',
  group: 'boq',
  title: 'Client bill register',
  description: 'RA and milestone bills raised from BOQs, with retention, receipts and what is due now.',
  filters: ['dateRange', 'project', 'party'],
  defaultRange: 'fy',
  needs: WITH_FINANCE,
  async run(ctx) {
    const rows = await ctx.prisma.transaction.findMany({
      where: { ...ctx.txScope, boqId: { not: null }, date: ctx.dateWhere, ...(ctx.q.partyId ? { partyId: ctx.q.partyId } : {}) },
      include: {
        project: { select: { name: true } }, party: { select: { name: true } }, boq: { select: { number: true } },
        settledBy: { where: { payment: { deletedAt: null, approvalStatus: 'approved' } }, select: { amount: true } },
      },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    });
    return {
      columns: [
        { key: 'date', label: 'Date', type: 'date' },
        { key: 'number', label: 'Invoice no.', type: 'text' },
        { key: 'kind', label: 'Type', type: 'text' },
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'boq', label: 'BOQ', type: 'text' },
        { key: 'client', label: 'Client', type: 'text' },
        { key: 'subtotal', label: 'Before GST', type: 'money', total: true },
        { key: 'gst', label: 'GST', type: 'money', total: true },
        { key: 'total', label: 'Invoice total', type: 'money', total: true },
        { key: 'retention', label: 'Retention held', type: 'money', total: true },
        { key: 'received', label: 'Received', type: 'money', total: true },
        { key: 'due', label: 'Due now', type: 'money', total: true },
      ],
      rows: rows.map((t) => {
        const received = round2(t.settledBy.reduce((s, x) => s + Number(x.amount), 0));
        const retention = t.retentionReleasedAt ? 0 : money(t.retention);
        return {
          date: iso(t.date), number: t.reference, kind: INVOICE_KIND_LABELS[t.invoiceKind as InvoiceKind] ?? null, project: t.project?.name ?? null, boq: t.boq?.number ?? null, client: t.party?.name ?? null,
          subtotal: money(t.subtotal), gst: money(Number(t.cgst) + Number(t.sgst) + Number(t.igst)), total: money(t.total), retention, received, due: Math.max(0, round2(money(t.total) - retention - received)),
        };
      }),
      notes: ['Approved bills only. Received counts receipts set against the bill, not advances kept with the client.'],
    };
  },
};

const profitability: ReportDef = {
  key: 'project-profitability',
  group: 'boq',
  title: 'Project profitability',
  description: 'BOQ value, work done, invoiced, received, cost and margin per project.',
  filters: ['project'],
  needs: WITH_FINANCE,
  async run(ctx) {
    const projects = await ctx.prisma.project.findMany({ where: { id: { in: ctx.projectIds } }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
    const figures = await ctx.commercial.projects(ctx.member, projects.map((p) => p.id));
    const rows = projects.map((p) => {
      const { boqCount: _n, ...f } = figures.get(p.id)!;
      return { project: p.name, ...f };
    });
    return {
      columns: [
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'boqValue', label: 'BOQ value', type: 'money', total: true },
        { key: 'workDone', label: 'Work done', type: 'money', total: true },
        { key: 'invoiced', label: 'Invoiced', type: 'money', total: true },
        { key: 'unbilled', label: 'Done, not billed', type: 'money', total: true },
        { key: 'received', label: 'Received (with GST)', type: 'money', total: true },
        { key: 'cost', label: 'Cost', type: 'money', total: true },
        { key: 'margin', label: 'Margin', type: 'money', total: true },
        { key: 'marginPct', label: 'Margin %', type: 'percent' },
      ],
      rows,
      notes: ['Margin = invoiced − cost, both before GST and approved entries only. Received includes GST, because that is what the client pays.'],
    };
  },
};

const budgetByCode: ReportDef = {
  key: 'budget-by-cost-code',
  group: 'boq',
  title: 'Budget by cost code',
  description: 'A project’s budget per cost code against the BOQ’s expected cost and the actual cost.',
  filters: ['project'],
  required: ['project'],
  needs: WITH_FINANCE,
  async run(ctx) {
    const { lines } = await ctx.commercial.budget(ctx.member, ctx.projectIds[0]);
    return {
      columns: [
        { key: 'costCode', label: 'Cost code', type: 'text' },
        { key: 'budget', label: 'Budget', type: 'money', total: true },
        { key: 'boqCost', label: 'BOQ cost', type: 'money', total: true },
        { key: 'actual', label: 'Actual cost', type: 'money', total: true },
        { key: 'left', label: 'Budget left', type: 'money', total: true },
        { key: 'used', label: 'Used', type: 'percent' },
      ],
      rows: lines
        .filter((l) => l.budget || l.boqCost || l.actual)
        .map((l) => ({ costCode: l.costCodeId ? `${l.code} ${l.name}` : l.name, budget: l.budget, boqCost: l.boqCost, actual: l.actual, left: l.left, used: l.budget ? round2(((l.actual ?? 0) / l.budget) * 100) : null })),
      notes: ['Cost is before GST. Salaries carry no cost code.'],
    };
  },
};

export const BOQ_REPORTS: ReportDef[] = [boqStatus, clientBills, profitability, budgetByCode];
