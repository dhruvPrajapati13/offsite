import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, day, type World } from './world.js';

/** Workflow controls, and corrections to bills: debit and credit notes and write-offs. */
describe('Workflow controls and corrections (e2e)', () => {
  let w: World;
  let tx: string;

  beforeAll(async () => {
    w = await createWorld('Controls');
    tx = `${w.p}/transactions`;
  });
  afterAll(() => w.app.close());

  const set = (controls: object) => w.admin.put(`${w.c}/workflow-controls`, controls).expect(200);
  const bill = (type: 'purchase' | 'sales_invoice', rate: number, more: object = {}) =>
    w.made(tx, { type, date: day(-5), partyId: type === 'purchase' ? w.vendorId : w.clientId, reference: `R-${Math.random().toString(36).slice(2, 8)}`, gstRate: 18, items: [{ description: 'Goods', quantity: 1, rate }], ...more });
  const read = async (id: string) => (await w.admin.get(`${tx}/${id}`).expect(200)).body;
  const summary = async () => (await w.admin.get(tx).expect(200)).body.summary;

  describe('controls', () => {
    it('are set by Admins and read by everyone', async () => {
      const manager = w.as((await w.invite(w.roles.project_manager)).token);
      expect((await manager.get(`${w.c}/workflow-controls`).expect(200)).body).toMatchObject({ backdateDays: null, billsAboveOrder: 'approval', billsAboveWork: 'block' });
      await manager.put(`${w.c}/workflow-controls`, {}).expect(403);
      await w.admin.put(`${w.c}/workflow-controls`, { billsAboveOrder: 'maybe' }).expect(400);
    });

    it('lock old entries for everyone but Admins', async () => {
      const manager = w.as((await w.invite(w.roles.project_manager)).token);
      const expense = (date: string) => ({ type: 'expense', date, accountId: w.accountId, amount: 10 });
      const old = (await w.admin.post(tx, expense(day(-10))).expect(201)).body;
      await set({ backdateDays: 3 });
      await manager.post(tx, expense(day(-4))).expect(400);
      await manager.post(tx, expense(day(-3))).expect(201);
      await w.admin.patch(`${tx}/${old.id}`, expense(day(-10))).expect(200);
      const task = await w.made(`${w.p}/tasks`, { name: 'Walls', startDate: day(-9), endDate: day(3), plannedQty: 10, unit: 'sqm' });
      const progress = (date: string) => manager.post(`${w.p}/tasks/${task.id}/progress`, { date, quantity: 1 });
      await progress(day(-4)).expect(400);
      await progress(day()).expect(201);
      const m = (await w.made(`${w.c}/materials`, { name: 'Gravel', unit: 'cum' })).id;
      await manager.post(`${w.p}/material-entries/received`, { date: day(-4), partyId: w.vendorId, lines: [{ materialId: m, quantity: 1 }] }).expect(400);
      await set({});
    });

    it('ask for the cost code, vehicle and challan when set', async () => {
      await set({ costCodeRequired: true, receiptVehicleRequired: true, receiptChallanRequired: true });
      const res = await w.admin.post(tx, { type: 'expense', date: day(), accountId: w.accountId, amount: 10 }).expect(400);
      expect(res.body.errors[0].path).toBe('costCodeId');
      const m = (await w.made(`${w.c}/materials`, { name: 'Stone', unit: 'cum' })).id;
      const receipt = { date: day(), partyId: w.vendorId, lines: [{ materialId: m, quantity: 1 }] };
      expect((await w.admin.post(`${w.p}/material-entries/received`, receipt).expect(400)).body.errors[0].path).toBe('deliveryChallan');
      expect((await w.admin.post(`${w.p}/material-entries/received`, { ...receipt, deliveryChallan: 'D1' }).expect(400)).body.errors[0].path).toBe('vehicleNo');
      await w.admin.post(`${w.p}/material-entries/received`, { ...receipt, deliveryChallan: 'D1', vehicleNo: 'KA1' }).expect(201);
      await set({});
    });

    it('stop progress above the plan, and requests above the estimate', async () => {
      const task = await w.made(`${w.p}/tasks`, { name: 'Floor', startDate: day(-1), endDate: day(3), plannedQty: 10, unit: 'sqm' });
      const m = (await w.made(`${w.c}/materials`, { name: 'Lime', unit: 'kg' })).id;
      const ask = (quantity: number) => w.admin.post(`${w.p}/material-requests`, { date: day(), lines: [{ materialId: m, quantity }] });
      await ask(8).expect(201);
      await w.prisma.projectMaterial.updateMany({ where: { projectId: w.projectId, materialId: m }, data: { estimatedQty: 10 } });
      await set({ progressAbovePlan: 'block', overEstimateRequests: 'block' });
      await w.admin.post(`${w.p}/tasks/${task.id}/progress`, { date: day(), quantity: 11 }).expect(400);
      await w.admin.post(`${w.p}/tasks/${task.id}/progress`, { date: day(), quantity: 10 }).expect(201);
      await ask(3).expect(400);
      await ask(2).expect(201);
      await set({ overEstimateRequests: 'approval' });
      const r = (await ask(1).expect(201)).body;
      expect(r.approval.reason).toContain('estimated');
      // Only an Admin can let it through, not anyone with project approve rights.
      const manager = w.as((await w.invite(w.roles.project_manager)).token);
      await manager.post(`${w.p}/material-requests/${r.id}/decision`, { decision: 'approve' }).expect(403);
      await w.admin.post(`${w.p}/material-requests/${r.id}/decision`, { decision: 'approve' }).expect(200);
      await set({});
    });

    it('let client bills ahead of the work through with approval, when set', async () => {
      const { id } = await w.made(`${w.p}/boqs`, { title: 'Works', date: day(-9), clientId: w.clientId });
      const { id: itemId } = await w.made(`${w.p}/boqs/${id}/items`, { name: 'Wall', unit: 'sqm', quantity: 100, unitCost: 80, saleRate: 100 });
      await w.admin.post(`${w.p}/boqs/${id}/agree`).expect(200);
      const ra = { kind: 'ra', date: day(), clientId: w.clientId, lines: [{ boqItemId: itemId, quantity: 10 }] };
      await w.admin.post(`${w.p}/boqs/${id}/invoices`, ra).expect(400);
      await set({ billsAboveWork: 'approval' });
      expect((await w.made(`${w.p}/boqs/${id}/invoices`, ra)).approvalStatus).toBe('pending');
      await set({});
    });
  });

  describe('corrections', () => {
    it('take a debit note off the bill, the cost and the input GST', async () => {
      const b = await bill('purchase', 1000);
      const before = await summary();
      const note = await w.made(tx, { type: 'debit_note', date: day(), partyId: w.vendorId, gstRate: 18, items: [{ description: 'Short supply', quantity: 1, rate: 100 }], settlements: [{ billId: b.id, amount: 1 }] });
      expect(note).toMatchObject({ number: 'DN-1', total: 118, settles: [{ billId: b.id, amount: 118 }] });
      expect((await read(b.id)).billPayment).toMatchObject({ balanceDue: 1062, payments: [{ type: 'debit_note', number: 'DN-1' }] });
      const after = await summary();
      expect(before.purchases - after.purchases).toBeCloseTo(118);
      expect(before.inputGst - after.inputGst).toBeCloseTo(18);
      // Never more than is left on the bill.
      await w.admin.post(tx, { type: 'debit_note', date: day(), partyId: w.vendorId, items: [{ description: 'x', quantity: 1, rate: 1063 }], settlements: [{ billId: b.id, amount: 1 }] }).expect(400);
      await w.admin.post(tx, { type: 'credit_note', date: day(), partyId: w.vendorId, items: [{ description: 'x', quantity: 1, rate: 1 }], settlements: [{ billId: b.id, amount: 1 }] }).expect(400);
    });

    it('take a credit note off what the client owes', async () => {
      const inv = await bill('sales_invoice', 1000);
      const party = async () => Number((await w.admin.get(`${w.p}/parties/${w.clientId}/ledger`).expect(200)).body.balance);
      const before = await party();
      await w.made(tx, { type: 'credit_note', date: day(), partyId: w.clientId, gstRate: 18, items: [{ description: 'Rate correction', quantity: 1, rate: 100 }], settlements: [{ billId: inv.id, amount: 1 }] });
      expect((await read(inv.id)).billPayment.balanceDue).toBe(1062);
      expect(Math.abs((await party()) - before)).toBeCloseTo(118);
    });

    it('write off what will not be paid, within limits', async () => {
      const b = await bill('purchase', 100);
      const off = (o: object) => w.admin.post(`${tx}/write-off`, { billId: b.id, date: day(), ...o });
      await off({ kind: 'rounding', amount: 11 }).expect(400);
      await off({ kind: 'bad_debt', amount: 5 }).expect(400);
      await off({ kind: 'discount', amount: 119 }).expect(400);
      const done = (await off({ kind: 'discount', amount: 18 }).expect(201)).body;
      expect(done).toMatchObject({ type: 'write_off_payable', number: 'JV-1', writeOffKind: 'discount' });
      expect((await read(b.id)).billPayment).toMatchObject({ balanceDue: 100, status: 'partly_paid' });
      await w.admin.del(`${tx}/${b.id}`).expect(400);
      await w.admin.del(`${tx}/${done.id}`).expect(204);
      await w.admin.del(`${tx}/${b.id}`).expect(204);
      const inv = await bill('sales_invoice', 100);
      const manager = w.as((await w.invite(w.roles.project_manager)).token);
      await manager.post(`${tx}/write-off`, { billId: inv.id, kind: 'bad_debt', date: day(), amount: 118 }).expect(403);
      await w.admin.post(`${tx}/write-off`, { billId: inv.id, kind: 'bad_debt', date: day(), amount: 118 }).expect(201);
      expect((await read(inv.id)).billPayment).toMatchObject({ balanceDue: 0, status: 'paid' });
    });

    it('settle a bill once when a payment and a write-off are saved together', async () => {
      const b = await bill('purchase', 100);
      const results = await Promise.all([
        w.admin.post(`${tx}/write-off`, { billId: b.id, kind: 'discount', date: day(), amount: 100 }),
        w.admin.post(tx, { type: 'payment_out', date: day(), partyId: w.vendorId, accountId: w.accountId, amount: 100, settlements: [{ billId: b.id, amount: 100 }] }),
      ]);
      expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([201, 400]);
    });
  });
});
