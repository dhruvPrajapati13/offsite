import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, day, type World } from './world.js';

/** Work orders: measured work, bills with retention, limits, material issued, permissions and saves at the same time. */
describe('Subcontracts (e2e)', () => {
  let w: World;
  let wos: string;
  let partyId: string;

  beforeAll(async () => {
    w = await createWorld('Subcontracts');
    wos = `${w.p}/work-orders`;
    partyId = (await w.made(`${w.c}/parties`, { type: 'subcontractor', name: 'Rao Constructions' })).id;
  });
  afterAll(() => w.app.close());

  const body = (more: object = {}, item: object = {}) => ({ title: 'Plastering', date: day(-20), partyId, retentionPct: 5, items: [{ description: 'Internal plaster', unit: 'sqm', quantity: 100, rate: 200, gstRate: 18, ...item }], ...more });
  async function running(measured = 0, more: object = {}) {
    const o = await w.made(wos, body(more));
    const itemId: string = o.items[0].id;
    const url = `${wos}/${o.id}`;
    if (measured) await w.made(`${url}/measurements`, { itemId, date: day(-5), quantity: measured });
    return { o, itemId, url, bill: (quantity: number, extra: object = {}) => ({ date: day(), reference: 'RC/1', retentionPct: 5, lines: [{ itemId, quantity }], ...extra }), read: async () => (await w.admin.get(url).expect(200)).body };
  }

  it('measures work and bills it as a purchase that counts everywhere', async () => {
    const s = await running(60);
    expect(s.o).toMatchObject({ number: 'WO-1', value: 20000, approvalStatus: 'approved', progress: 0 });
    const billed = await w.made(`${s.url}/bills`, s.bill(50, { deduction: 100, deductionNote: 'TDS' }));
    expect(billed).toMatchObject({ progress: 60, workDone: 12000, billed: 10000 });
    expect(billed.bills[0]).toMatchObject({ subtotal: 10000, total: 11700, retention: 500, dueNow: 11200, lines: [{ quantity: 50 }] });
    const id = billed.billId;
    const tx = (await w.admin.get(`${w.p}/transactions/${id}`).expect(200)).body;
    expect(tx).toMatchObject({ type: 'purchase', total: 11700, workOrderId: s.o.id, party: { id: partyId }, billPayment: { retentionHeld: 500, balanceDue: 11200 } });
    await w.admin.patch(`${w.p}/transactions/${id}`, { type: 'purchase', date: day(), partyId, items: [{ description: 'x', quantity: 1, rate: 1 }] }).expect(400);
    // Paid, then the retention released and paid too.
    const pay = (amount: number) => w.admin.post(`${w.p}/transactions`, { type: 'payment_out', date: day(), partyId, accountId: w.accountId, amount, settlements: [{ billId: id, amount }] });
    await pay(11200).expect(201);
    expect((await s.read()).bills[0]).toMatchObject({ settled: 11200, dueNow: 0 });
    await w.admin.post(`${s.url}/bills/${id}/retention`, { date: day() }).expect(200);
    expect((await s.read()).bills[0].dueNow).toBe(500);
    await pay(500).expect(201);
    await pay(1).expect(400);
    const report = (await w.admin.get(`${w.c}/reports/work-orders`).expect(200)).body;
    expect(report.rows).toMatchObject([{ number: 'WO-1', value: 20000, done: 12000, billed: 10000, unbilled: 2000, billTotal: 11700, paid: 11700, retention: 0, payable: 0 }]);
  });

  it('stops bills above the measured work, and sends those above the order for approval', async () => {
    const s = await running(60);
    const res = await w.admin.post(`${s.url}/bills`, s.bill(61)).expect(400);
    expect(res.body.errors[0].message).toBe('Internal plaster: 61 sqm billed in all, 60 sqm measured');
    await w.made(`${s.url}/measurements`, { itemId: s.itemId, date: day(), quantity: 50 });
    const extra = await w.made(`${s.url}/bills`, s.bill(110));
    expect(extra.bills[0].approvalStatus).toBe('pending');
    const view = (await w.admin.get(`${w.c}/approvals/for/transaction/${extra.billId}`).expect(200)).body;
    expect(view.reason).toContain('100 sqm ordered');
    // Rejected: the work can be billed again.
    await w.decide('transaction', extra.billId, 'reject');
    expect((await s.read()).items[0].billedQty).toBe(0);
    await w.admin.put(`${w.c}/workflow-controls`, { billsAboveWork: 'approval' }).expect(200);
    const ahead = await w.made(`${s.url}/bills`, s.bill(111, { reference: 'RC/2' }));
    expect(ahead.bills.find((b: { id: string }) => b.id === ahead.billId).approvalStatus).toBe('pending');
    await w.admin.put(`${w.c}/workflow-controls`, {}).expect(200);
  });

  it('bills the same work once when two bills are saved together', async () => {
    const s = await running(60);
    const results = await Promise.all([1, 2, 3].map((i) => w.admin.post(`${s.url}/bills`, s.bill(40, { reference: `X/${i}` }))));
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([201, 400, 400]);
  });

  it('keeps measured and billed work when the order or a measurement changes', async () => {
    const s = await running(60);
    const { billId } = await w.made(`${s.url}/bills`, s.bill(50));
    const [m] = (await s.read()).measurements;
    await w.admin.del(`${s.url}/measurements/${m.id}`).expect(400);
    await w.admin.post(`${s.url}/measurements`, { itemId: s.itemId, date: day(), quantity: -11 }).expect(400);
    await w.made(`${s.url}/measurements`, { itemId: s.itemId, date: day(), quantity: -10, note: 'Measured twice' });
    const edit = (item: object) => w.admin.patch(s.url, body({}, { id: s.itemId, ...item }));
    await edit({ quantity: 49 }).expect(400);
    await edit({ rate: 210 }).expect(400);
    await w.admin.patch(s.url, body()).expect(400);
    await edit({ quantity: 50 }).expect(200);
    // An edited bill frees its own quantity first.
    await w.admin.patch(`${s.url}/bills/${billId}`, s.bill(45)).expect(200);
    await w.admin.post(`${s.url}/status`, { status: 'cancelled' }).expect(400);
    await w.admin.del(`${s.url}/bills/${billId}`).expect(204);
    expect((await s.read()).billed).toBe(0);
    await w.admin.post(`${s.url}/status`, { status: 'closed' }).expect(200);
    await w.admin.post(`${s.url}/bills`, s.bill(1)).expect(400);
  });

  it('needs approval before work is recorded, by the rule', async () => {
    const rule = await w.rule('work_order');
    const o = await w.made(wos, body());
    expect(o.approvalStatus).toBe('pending');
    const measure = () => w.admin.post(`${wos}/${o.id}/measurements`, { itemId: o.items[0].id, date: day(), quantity: 5 });
    await measure().expect(400);
    expect((await w.decide('work_order', o.id, 'approve')).body.status).toBe('approved');
    await measure().expect(201);
    await w.admin.del(`${w.c}/approval-rules/${rule.id}`).expect(204);
  });

  it('issues material to the subcontractor from stock', async () => {
    const s = await running();
    const m = (await w.made(`${w.c}/materials`, { name: 'Cement', unit: 'bags' })).id;
    await w.made(`${w.p}/material-entries/received`, { date: day(-3), partyId: w.vendorId, lines: [{ materialId: m, quantity: 50 }] });
    const issue = (quantity: number, workOrderId = s.o.id) => w.admin.post(`${w.p}/material-entries/usage`, { type: 'used', date: day(), workOrderId, lines: [{ materialId: m, quantity }] });
    await issue(51).expect(400);
    const e = (await issue(20).expect(201)).body;
    expect(e).toMatchObject({ counterpart: 'To Rao Constructions', workOrder: { number: s.o.number } });
    expect((await s.read()).issues).toMatchObject([{ material: 'Cement', quantity: 20 }]);
    const cancelled = await w.made(wos, body());
    await w.admin.post(`${wos}/${cancelled.id}/status`, { status: 'cancelled' }).expect(200);
    await issue(1, cancelled.id).expect(400);
  });

  it('lets Supervisors measure without seeing rates, and keeps others out', async () => {
    const s = await running(10);
    await w.made(`${s.url}/bills`, s.bill(10));
    const supervisor = w.as((await w.invite(w.roles.site_engineer)).token);
    const seen = (await supervisor.get(s.url).expect(200)).body;
    expect(seen).toMatchObject({ value: null, billed: null, bills: [], canMeasure: true });
    expect(seen.items[0]).toMatchObject({ rate: null, amount: null, doneQty: 10 });
    await supervisor.post(`${s.url}/measurements`, { itemId: s.itemId, date: day(), quantity: 5 }).expect(201);
    await supervisor.post(`${s.url}/bills`, s.bill(5)).expect(403);
    await supervisor.patch(s.url, body({}, { id: s.itemId })).expect(403);
    // Someone else's measurement isn't theirs to remove.
    const first = (await s.read()).measurements.find((m: { quantity: number }) => m.quantity === 10);
    await supervisor.del(`${s.url}/measurements/${first.id}`).expect(403);
    await w.as((await w.invite(w.roles.hr)).token).get(wos).expect(403);
    await w.as((await w.invite(w.roles.project_manager, [])).token).get(wos).expect(404);
  });
});
