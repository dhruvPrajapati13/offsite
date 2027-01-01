/** Sales, payments, purchase & expense, and party balance reports. Money counts approved entries only. */
import {
  ageOutstanding,
  AGEING_BUCKETS,
  COST_TYPES,
  costKind,
  dayDate,
  INCOME_TYPES,
  MONEY_IN_TYPES,
  MONEY_OUT_TYPES,
  partyDisplayName,
  partyTypeLabel,
  PAYMENT_MODE_LABELS,
  PAYMENT_REQUEST_KIND_LABELS,
  REQUEST_APPROVAL_LABELS,
  REQUEST_SETTLEMENT_LABELS,
  requestApproval,
  requestSettlement,
  round2,
  type PaymentRequestKind,
  type TransactionKind,
} from '@offsite/shared';
import { BadRequestException } from '@nestjs/common';
import { groupRows } from '../../common/group-rows.js';
import { COMPANY_MONEY, effectOnParty, entryLabel, LABEL_ITEMS, touchesParty } from '../../common/money.js';
import { iso, money, type ReportContext, type ReportDef } from '../registry.js';

const FINANCE = [{ module: 'finance' as const, action: 'view' as const }];
const COMPANY_FINANCE = [{ module: 'companyFinance' as const, action: 'view' as const }];
const OFFICE = 'Company (office)';
const modeLabel = (m: string | null) => (m ? PAYMENT_MODE_LABELS[m as keyof typeof PAYMENT_MODE_LABELS] ?? m : null);
const monthKey = (d: Date) => d.toISOString().slice(0, 7);
const monthLabel = (key: string) => new Date(`${key}-01T00:00:00Z`).toLocaleString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });

function txInRange(ctx: ReportContext, extra: object = {}) {
  return ctx.prisma.transaction.findMany({
    where: { ...ctx.txScope, date: ctx.dateWhere, ...extra },
    select: {
      type: true, date: true, reference: true, notes: true, paymentMode: true, otherParty: true, workOrderId: true, equipmentId: true,
      subtotal: true, gstRate: true, cgst: true, sgst: true, igst: true, total: true,
      party: { select: { name: true, type: true, gstin: true } }, project: { select: { name: true } }, account: { select: { name: true } }, items: LABEL_ITEMS,
    },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    take: 10000,
  });
}

/** Projects in scope with names, for per-project summaries (all accessible projects, even with no entries). */
async function projectsInScope(ctx: ReportContext) {
  return ctx.prisma.project.findMany({ where: { id: { in: ctx.projectIds } }, select: { id: true, name: true, estimatedBudget: true }, orderBy: { name: 'asc' } });
}

// ---------------- Sales ----------------

const salesRegister: ReportDef = {
  key: 'sales-register',
  group: 'sales',
  title: 'Company sales register',
  description: 'Every sales invoice with CGST, SGST, IGST and total.',
  filters: ['dateRange', 'project', 'party'],
  defaultRange: 'fy',
  needs: FINANCE,
  async run(ctx) {
    const rows = await txInRange(ctx, { type: 'sales_invoice', ...(ctx.q.partyId ? { partyId: ctx.q.partyId } : {}) });
    return {
      columns: [
        { key: 'date', label: 'Date', type: 'date' },
        { key: 'reference', label: 'Invoice no.', type: 'text' },
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'party', label: 'Client', type: 'text' },
        { key: 'gstin', label: 'GSTIN', type: 'text' },
        { key: 'subtotal', label: 'Taxable value', type: 'money', total: true },
        { key: 'gstRate', label: 'GST %', type: 'number' },
        { key: 'cgst', label: 'CGST', type: 'money', total: true },
        { key: 'sgst', label: 'SGST', type: 'money', total: true },
        { key: 'igst', label: 'IGST', type: 'money', total: true },
        { key: 'total', label: 'Invoice total', type: 'money', total: true },
      ],
      rows: rows.map((t) => ({
        date: iso(t.date),
        reference: t.reference,
        project: t.project?.name ?? OFFICE,
        party: t.party?.name ?? null,
        gstin: t.party?.gstin ?? null,
        subtotal: money(t.subtotal),
        gstRate: Number(t.gstRate),
        cgst: money(t.cgst),
        sgst: money(t.sgst),
        igst: money(t.igst),
        total: money(t.total),
      })),
    };
  },
};

const itemSales: ReportDef = {
  key: 'item-sales',
  group: 'sales',
  title: 'Item-wise sales',
  description: 'Line items billed on sales invoices, with quantities and rates.',
  filters: ['dateRange', 'project', 'party'],
  defaultRange: 'fy',
  needs: FINANCE,
  async run(ctx) {
    const items = await ctx.prisma.transactionItem.findMany({
      where: { transaction: { ...ctx.txScope, type: 'sales_invoice', date: ctx.dateWhere, ...(ctx.q.partyId ? { partyId: ctx.q.partyId } : {}) } },
      include: { transaction: { select: { date: true, reference: true, project: { select: { name: true } }, party: { select: { name: true } } } } },
      orderBy: [{ transaction: { date: 'asc' } }, { sort: 'asc' }],
      take: 10000,
    });
    return {
      columns: [
        { key: 'date', label: 'Date', type: 'date' },
        { key: 'reference', label: 'Invoice no.', type: 'text' },
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'party', label: 'Client', type: 'text' },
        { key: 'item', label: 'Item', type: 'text' },
        { key: 'quantity', label: 'Qty', type: 'number' },
        { key: 'unit', label: 'Unit', type: 'text' },
        { key: 'rate', label: 'Rate', type: 'money' },
        { key: 'amount', label: 'Amount', type: 'money', total: true },
      ],
      rows: items.map((i) => ({
        date: iso(i.transaction.date),
        reference: i.transaction.reference,
        project: i.transaction.project?.name ?? OFFICE,
        party: i.transaction.party?.name ?? null,
        item: i.description,
        quantity: Number(i.quantity),
        unit: i.unit,
        rate: money(i.rate),
        amount: money(i.amount),
      })),
      notes: ['Amounts are before GST.'],
    };
  },
};

const projectSales: ReportDef = {
  key: 'project-sales',
  group: 'sales',
  title: 'Project-wise sales summary',
  description: 'Invoiced and received per project, and what is still to come in.',
  filters: ['dateRange', 'project'],
  defaultRange: 'fy',
  needs: FINANCE,
  async run(ctx) {
    const [projects, sums] = await Promise.all([
      projectsInScope(ctx),
      ctx.prisma.transaction.groupBy({
        by: ['projectId', 'type'],
        where: { ...ctx.txScope, date: ctx.dateWhere, type: { in: [...INCOME_TYPES, 'payment_in'] }, projectId: { not: null } },
        _sum: { total: true, subtotal: true },
        _count: { _all: true },
      }),
    ]);
    const get = (id: string, type: string) => sums.find((s) => s.projectId === id && s.type === type);
    return {
      columns: [
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'invoices', label: 'Invoices', type: 'number', total: true },
        { key: 'taxable', label: 'Taxable value', type: 'money', total: true },
        { key: 'invoiced', label: 'Invoiced (with GST)', type: 'money', total: true },
        { key: 'received', label: 'Received', type: 'money', total: true },
        { key: 'balance', label: 'Invoiced − received', type: 'money', total: true },
      ],
      rows: projects.map((p) => {
        const inv = get(p.id, 'sales_invoice');
        const rec = get(p.id, 'payment_in');
        const less = (f: 'total' | 'subtotal') => money(get(p.id, 'credit_note')?._sum[f]) + money(get(p.id, 'write_off_receivable')?._sum[f]);
        const invoiced = round2(money(inv?._sum.total) - less('total'));
        const received = money(rec?._sum.total);
        return {
          project: p.name,
          invoices: inv?._count._all ?? 0,
          taxable: round2(money(inv?._sum.subtotal) - less('subtotal')),
          invoiced,
          received,
          balance: round2(invoiced - received),
        };
      }),
      notes: ['Credit notes and write-offs are taken off what was invoiced.', 'A negative balance means the client has paid ahead of invoices (an advance).'],
    };
  },
};

const gstSummary: ReportDef = {
  key: 'gst-summary',
  group: 'sales',
  title: 'GST summary',
  description: 'Output GST on sales against input GST on purchases and expenses, month by month.',
  filters: ['dateRange', 'project'],
  defaultRange: 'fy',
  needs: FINANCE,
  async run(ctx) {
    const rows = await ctx.prisma.transaction.findMany({
      where: { ...ctx.txScope, date: ctx.dateWhere, type: { in: ['sales_invoice', 'purchase', 'expense', 'material_return', 'debit_note', 'credit_note'] } },
      select: { date: true, type: true, subtotal: true, cgst: true, sgst: true, igst: true },
    });
    const byMonth = new Map<string, { outTaxable: number; outCgst: number; outSgst: number; outIgst: number; inTaxable: number; inCgst: number; inSgst: number; inIgst: number }>();
    for (const t of rows) {
      const k = monthKey(t.date);
      const m = byMonth.get(k) ?? { outTaxable: 0, outCgst: 0, outSgst: 0, outIgst: 0, inTaxable: 0, inCgst: 0, inSgst: 0, inIgst: 0 };
      // Notes and returns take back the tax of the bill they correct.
      const sign = t.type === 'material_return' || t.type === 'debit_note' || t.type === 'credit_note' ? -1 : 1;
      if (t.type === 'sales_invoice' || t.type === 'credit_note') {
        m.outTaxable += sign * money(t.subtotal);
        m.outCgst += sign * money(t.cgst);
        m.outSgst += sign * money(t.sgst);
        m.outIgst += sign * money(t.igst);
      } else if (money(t.cgst) + money(t.sgst) + money(t.igst) > 0) {
        // By the tax itself: a bill whose lines carry different rates has none of its own.
        m.inTaxable += sign * money(t.subtotal);
        m.inCgst += sign * money(t.cgst);
        m.inSgst += sign * money(t.sgst);
        m.inIgst += sign * money(t.igst);
      }
      byMonth.set(k, m);
    }
    return {
      columns: [
        { key: 'month', label: 'Month', type: 'text' },
        { key: 'outTaxable', label: 'Sales taxable', type: 'money', total: true },
        { key: 'outCgst', label: 'Output CGST', type: 'money', total: true },
        { key: 'outSgst', label: 'Output SGST', type: 'money', total: true },
        { key: 'outIgst', label: 'Output IGST', type: 'money', total: true },
        { key: 'inTaxable', label: 'Purchases taxable', type: 'money', total: true },
        { key: 'inCgst', label: 'Input CGST', type: 'money', total: true },
        { key: 'inSgst', label: 'Input SGST', type: 'money', total: true },
        { key: 'inIgst', label: 'Input IGST', type: 'money', total: true },
        { key: 'net', label: 'Net GST payable', type: 'money', total: true },
      ],
      rows: [...byMonth.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, m]) => ({
          month: monthLabel(k),
          outTaxable: round2(m.outTaxable),
          outCgst: round2(m.outCgst),
          outSgst: round2(m.outSgst),
          outIgst: round2(m.outIgst),
          inTaxable: round2(m.inTaxable),
          inCgst: round2(m.inCgst),
          inSgst: round2(m.inSgst),
          inIgst: round2(m.inIgst),
          net: round2(m.outCgst + m.outSgst + m.outIgst - m.inCgst - m.inSgst - m.inIgst),
        })),
      notes: ['Input GST covers purchase bills and expenses that carry GST. A negative net means more input credit than output tax.'],
    };
  },
};

// ---------------- Payments ----------------

const payments: ReportDef = {
  key: 'payments',
  group: 'payments',
  title: 'Company payments',
  description: 'All money received and paid: payments in and out, expenses, salaries and advances.',
  filters: ['dateRange', 'project', 'party', 'account'],
  defaultRange: 'month',
  needs: FINANCE,
  async run(ctx) {
    const rows = await txInRange(ctx, {
      ...COMPANY_MONEY,
      type: { in: [...MONEY_IN_TYPES, ...MONEY_OUT_TYPES] },
      ...(ctx.q.partyId ? { partyId: ctx.q.partyId } : {}),
      ...(ctx.q.accountId ? { accountId: ctx.q.accountId } : {}),
    });
    return {
      columns: [
        { key: 'date', label: 'Date', type: 'date' },
        { key: 'type', label: 'Type', type: 'text' },
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'party', label: 'Party / note', type: 'text' },
        { key: 'account', label: 'Account', type: 'text' },
        { key: 'mode', label: 'Mode', type: 'text' },
        { key: 'reference', label: 'Reference', type: 'text' },
        { key: 'moneyIn', label: 'Money in', type: 'money', total: true },
        { key: 'moneyOut', label: 'Money out', type: 'money', total: true },
      ],
      rows: rows.map((t) => {
        const isIn = MONEY_IN_TYPES.includes(t.type as TransactionKind);
        return {
          date: iso(t.date),
          type: entryLabel(t),
          project: t.project?.name ?? OFFICE,
          party: partyDisplayName(t) ?? t.notes,
          account: t.account?.name ?? null,
          mode: modeLabel(t.paymentMode),
          reference: t.reference,
          moneyIn: isIn ? money(t.total) : null,
          moneyOut: isIn ? null : money(t.total),
        };
      }),
      notes: ['Petty cash counts when it’s given to staff. What they spend from it is in their party statement and the expense reports.'],
    };
  },
};

const accountStatement: ReportDef = {
  key: 'account-statement',
  group: 'payments',
  title: 'Bank & cash statement',
  description: 'Movements on one bank or cash account with a running balance.',
  filters: ['dateRange', 'account'],
  required: ['account'],
  defaultRange: 'month',
  needs: COMPANY_FINANCE,
  async run(ctx) {
    const account = await ctx.prisma.account.findFirst({ where: { id: ctx.q.accountId, companyId: ctx.member.companyId, deletedAt: null } });
    if (!account) throw new BadRequestException({ message: 'Pick an account', errors: [{ path: 'accountId', message: 'Pick an account' }] });
    const start = dayDate(ctx.q.from);
    const scoped = ctx.member.projectFinanceOnly;
    const txWhere = { companyId: ctx.member.companyId, ...(scoped ? { projectId: { in: ctx.projectIds } } : {}), accountId: account.id, deletedAt: null, approvalStatus: 'approved' as const, type: { in: [...MONEY_IN_TYPES, ...MONEY_OUT_TYPES] } };
    const sign = (type: string) => (MONEY_IN_TYPES.includes(type as TransactionKind) ? 1 : -1);
    const [before, txs, transfersBefore, transfers] = await Promise.all([
      ctx.prisma.transaction.groupBy({ by: ['type'], where: { ...txWhere, date: { lt: start } }, _sum: { total: true } }),
      ctx.prisma.transaction.findMany({
        where: { ...txWhere, date: ctx.dateWhere },
        include: { party: { select: { name: true } }, project: { select: { name: true } }, items: LABEL_ITEMS },
        orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
      }),
      scoped ? [] : ctx.prisma.accountTransfer.findMany({ where: { companyId: ctx.member.companyId, deletedAt: null, date: { lt: start }, OR: [{ fromAccountId: account.id }, { toAccountId: account.id }] } }),
      scoped ? [] : ctx.prisma.accountTransfer.findMany({
        where: { companyId: ctx.member.companyId, deletedAt: null, date: ctx.dateWhere, OR: [{ fromAccountId: account.id }, { toAccountId: account.id }] },
        include: { fromAccount: { select: { name: true } }, toAccount: { select: { name: true } } },
      }),
    ]);
    let balance = scoped ? 0 : money(account.openingBalance);
    for (const b of before) balance += sign(b.type) * money(b._sum.total);
    for (const t of transfersBefore) balance += (t.toAccountId === account.id ? 1 : -1) * money(t.amount);
    balance = round2(balance);
    const opening = balance;

    const movements = [
      ...txs.map((t) => ({
        date: iso(t.date)!,
        at: t.createdAt.getTime(),
        description: `${entryLabel(t)}${partyDisplayName(t) ? ` · ${partyDisplayName(t)}` : t.notes ? ` · ${t.notes}` : ''}`,
        project: t.project?.name ?? OFFICE,
        reference: t.reference,
        amount: sign(t.type) * money(t.total),
      })),
      ...transfers.map((t) => ({
        date: iso(t.date)!,
        at: t.createdAt.getTime(),
        description: t.toAccountId === account.id ? `Transfer from ${t.fromAccount.name}` : `Transfer to ${t.toAccount.name}`,
        project: null,
        reference: t.reference,
        amount: (t.toAccountId === account.id ? 1 : -1) * money(t.amount),
      })),
    ].sort((a, b) => a.date.localeCompare(b.date) || a.at - b.at);

    const rows = [
      { date: ctx.q.from, description: 'Opening balance', project: null, reference: null, moneyIn: null, moneyOut: null, balance: opening },
      ...movements.map((m) => {
        balance = round2(balance + m.amount);
        return {
          date: m.date,
          description: m.description,
          project: m.project,
          reference: m.reference,
          moneyIn: m.amount > 0 ? m.amount : null,
          moneyOut: m.amount < 0 ? -m.amount : null,
          balance,
        };
      }),
    ];
    const totalIn = round2(movements.filter((m) => m.amount > 0).reduce((s, m) => s + m.amount, 0));
    const totalOut = round2(movements.filter((m) => m.amount < 0).reduce((s, m) => s - m.amount, 0));
    return {
      columns: [
        { key: 'date', label: 'Date', type: 'date' },
        { key: 'description', label: 'Description', type: 'text' },
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'reference', label: 'Reference', type: 'text' },
        { key: 'moneyIn', label: 'Money in', type: 'money' },
        { key: 'moneyOut', label: 'Money out', type: 'money' },
        { key: 'balance', label: 'Balance', type: 'money' },
      ],
      rows,
      totals: { date: null, description: 'Closing balance', project: null, reference: null, moneyIn: totalIn, moneyOut: totalOut, balance },
      notes: scoped ? ['Approved account movements on assigned projects only.'] : [`${account.name}${account.accountNumber ? ` · A/c ••${account.accountNumber.slice(-4)}` : ''}. Approved entries and transfers only.`],
    };
  },
};

const projectPayments: ReportDef = {
  key: 'project-payments',
  group: 'payments',
  title: 'Project-wise payment summary',
  description: 'Money in and out per project, split by type, with the net cash position.',
  filters: ['dateRange', 'project'],
  defaultRange: 'fy',
  needs: FINANCE,
  async run(ctx) {
    const [projects, sums] = await Promise.all([
      projectsInScope(ctx),
      ctx.prisma.transaction.groupBy({
        by: ['projectId', 'type', 'otherParty'],
        where: { ...ctx.txScope, ...COMPANY_MONEY, date: ctx.dateWhere, type: { in: [...MONEY_IN_TYPES, ...MONEY_OUT_TYPES] } },
        _sum: { total: true },
      }),
    ]);
    const get = (id: string | null, type: string) => round2(sums.filter((s) => s.projectId === id && costKind(s) === type).reduce((t, s) => t + money(s._sum.total), 0));
    const row = (id: string | null, name: string) => {
      const moneyIn = get(id, 'payment_in');
      const paid = get(id, 'payment_out');
      const expenses = get(id, 'expense');
      const salaries = round2(get(id, 'salary') + get(id, 'salary_advance'));
      return { project: name, moneyIn, paid, expenses, salaries, net: round2(moneyIn - paid - expenses - salaries) };
    };
    const rows = projects.map((p) => row(p.id, p.name));
    if (!ctx.q.projectId && sums.some((s) => s.projectId === null)) rows.push(row(null, OFFICE));
    return {
      columns: [
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'moneyIn', label: 'Received', type: 'money', total: true },
        { key: 'paid', label: 'Paid to parties', type: 'money', total: true },
        { key: 'expenses', label: 'Expenses', type: 'money', total: true },
        { key: 'salaries', label: 'Salaries & advances', type: 'money', total: true },
        { key: 'net', label: 'Net cash', type: 'money', total: true },
      ],
      rows,
      notes: [
        'Payments to Others (e.g. one-day workers) are under Expenses.',
        'Petty cash is under Paid to parties when it’s given; spending it isn’t counted again.',
      ],
    };
  },
};

const paymentRequests: ReportDef = {
  key: 'payment-requests',
  group: 'payments',
  title: 'Payment request report',
  description: 'Requests raised in the period: what each is for, whether it is approved, and whether it is paid.',
  filters: ['dateRange', 'project', 'party'],
  defaultRange: 'month',
  needs: COMPANY_FINANCE,
  async run(ctx) {
    const rows = await ctx.prisma.paymentRequest.findMany({
      where: {
        companyId: ctx.member.companyId,
        deletedAt: null,
        createdAt: { gte: ctx.dateWhere.gte, lt: new Date(ctx.dateWhere.lte.getTime() + 86_400_000) },
        ...(ctx.member.projectFinanceOnly ? { projectId: { in: ctx.projectIds } } : ctx.q.projectId ? { projectId: ctx.q.projectId } : { OR: [{ projectId: null }, { projectId: { in: ctx.projectIds } }] }),
        ...(ctx.q.partyId ? { partyId: ctx.q.partyId } : {}),
      },
      include: { project: { select: { name: true } }, party: { select: { name: true } } },
      orderBy: { createdAt: 'asc' },
    });
    const members = await ctx.prisma.companyMember.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.requestedById))] } },
      select: { id: true, user: { select: { name: true } } },
    });
    const name = new Map(members.map((m) => [m.id, m.user.name]));
    return {
      columns: [
        { key: 'number', label: 'Request no.', type: 'text' },
        { key: 'raised', label: 'Raised', type: 'date' },
        { key: 'kind', label: 'For', type: 'text' },
        { key: 'purpose', label: 'Details', type: 'text' },
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'party', label: 'Pay to', type: 'text' },
        { key: 'requestedBy', label: 'Raised by', type: 'text' },
        { key: 'neededBy', label: 'Due date', type: 'date' },
        { key: 'approval', label: 'Approval', type: 'text' },
        { key: 'settlement', label: 'Payment', type: 'text' },
        { key: 'paidOn', label: 'Paid on', type: 'date' },
        { key: 'amount', label: 'Amount', type: 'money', total: true },
      ],
      rows: rows.map((r) => ({
        number: r.number,
        raised: iso(r.createdAt),
        kind: PAYMENT_REQUEST_KIND_LABELS[r.kind as PaymentRequestKind],
        purpose: r.purpose,
        project: r.project?.name ?? OFFICE,
        party: partyDisplayName(r),
        requestedBy: name.get(r.requestedById) ?? null,
        neededBy: iso(r.neededBy),
        approval: REQUEST_APPROVAL_LABELS[requestApproval(r.status)],
        settlement: REQUEST_SETTLEMENT_LABELS[requestSettlement(r.status)],
        paidOn: iso(r.paidAt),
        amount: money(r.amount),
      })),
    };
  },
};

// ---------------- Purchase & expense ----------------

const expenseByProject: ReportDef = {
  key: 'expense-by-project',
  group: 'purchase',
  title: 'Expense by project',
  description: 'Purchase bills, site expenses and salaries per project, with each project’s share.',
  filters: ['dateRange', 'project'],
  defaultRange: 'fy',
  needs: FINANCE,
  async run(ctx) {
    const [projects, sums] = await Promise.all([
      projectsInScope(ctx),
      ctx.prisma.transaction.groupBy({
        by: ['projectId', 'type', 'otherParty'],
        where: { ...ctx.txScope, date: ctx.dateWhere, type: { in: [...COST_TYPES, 'payment_out'] } },
        _sum: { subtotal: true },
      }),
    ]);
    const byProject = new Map<string, { purchases: number; expenses: number; salaries: number }>();
    for (const s of sums) {
      const kind = costKind(s);
      // Payments to a party settle bills already counted.
      if (kind === 'payment_out') continue;
      const k = s.projectId ?? 'none';
      const v = byProject.get(k) ?? { purchases: 0, expenses: 0, salaries: 0 };
      const amt = money(s._sum.subtotal);
      if (kind === 'purchase') v.purchases += amt;
      else if (kind === 'expense') v.expenses += amt;
      else if (kind === 'salary') v.salaries += amt;
      // Returns, debit notes and write-offs.
      else v.purchases -= amt;
      byProject.set(k, v);
    }
    const grand = [...byProject.values()].reduce((s, v) => s + v.purchases + v.expenses + v.salaries, 0);
    const projectName = new Map(projects.map((p) => [p.id, p.name]));
    const rows = [...byProject.entries()]
      .map(([k, v]) => {
        const total = round2(v.purchases + v.expenses + v.salaries);
        return {
          project: k === 'none' ? 'Office' : projectName.get(k) ?? 'Removed project',
          purchases: round2(v.purchases),
          expenses: round2(v.expenses),
          salaries: round2(v.salaries),
          total,
          share: grand ? round2((total / grand) * 100) : 0,
        };
      })
      .sort((a, b) => b.total - a.total);
    return {
      columns: [
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'purchases', label: 'Purchase bills', type: 'money', total: true },
        { key: 'expenses', label: 'Expenses', type: 'money', total: true },
        { key: 'salaries', label: 'Salaries', type: 'money', total: true },
        { key: 'total', label: 'Total', type: 'money', total: true },
        { key: 'share', label: 'Share', type: 'percent' },
      ],
      rows,
      notes: ['Amounts are before GST (input GST is recoverable). Payments to Others count as expenses.'],
    };
  },
};

const budgetVsActual: ReportDef = {
  key: 'budget-vs-actual',
  group: 'purchase',
  title: 'Budget vs actual by project',
  description: 'Estimated budget against cost booked so far (bills, expenses and salaries).',
  filters: ['dateRange', 'project'],
  defaultRange: 'fy',
  needs: FINANCE,
  async run(ctx) {
    const [projects, sums] = await Promise.all([
      projectsInScope(ctx),
      ctx.prisma.transaction.groupBy({
        by: ['projectId', 'type', 'otherParty'],
        where: { ...ctx.txScope, date: ctx.dateWhere, type: { in: [...COST_TYPES, 'payment_out'] }, projectId: { not: null } },
        _sum: { subtotal: true },
      }),
    ]);
    const get = (id: string, type: string) => round2(sums.filter((s) => s.projectId === id && costKind(s) === type).reduce((t, s) => t + money(s._sum.subtotal), 0));
    return {
      columns: [
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'budget', label: 'Estimated budget', type: 'money', total: true },
        { key: 'purchases', label: 'Purchase bills', type: 'money', total: true },
        { key: 'expenses', label: 'Expenses', type: 'money', total: true },
        { key: 'salaries', label: 'Salaries', type: 'money', total: true },
        { key: 'actual', label: 'Actual cost', type: 'money', total: true },
        { key: 'variance', label: 'Budget left', type: 'money', total: true },
        { key: 'used', label: 'Budget used', type: 'percent' },
      ],
      rows: projects.map((p) => {
        const budget = money(p.estimatedBudget);
        const purchases = round2(get(p.id, 'purchase') - get(p.id, 'material_return') - get(p.id, 'debit_note') - get(p.id, 'write_off_payable'));
        const expenses = get(p.id, 'expense');
        const salaries = get(p.id, 'salary');
        const actual = round2(purchases + expenses + salaries);
        return {
          project: p.name,
          budget,
          purchases,
          expenses,
          salaries,
          actual,
          variance: round2(budget - actual),
          used: budget ? round2((actual / budget) * 100) : null,
        };
      }),
      notes: ['Cost is before GST. Payments to parties are not added again: they settle bills already counted. Payments to Others have no bill, so they count as expenses.'],
    };
  },
};

const purchaseRegister: ReportDef = {
  key: 'purchase-register',
  group: 'purchase',
  title: 'Purchase bill register',
  description: 'Every purchase bill with the vendor’s GSTIN, CGST, SGST and IGST.',
  filters: ['dateRange', 'project', 'party'],
  defaultRange: 'month',
  needs: FINANCE,
  async run(ctx) {
    const rows = await txInRange(ctx, { type: 'purchase', ...(ctx.q.partyId ? { partyId: ctx.q.partyId } : {}) });
    return {
      columns: [
        { key: 'date', label: 'Date', type: 'date' },
        { key: 'reference', label: 'Bill no.', type: 'text' },
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'party', label: 'Vendor', type: 'text' },
        { key: 'gstin', label: 'GSTIN', type: 'text' },
        { key: 'subtotal', label: 'Taxable value', type: 'money', total: true },
        { key: 'gstRate', label: 'GST %', type: 'number' },
        { key: 'cgst', label: 'CGST', type: 'money', total: true },
        { key: 'sgst', label: 'SGST', type: 'money', total: true },
        { key: 'igst', label: 'IGST', type: 'money', total: true },
        { key: 'total', label: 'Bill total', type: 'money', total: true },
      ],
      rows: rows.map((t) => ({
        date: iso(t.date),
        reference: t.reference,
        project: t.project?.name ?? OFFICE,
        party: t.party?.name ?? null,
        gstin: t.party?.gstin ?? null,
        subtotal: money(t.subtotal),
        gstRate: Number(t.gstRate),
        cgst: money(t.cgst),
        sgst: money(t.sgst),
        igst: money(t.igst),
        total: money(t.total),
      })),
    };
  },
};

// ---------------- Party balances ----------------

const partyStatement: ReportDef = {
  key: 'party-statement',
  group: 'parties',
  title: 'Party ledger / statement',
  description: 'One party’s bills, invoices and payments with a running balance.',
  filters: ['dateRange', 'party', 'project'],
  required: ['party'],
  defaultRange: 'fy',
  needs: FINANCE,
  async run(ctx) {
    const party = await ctx.prisma.party.findFirst({ where: { id: ctx.q.partyId, companyId: ctx.member.companyId }, include: { role: { select: { name: true } } } });
    if (!party) throw new BadRequestException({ message: 'Pick a party', errors: [{ path: 'partyId', message: 'Pick a party' }] });
    // AND: the scope has an OR of its own.
    const where = { ...ctx.txScope, AND: [touchesParty(party.id)] };
    const [before, txs] = await Promise.all([
      ctx.prisma.transaction.groupBy({ by: ['type', 'partyId', 'chargedToPartyId'], where: { ...where, date: { lt: ctx.dateWhere.gte } }, _sum: { total: true } }),
      ctx.prisma.transaction.findMany({ where: { ...where, date: ctx.dateWhere }, include: { project: { select: { name: true } }, items: LABEL_ITEMS }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] }),
    ]);
    let balance = round2(before.reduce((s, b) => s + effectOnParty(party.id, b, money(b._sum.total)), 0));
    let debit = 0;
    let credit = 0;
    const rows = [
      { date: ctx.q.from, type: 'Opening balance', project: null, reference: null, debit: null, credit: null, balance },
      ...txs
        .map((t) => ({ t, effect: effectOnParty(party.id, t, money(t.total)) }))
        .filter(({ effect }) => effect !== 0)
        .map(({ t, effect }) => {
          balance = round2(balance + effect);
          if (effect > 0) debit += effect;
          else credit -= effect;
          return {
            date: iso(t.date),
            type: entryLabel(t),
            project: t.project?.name ?? OFFICE,
            reference: t.reference,
            debit: effect > 0 ? effect : null,
            credit: effect < 0 ? -effect : null,
            balance,
          };
        }),
    ];
    return {
      columns: [
        { key: 'date', label: 'Date', type: 'date' },
        { key: 'type', label: 'Entry', type: 'text' },
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'reference', label: 'Reference', type: 'text' },
        { key: 'debit', label: 'Debit (they owe)', type: 'money' },
        { key: 'credit', label: 'Credit (we owe)', type: 'money' },
        { key: 'balance', label: 'Balance', type: 'money' },
      ],
      rows,
      totals: { date: null, type: 'Closing balance', project: null, reference: null, debit: round2(debit), credit: round2(credit), balance },
      notes: [
        `${party.name} (${partyTypeLabel(party)}). A positive balance means they owe you; negative means you owe them. Expenses paid on the spot don’t change the balance; what staff spend from their petty cash, or a party pays to another party, lowers it.`,
      ],
    };
  },
};

/** Receivables: charges are sales invoices and payments out (advances); payables: purchase bills and payments in. */
function ageingReport(kind: 'receivables' | 'payables'): ReportDef {
  const receivable = kind === 'receivables';
  return {
    key: `${kind}-ageing`,
    group: 'parties',
    title: receivable ? 'Receivables ageing' : 'Payables ageing',
    description: receivable
      ? 'What each party owes you, by how long it has been due (0–30, 31–60, 61–90, 90+ days).'
      : 'What you owe each party, by how long it has been due (0–30, 31–60, 61–90, 90+ days).',
    filters: ['asOf', 'project', 'party'],
    defaultRange: 'month',
    needs: FINANCE,
    async run(ctx) {
      const txs = await ctx.prisma.transaction.findMany({
        where: {
          ...ctx.txScope,
          AND: [ctx.q.partyId ? touchesParty(ctx.q.partyId) : { OR: [{ partyId: { not: null } }, { chargedToPartyId: { not: null } }] }],
          date: { lte: ctx.dateWhere.lte },
        },
        select: { partyId: true, chargedToPartyId: true, type: true, date: true, total: true },
        orderBy: { date: 'asc' },
      });
      const parties = await ctx.prisma.party.findMany({
        where: { id: { in: ctx.q.partyId ? [ctx.q.partyId] : [...new Set(txs.flatMap((t) => [t.partyId, t.chargedToPartyId]).filter((id) => id !== null))] } },
        select: { id: true, name: true, type: true, role: { select: { name: true } } },
        orderBy: { name: 'asc' },
      });
      const received = groupRows(txs, (t) => t.partyId);
      // What a party paid from petty cash, or straight to another party.
      const spent = groupRows(txs.filter((t) => t.chargedToPartyId !== t.partyId), (t) => t.chargedToPartyId);
      const rows = parties
        .map((p) => {
          const mine = [...(received.get(p.id) ?? []), ...(spent.get(p.id) ?? [])];
          const charges: { date: string; amount: number }[] = [];
          let paid = 0;
          for (const t of mine) {
            const effect = effectOnParty(p.id, t, money(t.total)) * (receivable ? 1 : -1);
            if (effect > 0) charges.push({ date: iso(t.date)!, amount: effect });
            else if (effect < 0) paid -= effect;
          }
          const aged = ageOutstanding(charges, paid, ctx.q.to);
          return { party: p.name, partyType: partyTypeLabel(p), ...aged };
        })
        .filter((r) => r.total > 0)
        .sort((a, b) => b.total - a.total);
      return {
        columns: [
          { key: 'party', label: 'Party', type: 'text' },
          { key: 'partyType', label: 'Type', type: 'text' },
          ...AGEING_BUCKETS.map((b) => ({ key: b.key, label: b.label, type: 'money' as const, total: true })),
          { key: 'total', label: receivable ? 'Total receivable' : 'Total payable', type: 'money', total: true },
        ],
        rows,
        notes: [
          `As of ${ctx.q.to}. Payments clear the oldest ${receivable ? 'invoices' : 'bills'} first; what's left is aged from its date.`,
          receivable
            ? 'Advances you paid to suppliers count as receivable until their bills arrive.'
            : 'Advances received from clients count as payable until you invoice them.',
        ],
      };
    },
  };
}

export const MONEY_REPORTS: ReportDef[] = [
  salesRegister,
  itemSales,
  projectSales,
  gstSummary,
  payments,
  accountStatement,
  projectPayments,
  paymentRequests,
  expenseByProject,
  budgetVsActual,
  purchaseRegister,
  partyStatement,
  ageingReport('receivables'),
  ageingReport('payables'),
];
