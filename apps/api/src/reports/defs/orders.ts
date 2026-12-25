/** Purchase order, work order and equipment reports. */
import { mileage, round2 } from '@offsite/shared';
import { iso, money, type ReportDef } from '../registry.js';
import { billedByOrderLine, receivedByOrderLine } from '../../materials/queries.js';

const state = (o: { status: string; approvalStatus: string }) =>
  o.status !== 'open' ? (o.status === 'closed' ? 'Closed' : 'Cancelled') : o.approvalStatus === 'approved' ? 'Open' : o.approvalStatus === 'pending' ? 'Waiting for approval' : 'Rejected';

const purchaseOrders: ReportDef = {
  key: 'purchase-orders',
  group: 'purchase',
  title: 'Purchase order status',
  description: 'Each ordered item with what was received and billed against it, and what is still to come.',
  filters: ['dateRange', 'project', 'party'],
  defaultRange: 'fy',
  needs: [{ module: 'purchasing', action: 'view' }, { module: 'finance', action: 'view' }],
  async run(ctx) {
    const lines = await ctx.prisma.purchaseOrderLine.findMany({
      where: { order: { projectId: { in: ctx.projectIds }, date: ctx.dateWhere, ...(ctx.q.partyId ? { vendorId: ctx.q.partyId } : {}) } },
      include: { material: { select: { name: true, unit: true } }, order: { include: { vendor: { select: { name: true } }, project: { select: { name: true } } } } },
      orderBy: [{ order: { date: 'asc' } }, { order: { createdAt: 'asc' } }, { sort: 'asc' }],
    });
    const ids = lines.map((l) => l.id);
    const [received, billed] = await Promise.all([receivedByOrderLine(ctx.prisma, ids), billedByOrderLine(ctx.prisma, ids)]);
    return {
      columns: [
        { key: 'number', label: 'Order', type: 'text' },
        { key: 'date', label: 'Date', type: 'date' },
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'vendor', label: 'Vendor', type: 'text' },
        { key: 'material', label: 'Material', type: 'text' },
        { key: 'unit', label: 'Unit', type: 'text' },
        { key: 'ordered', label: 'Ordered', type: 'number' },
        { key: 'received', label: 'Received', type: 'number' },
        { key: 'pending', label: 'To come', type: 'number' },
        { key: 'billed', label: 'Billed', type: 'number' },
        { key: 'rate', label: 'Rate', type: 'money' },
        { key: 'amount', label: 'Amount (before GST)', type: 'money', total: true },
        { key: 'delivery', label: 'Delivery by', type: 'date' },
        { key: 'status', label: 'Status', type: 'text' },
      ],
      rows: lines.map((l) => {
        const got = received.get(l.id) ?? 0;
        const open = l.order.status === 'open' && l.order.approvalStatus !== 'rejected';
        return {
          number: l.order.number,
          date: iso(l.order.date),
          project: l.order.project.name,
          vendor: l.order.vendor.name,
          material: l.material.name,
          unit: l.material.unit,
          ordered: Number(l.quantity),
          received: got,
          pending: open ? Math.max(0, Math.round((Number(l.quantity) - got) * 1000) / 1000) : 0,
          billed: billed.get(l.id) ?? 0,
          rate: money(l.rate),
          amount: money(l.amount),
          delivery: iso(l.order.deliveryDate),
          status: state(l.order),
        };
      }),
    };
  },
};

const workOrders: ReportDef = {
  key: 'work-orders',
  group: 'purchase',
  title: 'Subcontract status',
  description: 'Work orders with their value, work measured, billed, paid, retention held and what is still payable.',
  filters: ['dateRange', 'project', 'party'],
  defaultRange: 'fy',
  needs: [{ module: 'subcontracts', action: 'view' }, { module: 'finance', action: 'view' }],
  async run(ctx) {
    const orders = await ctx.prisma.workOrder.findMany({
      where: { projectId: { in: ctx.projectIds }, date: ctx.dateWhere, ...(ctx.q.partyId ? { partyId: ctx.q.partyId } : {}) },
      include: {
        party: { select: { name: true } },
        project: { select: { name: true } },
        items: { select: { rate: true, measurements: { select: { quantity: true } } } },
        bills: { where: { deletedAt: null, approvalStatus: 'approved' }, select: { subtotal: true, total: true, retention: true, retentionReleasedAt: true, settledBy: { where: { payment: { deletedAt: null, approvalStatus: 'approved' } }, select: { amount: true } } } },
      },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    });
    return {
      columns: [
        { key: 'number', label: 'Order', type: 'text' },
        { key: 'date', label: 'Date', type: 'date' },
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'party', label: 'Subcontractor', type: 'text' },
        { key: 'title', label: 'Work', type: 'text' },
        { key: 'value', label: 'Order value', type: 'money', total: true },
        { key: 'done', label: 'Work done', type: 'money', total: true },
        { key: 'billed', label: 'Billed', type: 'money', total: true },
        { key: 'unbilled', label: 'Done, not billed', type: 'money', total: true },
        { key: 'billTotal', label: 'Billed with GST', type: 'money', total: true },
        { key: 'paid', label: 'Paid', type: 'money', total: true },
        { key: 'retention', label: 'Retention held', type: 'money', total: true },
        { key: 'payable', label: 'Payable now', type: 'money', total: true },
        { key: 'status', label: 'Status', type: 'text' },
      ],
      rows: orders.map((o) => {
        const done = round2(o.items.reduce((s, i) => s + round2(i.measurements.reduce((q, m) => q + Number(m.quantity), 0) * Number(i.rate)), 0));
        const sum = (f: (b: (typeof o.bills)[number]) => number) => round2(o.bills.reduce((s, b) => s + f(b), 0));
        const billed = sum((b) => Number(b.subtotal));
        const billTotal = sum((b) => Number(b.total));
        const paid = sum((b) => b.settledBy.reduce((s, x) => s + Number(x.amount), 0));
        const retention = sum((b) => (b.retentionReleasedAt ? 0 : Number(b.retention)));
        return { number: o.number, date: iso(o.date), project: o.project.name, party: o.party.name, title: o.title, value: money(o.value), done, billed, unbilled: round2(done - billed), billTotal, paid, retention, payable: round2(billTotal - paid - retention), status: state(o) };
      }),
      notes: ['Order value, work done and billed are before GST. Bills count once approved. Paid includes debit notes and write-offs set against the bills.'],
    };
  },
};

const equipmentUsage: ReportDef = {
  key: 'equipment-usage',
  group: 'materials',
  title: 'Equipment usage',
  description: 'What each machine ran, stood idle and burnt on each project, against its expected mileage.',
  filters: ['dateRange', 'project'],
  defaultRange: 'month',
  needs: [{ module: 'equipment', action: 'view' }],
  async run(ctx) {
    const where = { projectId: { in: ctx.projectIds }, date: ctx.dateWhere };
    const [readings, fuel] = await Promise.all([
      ctx.prisma.equipmentReading.groupBy({ by: ['equipmentId', 'projectId'], where, _sum: { quantity: true, idleHours: true }, _count: { _all: true } }),
      ctx.prisma.materialEntryLine.findMany({ where: { entry: { ...where, type: 'used', deletedAt: null, equipmentId: { not: null } } }, select: { quantity: true, materialId: true, entry: { select: { equipmentId: true, projectId: true } } } }),
    ]);
    const key = (e: string, p: string) => `${e}:${p}`;
    const seen = new Map([...readings.map((r) => [r.equipmentId, r.projectId] as const), ...fuel.map((f) => [f.entry.equipmentId!, f.entry.projectId] as const)].map(([e, p]) => [key(e, p), { e, p }]));
    const [machines, projects] = await Promise.all([
      ctx.prisma.equipment.findMany({ where: { id: { in: [...seen.values()].map((s) => s.e) } }, include: { fuel: { select: { unit: true } } } }),
      ctx.prisma.project.findMany({ where: { id: { in: ctx.projectIds } }, select: { id: true, name: true } }),
    ]);
    const projectName = new Map(projects.map((p) => [p.id, p.name]));
    const rows = [...seen.values()].map(({ e, p }) => {
      const m = machines.find((x) => x.id === e)!;
      const r = readings.find((x) => x.equipmentId === e && x.projectId === p);
      const run = Number(r?._sum.quantity ?? 0);
      const burnt = round2(fuel.filter((f) => f.entry.equipmentId === e && f.entry.projectId === p && f.materialId === m.fuelMaterialId).reduce((s, f) => s + Number(f.quantity), 0));
      return {
        equipment: m.name, code: m.code, project: projectName.get(p) ?? '', readings: r?._count._all ?? 0, run, unit: m.unit, idle: Number(r?._sum.idleHours ?? 0), fuel: burnt, fuelUnit: m.fuel?.unit ?? null,
        mileage: mileage(run, burnt), expected: m.expectedMileage === null ? null : Number(m.expectedMileage),
      };
    });
    return {
      columns: [
        { key: 'equipment', label: 'Equipment', type: 'text' },
        { key: 'code', label: 'Number', type: 'text' },
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'readings', label: 'Entries', type: 'number', total: true },
        { key: 'run', label: 'Run', type: 'number' },
        { key: 'unit', label: 'Unit', type: 'text' },
        { key: 'idle', label: 'Idle hours', type: 'number', total: true },
        { key: 'fuel', label: 'Fuel used', type: 'number' },
        { key: 'fuelUnit', label: 'Fuel unit', type: 'text' },
        { key: 'mileage', label: 'Run per unit of fuel', type: 'number' },
        { key: 'expected', label: 'Expected', type: 'number' },
      ],
      rows: rows.sort((a, b) => a.equipment.localeCompare(b.equipment) || a.project.localeCompare(b.project)),
      notes: ['Fuel is what was issued to the machine from the project’s stock.'],
    };
  },
};

export const ORDER_REPORTS: ReportDef[] = [purchaseOrders, workOrders, equipmentUsage];
