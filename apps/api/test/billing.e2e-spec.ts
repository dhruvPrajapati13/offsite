import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, day, type World } from './world.js';

/** Client billing: RA and milestone bills, limits, IGST, proformas, retention, receipts, and the figures against the ledger. */
describe('Client billing (e2e)', () => {
  let w: World;
  let boqs: string;

  beforeAll(async () => {
    w = await createWorld('Billing');
    boqs = `${w.p}/boqs`;
  });
  afterAll(() => w.app.close());

  /** An agreed BOQ of 100 sqm at ₹1,000, GST 18%, with `done` sqm measured. */
  async function agreed(done = 100, extra: { boq?: object; base?: string; milestones?: object[] } = {}) {
    const base = extra.base ?? boqs;
    const { id } = await w.made(base, { title: 'Works', date: day(-20), clientId: w.clientId, ...extra.boq });
    const { id: itemId } = await w.made(`${base}/${id}/items`, { name: 'Flooring', unit: 'sqm', quantity: 100, unitCost: 800, saleRate: 1000, gstRate: 18, hsn: '9954' });
    for (const m of extra.milestones ?? []) await w.made(`${base}/${id}/milestones`, m);
    await w.admin.post(`${base}/${id}/agree`).expect(200);
    if (done) await w.made(`${base}/${id}/items/${itemId}/measurements`, { date: day(-10), quantity: done });
    const url = `${base}/${id}`;
    const ra = (quantity: number, more: object = {}) => ({ kind: 'ra', date: day(), clientId: w.clientId, lines: [{ boqItemId: itemId, quantity }], ...more });
    const read = async () => (await w.admin.get(url).expect(200)).body;
    return { id, itemId, url, ra, read };
  }

  it('bills running quantities: previous, this bill and cumulative, with retention and deductions', async () => {
    const b = await agreed(60);
    const first = await w.made(`${b.url}/invoices`, b.ra(20, { retentionPct: 5, deduction: 500, deductionNote: 'TDS' }));
    expect(first).toMatchObject({ number: 'INV-1', kind: 'ra', approvalStatus: 'approved' });
    expect(first.totals).toMatchObject({ subtotal: 20000, cgst: 1800, sgst: 1800, igst: 0, deduction: 500, total: 23100, retention: 1000, dueNow: 22100 });
    const second = await w.made(`${b.url}/invoices`, b.ra(40));
    expect(second.lines[0]).toMatchObject({ previousQty: 20, quantity: 40, cumulativeQty: 60, boqQty: 100 });
    expect((await b.read()).totals).toMatchObject({ workDone: 60000, billed: 60000, unbilled: 0 });
    // An ordinary sales invoice in the ledger, changed only from the BOQ.
    const tx = (await w.admin.get(`${w.p}/transactions/${first.id}`).expect(200)).body;
    expect(tx).toMatchObject({ type: 'sales_invoice', total: 23100, boqId: b.id });
    await w.admin.patch(`${w.p}/transactions/${first.id}`, { type: 'sales_invoice', date: day(), partyId: w.clientId, items: [{ description: 'x', quantity: 1, rate: 1 }] }).expect(400);
  });

  it('never bills beyond the work done or the BOQ', async () => {
    const b = await agreed(50);
    await w.admin.post(`${b.url}/invoices`, b.ra(51)).expect(400);
    await w.made(`${b.url}/items/${b.itemId}/measurements`, { date: day(), quantity: 70 });
    await w.admin.post(`${b.url}/invoices`, b.ra(101)).expect(400);
    const inv = await w.made(`${b.url}/invoices`, b.ra(100));
    await w.admin.post(`${b.url}/invoices`, b.ra(0.001)).expect(400);
    // Measurements behind a bill stay; the quantity can't be revised below it either.
    const [m] = (await w.admin.get(`${b.url}/items/${b.itemId}/measurements`).expect(200)).body;
    await w.admin.del(`${b.url}/items/${b.itemId}/measurements/${m.id}`).expect(400);
    await w.admin.post(`${b.url}/revise`).expect(200);
    const edit = { name: 'Flooring', unit: 'sqm', quantity: 90, unitCost: 800, saleRate: 1000, gstRate: 18 };
    await w.admin.patch(`${b.url}/items/${b.itemId}`, edit).expect(400);
    await w.admin.patch(`${b.url}/items/${b.itemId}`, { ...edit, quantity: 120, saleRate: 1100 }).expect(400);
    await w.admin.patch(`${b.url}/items/${b.itemId}`, { ...edit, quantity: 120 }).expect(200);
    await w.admin.post(`${b.url}/invoices`, b.ra(5)).expect(400);
    await w.admin.post(`${b.url}/agree`).expect(200);
    // Lowering a bill leaves the rest to bill again; deleting it frees everything.
    await w.admin.patch(`${b.url}/invoices/${inv.id}`, b.ra(10)).expect(200);
    expect((await b.read()).items[0].billedQty).toBe(10);
    await w.admin.del(`${b.url}/invoices/${inv.id}`).expect(204);
    expect((await b.read()).totals.billed).toBe(0);
  });

  it('lets only one of two bills for the same work through when sent together', async () => {
    const b = await agreed(100);
    const results = await Promise.all([1, 2, 3].map(() => w.admin.post(`${b.url}/invoices`, b.ra(60))));
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([201, 400, 400]);
    expect((await b.read()).items[0].billedQty).toBe(60);
  });

  it('bills each milestone once', async () => {
    const b = await agreed(0, { milestones: [{ name: 'Advance', pct: 40, gstRate: 18 }, { name: 'Roof', amount: 60000, gstRate: 18 }] });
    const [advance, roof] = (await b.read()).milestones;
    const bill = (ids: string[]) => ({ kind: 'milestone', date: day(), clientId: w.clientId, milestoneIds: ids });
    const inv = await w.made(`${b.url}/invoices`, bill([advance.id]));
    expect(inv.totals).toMatchObject({ subtotal: 40000, total: 47200 });
    await w.admin.post(`${b.url}/invoices`, bill([advance.id, roof.id])).expect(400);
    await w.admin.del(`${b.url}/milestones/${advance.id}`).expect(400);
    await w.made(`${b.url}/invoices`, bill([roof.id]));
    // The BOQ is billed in full.
    await w.made(`${b.url}/items/${b.itemId}/measurements`, { date: day(), quantity: 10 });
    await w.admin.post(`${b.url}/invoices`, b.ra(10)).expect(400);
  });

  it('charges IGST when the client is in another state, unless told otherwise', async () => {
    await w.prisma.company.update({ where: { id: w.owner.companyId }, data: { gstin: '27AABCU9603R1ZM' } });
    await w.prisma.party.update({ where: { id: w.clientId }, data: { gstin: '29AABCU9603R1ZK' } });
    try {
      const b = await agreed(100);
      expect((await b.read()).interState).toBe(true);
      const igst = await w.made(`${b.url}/invoices`, b.ra(10));
      expect(igst.totals).toMatchObject({ cgst: 0, sgst: 0, igst: 1800, total: 11800 });
      const local = await w.made(`${b.url}/invoices`, b.ra(10, { interState: false }));
      expect(local.totals).toMatchObject({ cgst: 900, sgst: 900, igst: 0 });
      // The same rule on an ordinary invoice, and in the GST summary.
      const plain = await w.made(`${w.p}/transactions`, { type: 'sales_invoice', date: day(), partyId: w.clientId, gstRate: 40, items: [{ description: 'Extra', quantity: 1, rate: 100 }] });
      expect(plain).toMatchObject({ igst: 40, cgst: 0, total: 140, interState: true });
      const summary = (await w.admin.get(`${w.c}/reports/gst-summary`).expect(200)).body;
      expect(summary.totals.outIgst).toBe(1840);
    } finally {
      await w.prisma.party.update({ where: { id: w.clientId }, data: { gstin: null } });
    }
  });

  it('keeps proformas out of every balance until converted', async () => {
    const b = await agreed(50);
    const balance = async () => (await w.admin.get(`${w.p}/dashboard`).expect(200)).body.financial.receivables;
    const before = await balance();
    const { id } = await w.made(`${b.url}/proformas`, b.ra(50));
    expect(await balance()).toBe(before);
    expect((await b.read()).totals.billed).toBe(0);
    const view = (await w.admin.get(`${b.url}/proformas/${id}`).expect(200)).body;
    expect(view).toMatchObject({ number: 'PI-1', status: 'open', totals: { total: 59000 } });
    // Someone bills the work meanwhile: the proforma no longer fits.
    const other = await w.made(`${b.url}/invoices`, b.ra(10));
    await w.admin.post(`${b.url}/proformas/${id}/convert`, { date: day() }).expect(400);
    await w.admin.del(`${b.url}/invoices/${other.id}`).expect(204);
    const { invoiceId } = await w.made(`${b.url}/proformas/${id}/convert`, { date: day() });
    expect(await balance()).toBe(before + 59000);
    await w.admin.post(`${b.url}/proformas/${id}/convert`, { date: day() }).expect(400);
    await w.admin.del(`${b.url}/invoices/${invoiceId}`).expect(204);
    expect((await w.admin.get(`${b.url}/proformas/${id}`).expect(200)).body.status).toBe('open');
    await w.admin.post(`${b.url}/proformas/${id}/cancel`).expect(200);
  });

  it('settles client receipts against invoices, and holds retention until released', async () => {
    const b = await agreed(100);
    const inv = await w.made(`${b.url}/invoices`, b.ra(100, { retentionPct: 10 }));
    const open = async () => (await w.admin.get(`${w.p}/transactions/open-bills?partyId=${w.clientId}&type=sales_invoice`).expect(200)).body.find((x: { id: string }) => x.id === inv.id);
    expect(await open()).toMatchObject({ total: 118000, balanceDue: 108000 });
    const receipt = (amount: number, settle = amount) => ({ type: 'payment_in', date: day(), partyId: w.clientId, amount, accountId: w.accountId, settlements: [{ billId: inv.id, amount: settle }] });
    const paid = await w.made(`${w.p}/transactions`, receipt(108000));
    expect(paid.settles[0]).toMatchObject({ billId: inv.id, amount: 108000 });
    expect(await open()).toBeUndefined();
    expect((await w.admin.get(`${b.url}/invoices/${inv.id}`).expect(200)).body).toMatchObject({ received: 108000, dueNow: 0 });
    await w.admin.post(`${b.url}/invoices/${inv.id}/retention`, { date: day() }).expect(200);
    expect(await open()).toMatchObject({ balanceDue: 10000 });
    await w.admin.post(`${w.p}/transactions`, receipt(10001)).expect(400);
    // A paid invoice can't shrink below what was received, and a receipt can't settle a purchase bill.
    await w.admin.del(`${b.url}/invoices/${inv.id}/retention`).expect(204);
    await w.admin.patch(`${b.url}/invoices/${inv.id}`, b.ra(50)).expect(400);
    const bill = await w.made(`${w.p}/transactions`, { type: 'purchase', date: day(), partyId: w.vendorId, items: [{ description: 'Tiles', quantity: 1, rate: 100 }] });
    await w.admin.post(`${w.p}/transactions`, { type: 'payment_in', date: day(), partyId: w.vendorId, amount: 100, settlements: [{ billId: bill.id, amount: 100 }] }).expect(400);
  });

  it('gives up its quantity when rejected, and counts only once approved', async () => {
    const project = await w.made(`${w.c}/projects`, { name: 'Approval site' });
    const base = `${w.c}/projects/${project.id}/boqs`;
    const b = await agreed(100, { base });
    const rule = await w.rule('transaction');
    const inv = await w.made(`${b.url}/invoices`, b.ra(100));
    expect(inv.approvalStatus).toBe('pending');
    const figures = async () => (await w.admin.get(`${w.c}/projects/${project.id}/dashboard`).expect(200)).body.commercial;
    expect(await figures()).toMatchObject({ invoiced: 0, workDone: 100000, unbilled: 100000 });
    await w.admin.post(`${b.url}/invoices`, b.ra(1)).expect(400);
    expect((await w.decide('transaction', inv.id, 'reject')).status).toBe(200);
    const again = await w.made(`${b.url}/invoices`, b.ra(100));
    expect((await w.decide('transaction', again.id, 'approve')).status).toBe(200);
    expect(await figures()).toMatchObject({ invoiced: 100000, unbilled: 0 });
    await w.admin.del(`${w.c}/approval-rules/${rule.id}`).expect(204);
  });

  it('numbers invoices without repeating, across BOQ and ordinary invoices', async () => {
    const b = await agreed(100);
    const plain = (reference?: string) => ({ type: 'sales_invoice', date: day(), partyId: w.clientId, reference, items: [{ description: 'Extra', quantity: 1, rate: 100 }] });
    const typed = await w.made(`${w.p}/transactions`, plain('INV-900'));
    const next = await w.made(`${b.url}/invoices`, b.ra(1));
    expect(next.number).toBe('INV-901');
    await w.admin.post(`${b.url}/invoices`, b.ra(1, { number: 'inv-900' })).expect(400);
    await w.admin.post(`${w.p}/transactions`, plain('INV-901')).expect(400);
    // Kept when edited; the old number is free after a change.
    expect((await w.admin.patch(`${w.p}/transactions/${typed.id}`, plain()).expect(200)).body.reference).toBe('INV-900');
    await w.admin.patch(`${w.p}/transactions/${typed.id}`, plain('INV-950')).expect(200);
    await w.made(`${w.p}/transactions`, plain('INV-900'));
  });

  it('shows figures that agree with the ledger', async () => {
    const project = await w.made(`${w.c}/projects`, { name: 'Ledger site' });
    const p = `${w.c}/projects/${project.id}`;
    const b = await agreed(80, { base: `${p}/boqs`, boq: { discountPct: 5 } });
    const inv = await w.made(`${b.url}/invoices`, b.ra(50, { deduction: 250, extras: [{ description: 'Extra polishing', quantity: 10, rate: 100, gstRate: 18 }] }));
    await w.made(`${p}/transactions`, { type: 'payment_in', date: day(), partyId: w.clientId, amount: 30000, settlements: [{ billId: inv.id, amount: 30000 }] });
    await w.made(`${p}/transactions`, { type: 'purchase', date: day(), partyId: w.vendorId, gstRate: 18, items: [{ description: 'Tiles', quantity: 100, rate: 200 }] });
    await w.made(`${p}/transactions`, { type: 'expense', date: day(), amount: 1500 });
    const { commercial: c, financial: f } = (await w.admin.get(`${p}/dashboard`).expect(200)).body;
    expect(c).toMatchObject({ boqValue: 95000, workDone: 76000, invoiced: 48250, unbilled: 28500, received: 30000, cost: 21500, margin: 26750 });

    // Straight from the ledger.
    const rows = await w.prisma.transaction.findMany({ where: { projectId: project.id, deletedAt: null, approvalStatus: 'approved' } });
    const net = (type: string) => rows.filter((t) => t.type === type).reduce((s, t) => s + Number(t.total) - Number(t.cgst) - Number(t.sgst) - Number(t.igst), 0);
    expect(c.invoiced).toBeCloseTo(net('sales_invoice'), 2);
    expect(c.cost).toBeCloseTo(net('purchase') + net('expense'), 2);
    expect(c.received).toBe(f.moneyIn);
    // The client owes the invoice total less what they paid.
    expect(f.receivables).toBeCloseTo(inv.totals.total - 30000, 2);

    const report = async (key: string) => (await w.admin.get(`${w.c}/reports/${key}?projectId=${project.id}`).expect(200)).body;
    expect((await report('project-profitability')).rows[0]).toMatchObject({ margin: 26750, boqValue: 95000 });
    expect((await report('client-bills')).totals).toMatchObject({ received: 30000, total: inv.totals.total });
    expect((await report('boq-status')).totals).toMatchObject({ value: 95000, done: 76000, billed: 47500 });
    expect((await report('budget-by-cost-code')).totals.actual).toBe(21500);
  });

  it('lets the accountant bill, but not someone without finance rights', async () => {
    const b = await agreed(100);
    const accountant = w.as((await w.invite(w.roles.accountant)).token);
    const supervisor = w.as((await w.invite(w.roles.site_engineer)).token);
    const inv = (await accountant.post(`${b.url}/invoices`, b.ra(10)).expect(201)).body;
    await accountant.del(`${b.url}/invoices/${inv.id}`).expect(403);
    await supervisor.post(`${b.url}/invoices`, b.ra(10)).expect(403);
    await supervisor.get(`${b.url}/invoices/${inv.id}`).expect(403);
  });
});
