import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, day, type World } from './world.js';

/** Request → purchase order → receipt → bill → payment: quantities, rates, approval, permissions and saves at the same time. */
describe('Purchase orders (e2e)', () => {
  let w: World;
  let pos: string;

  beforeAll(async () => {
    w = await createWorld('Purchasing');
    pos = `${w.p}/purchase-orders`;
  });
  afterAll(() => w.app.close());

  const material = async (name: string) => (await w.made(`${w.c}/materials`, { name, unit: 'bags' })).id as string;
  async function requested(materialId: string, quantity: number) {
    const r = await w.made(`${w.p}/material-requests`, { date: day(-3), lines: [{ materialId, quantity }] });
    await w.admin.post(`${w.p}/material-requests/${r.id}/decision`, { decision: 'approve' }).expect(200);
    return r.lines[0].id as string;
  }
  const order = (materialId: string, quantity: number, more: object = {}, line: object = {}) => ({ date: day(-2), vendorId: w.vendorId, lines: [{ materialId, quantity, rate: 400, gstRate: 18, ...line }], ...more });
  const receive = (o: { lines: { id: string }[] }, materialId: string, quantity: number, more: object = {}) =>
    w.admin.post(`${w.p}/material-entries/received`, { date: day(-1), partyId: w.vendorId, lines: [{ materialId, quantity, orderLineId: o.lines[0].id }], ...more });
  const bill = (receivedLineId: string, materialId: string, quantity: number, rate = 400, more: object = {}) =>
    w.admin.post(`${w.p}/material-bills`, { date: day(), partyId: w.vendorId, reference: 'B-1', lines: [{ materialId, quantity, rate, gstRate: 18, receivedLineId }], ...more });
  const read = async (id: string) => (await w.admin.get(`${pos}/${id}`).expect(200)).body;

  it('carries a request through order, receipt, bill and payment', async () => {
    const m = await material('Cement');
    const requestLineId = await requested(m, 100);
    const o = await w.made(pos, order(m, 100, { terms: '30 days', deliveryDate: day(5) }, { requestLineId, discount: 10 }));
    expect(o).toMatchObject({ number: 'PO-1', status: 'open', approvalStatus: 'approved', received: 0, billed: 0 });
    expect(o.totals).toMatchObject({ subtotal: 36000, cgst: 3240, sgst: 3240, total: 42480 });
    expect(o.lines[0].request.number).toBe('MR-1');
    // The request shows as ordered, and what to receive is under the order, not twice.
    const pending = (await w.admin.get(`${w.p}/material-entries/pending-receive`).expect(200)).body;
    expect(pending.orders).toHaveLength(1);
    expect(pending.orders[0].lines[0]).toMatchObject({ quantity: 100, remaining: 100 });
    expect(pending.requestItems).toHaveLength(0);
    const row = (await w.admin.get(`${w.p}/material-requests?tab=ordered`).expect(200)).body[0];
    expect(row).toMatchObject({ ordered: 100, orders: [{ number: 'PO-1' }], orderedParty: { id: w.vendorId } });

    const grn = (await receive(o, m, 60).expect(201)).body;
    expect(grn.lines[0]).toMatchObject({ order: { number: 'PO-1' }, request: { lineId: requestLineId } });
    expect(await read(o.id)).toMatchObject({ received: 60, receipts: [{ number: 'GRN-1' }] });

    const [unbilled] = (await w.admin.get(`${w.p}/material-bills/unbilled/${w.vendorId}`).expect(200)).body;
    expect(unbilled.order).toMatchObject({ number: 'PO-1', rate: 400, discount: 10, gstRate: 18 });
    const b = (await bill(unbilled.lineId, m, 60, 400, { lines: [{ materialId: m, quantity: 60, rate: 400, discount: 10, gstRate: 18, receivedLineId: unbilled.lineId }] }).expect(201)).body;
    expect(b).toMatchObject({ approvalStatus: 'approved', total: 25488 });
    await w.made(`${w.p}/transactions`, { type: 'payment_out', date: day(), partyId: w.vendorId, accountId: w.accountId, amount: 25488, settlements: [{ billId: b.id, amount: 25488 }] });
    const done = await read(o.id);
    expect(done).toMatchObject({ billed: 25488, bills: [{ id: b.id }] });
    expect(done.lines[0]).toMatchObject({ received: 60, billed: 60 });
    expect((await w.admin.get(`${w.p}/transactions/${b.id}`).expect(200)).body.billPayment).toMatchObject({ balanceDue: 0, status: 'paid' });
    const report = (await w.admin.get(`${w.c}/reports/purchase-orders`).expect(200)).body;
    expect(report.rows).toMatchObject([{ number: 'PO-1', ordered: 100, received: 60, pending: 40, billed: 60, amount: 36000, status: 'Open' }]);
  });

  it('never orders more than was requested, also when two people order at once', async () => {
    const m = await material('Sand');
    const requestLineId = await requested(m, 50);
    await w.admin.post(pos, order(m, 51, {}, { requestLineId })).expect(400);
    const results = await Promise.all([1, 2, 3].map(() => w.admin.post(pos, order(m, 30, {}, { requestLineId }))));
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([201, 400, 400]);
    await w.made(pos, order(m, 20, {}, { requestLineId }));
    await w.admin.post(pos, order(m, 1, {}, { requestLineId })).expect(400);
    // Cancelling gives the quantity back, and the item still shows as ordered on the other order.
    const first = results.find((r) => r.status === 201)!.body;
    await w.admin.post(`${pos}/${first.id}/status`, { status: 'cancelled' }).expect(200);
    const line = async () => (await w.prisma.materialRequestLine.findUniqueOrThrow({ where: { id: requestLineId } })).orderedPartyId;
    expect(await line()).toBe(w.vendorId);
    await w.made(pos, order(m, 30, {}, { requestLineId }));
    await w.admin.post(`${pos}/${first.id}/status`, { status: 'open' }).expect(400);
  });

  it('receives only on approved, open orders of the same vendor, and keeps goods that came extra', async () => {
    const m = await material('Bricks');
    const other = (await w.made(`${w.c}/parties`, { type: 'vendor', name: 'Other vendor' })).id;
    const o = await w.made(pos, order(m, 10));
    await receive(o, m, 5, { partyId: other }).expect(400);
    await receive(o, m, 12).expect(201);
    expect((await read(o.id)).lines[0].received).toBe(12);
    // With goods in, the order can be closed but not changed or cancelled.
    await w.admin.patch(`${pos}/${o.id}`, order(m, 20)).expect(400);
    await w.admin.post(`${pos}/${o.id}/status`, { status: 'cancelled' }).expect(400);
    await w.admin.post(`${pos}/${o.id}/status`, { status: 'closed' }).expect(200);
    await receive(o, m, 1).expect(400);
  });

  it('sends a bill above the order or receipt for approval, or refuses it, as set', async () => {
    const m = await material('Steel');
    const o = await w.made(pos, order(m, 10));
    const line = async (q: number) => (await receive(o, m, q).expect(201)).body.lines[0].id as string;
    // Default: needs approval, though there is no rule for bills.
    const dear = (await bill(await line(4), m, 4, 450).expect(201)).body;
    expect(dear.approvalStatus).toBe('pending');
    const view = (await w.admin.get(`${w.c}/approvals/for/transaction/${dear.id}`).expect(200)).body;
    expect(view.reason).toContain(o.number);
    expect(view.steps).toMatchObject([{ label: 'Admin' }]);
    expect((await w.decide('transaction', dear.id, 'approve')).body.status).toBe('approved');

    await w.admin.put(`${w.c}/workflow-controls`, { billsAboveOrder: 'block' }).expect(200);
    const second = await line(5);
    const res = await bill(second, m, 6).expect(400);
    expect(res.body.errors[0].path).toBe('lines.0.quantity');
    await bill(second, m, 5).expect(201);
    // 9 of 10 billed: 3 more would pass the order even though 3 came.
    const third = await line(3);
    await bill(third, m, 3).expect(400);
    await w.admin.put(`${w.c}/workflow-controls`, { billsAboveOrder: 'allow' }).expect(200);
    expect((await bill(third, m, 3).expect(201)).body.approvalStatus).toBe('approved');
    await w.admin.put(`${w.c}/workflow-controls`, {}).expect(200);
  });

  it('waits for approval by the rule, and starts over when edited', async () => {
    const m = await material('Paint');
    const requestLineId = await requested(m, 10);
    const rule = await w.rule('purchase_order', 1000);
    const o = await w.made(pos, order(m, 10, {}, { requestLineId }));
    expect(o.approvalStatus).toBe('pending');
    await receive(o, m, 1).expect(400);
    const ordered = async () => (await w.prisma.materialRequestLine.findUniqueOrThrow({ where: { id: requestLineId } })).orderedAt;
    expect(await ordered()).toBeNull();
    await w.decide('purchase_order', o.id, 'approve');
    expect(await ordered()).not.toBeNull();
    const changed = (await w.admin.patch(`${pos}/${o.id}`, order(m, 8, {}, { requestLineId })).expect(200)).body;
    expect(changed).toMatchObject({ number: o.number, approvalStatus: 'pending' });
    expect(await ordered()).toBeNull();
    await w.decide('purchase_order', o.id, 'reject');
    // A rejected order holds nothing.
    await w.admin.del(`${w.c}/approval-rules/${rule.id}`).expect(204);
    await w.made(pos, order(m, 10, {}, { requestLineId }));
  });

  it('keeps rates from Supervisors, orders from HR, and companies apart', async () => {
    const m = await material('Tiles');
    const o = await w.made(pos, order(m, 10));
    const supervisor = w.as((await w.invite(w.roles.site_engineer)).token);
    const seen = (await supervisor.get(`${pos}/${o.id}`).expect(200)).body;
    expect(seen).toMatchObject({ total: null, billed: null, totals: null, bills: [] });
    expect(seen.lines[0]).toMatchObject({ quantity: 10, rate: null, amount: null });
    await supervisor.post(pos, order(m, 1)).expect(403);
    await supervisor.post(`${w.p}/material-entries/received`, { date: day(), partyId: w.vendorId, lines: [{ materialId: m, quantity: 2, orderLineId: o.lines[0].id }] }).expect(201);
    const [unbilled] = (await supervisor.get(`${w.p}/material-bills/unbilled/${w.vendorId}`).expect(200)).body.filter((l: { material: { id: string } }) => l.material.id === m);
    expect(unbilled.order).toMatchObject({ number: o.number, rate: null });
    const manager = w.as((await w.invite(w.roles.project_manager)).token);
    expect((await manager.get(`${pos}/${o.id}`).expect(200)).body.total).toBe(4720);
    await w.as((await w.invite(w.roles.hr)).token).get(pos).expect(403);
    await w.as((await w.invite(w.roles.project_manager, [])).token).get(pos).expect(404);
    const other = await createWorld('Other Co');
    await other.admin.get(`${other.p}/purchase-orders/${o.id}`).expect(404);
    await other.admin.get(`${pos}/${o.id}`).expect(404);
    await other.app.close();
  });

  it('lets a named approver who is not an Admin decide on the order itself', async () => {
    const m = await material('Glass');
    const accountant = await w.invite(w.roles.accountant);
    const rule = await w.made(`${w.c}/approval-rules`, { docType: 'purchase_order', name: 'Named', levels: [{ memberId: accountant.memberId }] });
    const o = await w.made(pos, order(m, 10));
    const notes = (await w.as(accountant.token).get(`${w.c}/notifications`).expect(200)).body.items;
    expect(notes[0].link).toBe(`/c/${w.owner.companyId}/p/${w.projectId}/purchase-orders/${o.id}`);
    expect((await w.decide('purchase_order', o.id, 'approve', accountant.token)).status).toBe(200);
    expect((await read(o.id)).approvalStatus).toBe('approved');
    await w.admin.del(`${w.c}/approval-rules/${rule.id}`).expect(204);
  });

  it('refuses a stale edit', async () => {
    const m = await material('Putty');
    const o = await w.made(pos, order(m, 10));
    await w.admin.patch(`${pos}/${o.id}`, order(m, 9)).set('If-Match', String(o.version)).expect(200);
    await w.admin.patch(`${pos}/${o.id}`, order(m, 8)).set('If-Match', String(o.version)).expect(409);
  });
});
