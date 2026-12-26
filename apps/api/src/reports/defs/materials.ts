import { MATERIAL_ENTRY_LABELS, round2, STOCK_IN_TYPES, type MaterialEntryType } from '@offsite/shared';
import { iso, money, type ReportContext, type ReportDef } from '../registry.js';

const PROJECT = [{ module: 'project' as const, action: 'view' as const }];
const FINANCE = [{ module: 'finance' as const, action: 'view' as const }];
const r3 = (n: number) => Math.round(n * 1000) / 1000;

async function projectNames(ctx: ReportContext) {
  const rows = await ctx.prisma.project.findMany({ where: { id: { in: ctx.projectIds } }, select: { id: true, name: true } });
  return new Map(rows.map((p) => [p.id, p.name]));
}

/** Entry lines on the projects in scope, with their entry and material. */
function entryLines(ctx: ReportContext, entry: Record<string, unknown> = {}) {
  return ctx.prisma.materialEntryLine.findMany({
    where: { entry: { companyId: ctx.member.companyId, projectId: { in: ctx.projectIds }, deletedAt: null, ...entry } },
    include: { entry: true, material: { select: { id: true, name: true, unit: true, category: { select: { name: true } } } } },
    orderBy: [{ entry: { date: 'asc' } }, { entry: { createdAt: 'asc' } }, { sort: 'asc' }],
  });
}

interface Totals {
  project: string;
  material: string;
  category: string;
  unit: string;
  received: number;
  used: number;
  wastage: number;
  transferOut: number;
  returned: number;
  sold: number;
  stock: number;
}

/** Per project and material: in and out totals from entry lines. */
function totalsByMaterial(lines: Awaited<ReturnType<typeof entryLines>>, names: Map<string, string>) {
  const map = new Map<string, Totals>();
  for (const l of lines) {
    const key = `${l.entry.projectId}:${l.materialId}`;
    const t = map.get(key) ?? {
      project: names.get(l.entry.projectId) ?? '',
      material: l.material.name,
      category: l.material.category?.name ?? 'Uncategorised',
      unit: l.material.unit,
      received: 0,
      used: 0,
      wastage: 0,
      transferOut: 0,
      returned: 0,
      sold: 0,
      stock: 0,
    };
    const q = Number(l.quantity) - Number(l.defectQty);
    const type = l.entry.type as MaterialEntryType;
    if (STOCK_IN_TYPES.includes(type)) t.received = r3(t.received + q);
    else if (type === 'used') t.used = r3(t.used + q);
    else if (type === 'wastage') t.wastage = r3(t.wastage + q);
    else if (type === 'transfer_out') t.transferOut = r3(t.transferOut + q);
    else if (type === 'returned') t.returned = r3(t.returned + q);
    else if (type === 'sold') t.sold = r3(t.sold + q);
    t.stock = r3(t.received - t.used - t.wastage - t.transferOut - t.returned - t.sold);
    map.set(key, t);
  }
  return [...map.values()].sort((a, b) => a.project.localeCompare(b.project) || a.category.localeCompare(b.category) || a.material.localeCompare(b.material));
}

const requestItems: ReportDef = {
  key: 'material-request-items',
  group: 'materials',
  title: 'Material request item report',
  description: 'Every material requested, with its status and how much has been received.',
  filters: ['dateRange', 'project'],
  defaultRange: 'month',
  needs: PROJECT,
  async run(ctx) {
    const [names, lines] = await Promise.all([
      projectNames(ctx),
      ctx.prisma.materialRequestLine.findMany({
        where: { request: { companyId: ctx.member.companyId, projectId: { in: ctx.projectIds }, deletedAt: null, date: ctx.dateWhere } },
        include: { request: true, material: { select: { name: true, unit: true } } },
        orderBy: [{ request: { date: 'asc' } }, { sort: 'asc' }],
      }),
    ]);
    const received = await ctx.prisma.materialEntryLine.groupBy({
      by: ['requestLineId'],
      where: { requestLineId: { in: lines.map((l) => l.id) }, entry: { deletedAt: null, type: 'received' } },
      _sum: { quantity: true },
    });
    const got = new Map(received.map((r) => [r.requestLineId, Number(r._sum.quantity ?? 0)]));
    const STATUS = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected' } as const;
    return {
      columns: [
        { key: 'date', label: 'Date', type: 'date' },
        { key: 'number', label: 'Request no.', type: 'text' },
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'material', label: 'Material', type: 'text' },
        { key: 'unit', label: 'Unit', type: 'text' },
        { key: 'requested', label: 'Requested', type: 'number' },
        { key: 'received', label: 'Received', type: 'number' },
        { key: 'pending', label: 'Yet to receive', type: 'number' },
        { key: 'status', label: 'Status', type: 'text' },
      ],
      rows: lines.map((l) => {
        const rec = got.get(l.id) ?? 0;
        const approved = l.request.status === 'approved';
        return {
          date: iso(l.request.date),
          number: l.request.number,
          project: names.get(l.request.projectId) ?? '',
          material: l.material.name,
          unit: l.material.unit,
          requested: Number(l.quantity),
          received: rec,
          pending: approved ? Math.max(0, r3(Number(l.quantity) - rec)) : null,
          status: approved && l.orderedAt && rec < Number(l.quantity) ? 'Ordered' : STATUS[l.request.status],
        };
      }),
    };
  },
};

const receivedUsed: ReportDef = {
  key: 'material-received-used',
  group: 'materials',
  title: 'Material received & used report',
  description: 'How much of each material was received and used in the period, per project.',
  filters: ['dateRange', 'project'],
  defaultRange: 'month',
  needs: PROJECT,
  async run(ctx) {
    const [names, lines] = await Promise.all([projectNames(ctx), entryLines(ctx, { date: ctx.dateWhere })]);
    return {
      columns: [
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'material', label: 'Material', type: 'text' },
        { key: 'unit', label: 'Unit', type: 'text' },
        { key: 'received', label: 'Received', type: 'number' },
        { key: 'used', label: 'Used', type: 'number' },
        { key: 'wastage', label: 'Wastage', type: 'number' },
      ],
      rows: totalsByMaterial(lines, names)
        .filter((t) => t.received || t.used || t.wastage)
        .map((t) => ({ project: t.project, material: t.material, unit: t.unit, received: t.received, used: t.used, wastage: t.wastage })),
      notes: ['Received includes transfers in from other projects (defective quantity not counted).'],
    };
  },
};

const stockReport: ReportDef = {
  key: 'material-stock',
  group: 'materials',
  title: 'Material stock report',
  description: 'Stock of every material on each project as of a date.',
  filters: ['asOf', 'project'],
  needs: PROJECT,
  async run(ctx) {
    const [names, lines] = await Promise.all([projectNames(ctx), entryLines(ctx, { date: { lte: ctx.dateWhere.lte } })]);
    return {
      columns: [
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'category', label: 'Category', type: 'text' },
        { key: 'material', label: 'Material', type: 'text' },
        { key: 'unit', label: 'Unit', type: 'text' },
        { key: 'received', label: 'Received', type: 'number' },
        { key: 'used', label: 'Used', type: 'number' },
        { key: 'wastage', label: 'Wastage', type: 'number' },
        { key: 'transferOut', label: 'Transferred out', type: 'number' },
        { key: 'returned', label: 'Returned', type: 'number' },
        { key: 'sold', label: 'Sold', type: 'number' },
        { key: 'stock', label: 'In stock', type: 'number' },
      ],
      rows: totalsByMaterial(lines, names).map((t) => ({ ...t })),
    };
  },
};

const unbilled: ReportDef = {
  key: 'material-unbilled',
  group: 'materials',
  title: 'Unbilled item report',
  description: 'Material received from vendors that is not on a purchase bill yet.',
  filters: ['project', 'party'],
  needs: PROJECT,
  async run(ctx) {
    const [names, lines] = await Promise.all([
      projectNames(ctx),
      entryLines(ctx, { type: 'received', billId: null, ...(ctx.q.partyId ? { partyId: ctx.q.partyId } : {}) }),
    ]);
    const open = lines.filter((l) => !l.billedById);
    const parties = new Map(
      (
        await ctx.prisma.party.findMany({ where: { id: { in: [...new Set(open.map((l) => l.entry.partyId).filter(Boolean))] as string[] } }, select: { id: true, name: true } })
      ).map((p) => [p.id, p.name]),
    );
    return {
      columns: [
        { key: 'date', label: 'Date', type: 'date' },
        { key: 'grn', label: 'GRN no.', type: 'text' },
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'party', label: 'Vendor', type: 'text' },
        { key: 'material', label: 'Material', type: 'text' },
        { key: 'unit', label: 'Unit', type: 'text' },
        { key: 'quantity', label: 'Quantity', type: 'number' },
        { key: 'challan', label: 'Delivery challan', type: 'text' },
      ],
      rows: open.map((l) => ({
        date: iso(l.entry.date),
        grn: l.entry.number,
        project: names.get(l.entry.projectId) ?? '',
        party: l.entry.partyId ? parties.get(l.entry.partyId) ?? null : null,
        material: l.material.name,
        unit: l.material.unit,
        quantity: Number(l.quantity),
        challan: l.entry.deliveryChallan,
      })),
    };
  },
};

const purchaseItems: ReportDef = {
  key: 'material-purchase-items',
  group: 'materials',
  title: 'Material purchase item report',
  description: 'Every material on approved purchase bills, with rate, GST and amount.',
  filters: ['dateRange', 'project', 'party'],
  defaultRange: 'month',
  needs: FINANCE,
  async run(ctx) {
    const items = await ctx.prisma.transactionItem.findMany({
      where: {
        materialId: { not: null },
        transaction: {
          companyId: ctx.member.companyId,
          projectId: { in: ctx.projectIds },
          type: 'purchase',
          deletedAt: null,
          approvalStatus: 'approved',
          date: ctx.dateWhere,
          ...(ctx.q.partyId ? { partyId: ctx.q.partyId } : {}),
        },
      },
      include: { transaction: { include: { party: { select: { name: true } }, project: { select: { name: true } } } } },
      orderBy: [{ transaction: { date: 'asc' } }, { sort: 'asc' }],
    });
    return {
      columns: [
        { key: 'date', label: 'Date', type: 'date' },
        { key: 'bill', label: 'Bill no.', type: 'text' },
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'party', label: 'Vendor', type: 'text' },
        { key: 'material', label: 'Material', type: 'text' },
        { key: 'quantity', label: 'Quantity', type: 'number' },
        { key: 'unit', label: 'Unit', type: 'text' },
        { key: 'rate', label: 'Rate', type: 'money' },
        { key: 'taxable', label: 'Taxable value', type: 'money', total: true },
        { key: 'gstRate', label: 'GST %', type: 'number' },
        { key: 'gst', label: 'GST', type: 'money', total: true },
        { key: 'amount', label: 'Amount', type: 'money', total: true },
      ],
      rows: items.map((i) => {
        const taxable = money(i.amount);
        const gst = round2((taxable * Number(i.gstRate)) / 100);
        return {
          date: iso(i.transaction.date),
          bill: i.transaction.reference,
          project: i.transaction.project?.name ?? '',
          party: i.transaction.party?.name ?? null,
          material: i.description,
          quantity: Number(i.quantity),
          unit: i.unit,
          rate: money(i.rate),
          taxable,
          gstRate: Number(i.gstRate),
          gst,
          amount: round2(taxable + gst),
        };
      }),
    };
  },
};

const stockMovement: ReportDef = {
  key: 'material-stock-movement',
  group: 'materials',
  title: 'Material stock movement report',
  description: 'Every receipt, use, wastage, transfer and return in the period, in date order.',
  filters: ['dateRange', 'project'],
  defaultRange: 'month',
  needs: PROJECT,
  async run(ctx) {
    const [names, lines] = await Promise.all([projectNames(ctx), entryLines(ctx, { date: ctx.dateWhere })]);
    const entries = lines.map((l) => l.entry);
    const ids = (k: 'partyId' | 'toProjectId' | 'taskId') => [...new Set(entries.map((e) => e[k]).filter(Boolean))] as string[];
    const [parties, projects, tasks] = await Promise.all([
      ctx.prisma.party.findMany({ where: { id: { in: ids('partyId') } }, select: { id: true, name: true } }),
      ctx.prisma.project.findMany({ where: { id: { in: ids('toProjectId') } }, select: { id: true, name: true } }),
      ctx.prisma.task.findMany({ where: { id: { in: ids('taskId') } }, select: { id: true, name: true } }),
    ]);
    const nm = new Map([...parties, ...projects, ...tasks].map((x) => [x.id, x.name]));
    return {
      columns: [
        { key: 'date', label: 'Date', type: 'date' },
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'type', label: 'Entry', type: 'text' },
        { key: 'number', label: 'No.', type: 'text' },
        { key: 'material', label: 'Material', type: 'text' },
        { key: 'unit', label: 'Unit', type: 'text' },
        { key: 'in', label: 'In', type: 'number' },
        { key: 'out', label: 'Out', type: 'number' },
        { key: 'details', label: 'Party / task / project', type: 'text' },
      ],
      rows: lines.map((l) => {
        const type = l.entry.type as MaterialEntryType;
        const q = Number(l.quantity) - Number(l.defectQty);
        const inward = STOCK_IN_TYPES.includes(type);
        const ref = l.entry.partyId ?? l.entry.toProjectId ?? l.entry.taskId;
        return {
          date: iso(l.entry.date),
          project: names.get(l.entry.projectId) ?? '',
          type: MATERIAL_ENTRY_LABELS[type],
          number: l.entry.number,
          material: l.material.name,
          unit: l.material.unit,
          in: inward ? q : null,
          out: inward ? null : q,
          details: ref ? nm.get(ref) ?? null : l.entry.equipment,
        };
      }),
    };
  },
};

const orderPlanner: ReportDef = {
  key: 'material-order-planner',
  group: 'materials',
  title: 'Material order planner',
  description: 'Estimated against requested, received, used and in stock, with what is still to order.',
  filters: ['project'],
  needs: PROJECT,
  async run(ctx) {
    const [names, estimates, requestLines, lines] = await Promise.all([
      projectNames(ctx),
      ctx.prisma.projectMaterial.findMany({
        where: { projectId: { in: ctx.projectIds }, material: { deletedAt: null } },
        include: { material: { select: { id: true, name: true, unit: true, category: { select: { name: true } } } } },
      }),
      ctx.prisma.materialRequestLine.findMany({
        where: { request: { companyId: ctx.member.companyId, projectId: { in: ctx.projectIds }, deletedAt: null, status: { not: 'rejected' } } },
        select: { materialId: true, quantity: true, request: { select: { projectId: true, status: true } } },
      }),
      entryLines(ctx),
    ]);
    const totals = new Map(totalsByMaterial(lines, names).map((t) => [`${t.project}:${t.material}`, t]));
    const req = new Map<string, { requested: number; approved: number }>();
    for (const l of requestLines) {
      const k = `${l.request.projectId}:${l.materialId}`;
      const v = req.get(k) ?? { requested: 0, approved: 0 };
      v.requested = r3(v.requested + Number(l.quantity));
      if (l.request.status === 'approved') v.approved = r3(v.approved + Number(l.quantity));
      req.set(k, v);
    }
    const rows = estimates
      .map((e) => {
        const project = names.get(e.projectId) ?? '';
        const t = totals.get(`${project}:${e.material.name}`);
        const r = req.get(`${e.projectId}:${e.materialId}`) ?? { requested: 0, approved: 0 };
        const estimated = Number(e.estimatedQty);
        const received = t?.received ?? 0;
        return {
          project,
          category: e.material.category?.name ?? 'Uncategorised',
          material: e.material.name,
          unit: e.material.unit,
          estimated,
          requested: r.requested,
          approved: r.approved,
          received,
          used: t?.used ?? 0,
          stock: t?.stock ?? 0,
          toOrder: Math.max(0, r3(estimated - received)),
        };
      })
      .sort((a, b) => a.project.localeCompare(b.project) || a.category.localeCompare(b.category) || a.material.localeCompare(b.material));
    return {
      columns: [
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'category', label: 'Category', type: 'text' },
        { key: 'material', label: 'Material', type: 'text' },
        { key: 'unit', label: 'Unit', type: 'text' },
        { key: 'estimated', label: 'Estimated', type: 'number' },
        { key: 'requested', label: 'Requested', type: 'number' },
        { key: 'approved', label: 'Approved', type: 'number' },
        { key: 'received', label: 'Received', type: 'number' },
        { key: 'used', label: 'Used', type: 'number' },
        { key: 'stock', label: 'In stock', type: 'number' },
        { key: 'toOrder', label: 'Still to order', type: 'number' },
      ],
      rows,
      notes: ['Still to order = estimated − received. Requests that were rejected are not counted.'],
    };
  },
};

export const MATERIAL_REPORTS: ReportDef[] = [requestItems, receivedUsed, stockReport, unbilled, purchaseItems, stockMovement, orderPlanner];
