import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, day, type World } from './world.js';

/** Rules every money entry follows: filters, retention, accounts, what may be deleted and what may be requested. */
describe('Finance rules (e2e)', () => {
  let w: World;
  let tx: string;
  let office: string;

  beforeAll(async () => {
    w = await createWorld('Finance Rules');
    tx = `${w.p}/transactions`;
    office = `${w.c}/finance/transactions`;
  });
  afterAll(() => w.app.close());

  const statuses = (rs: { status: number }[]) => rs.map((r) => r.status).sort((a, b) => a - b);
  const bill = (rate: number, more: object = {}) => w.made(tx, { type: 'purchase', date: day(), partyId: w.vendorId, items: [{ description: 'Sand', quantity: 1, rate }], ...more });
  const pay = (amount: number, billId?: string, more: object = {}) => ({ type: 'payment_out', date: day(), partyId: w.vendorId, accountId: w.accountId, amount, ...(billId ? { settlements: [{ billId, amount }] } : {}), ...more });

  describe('filters', () => {
    it('filters rows, cards and export alike, on the project and in company Finance', async () => {
      await w.rule('transaction', 50_000);
      const code = (await w.made(`${w.c}/masters/cost-codes`, { code: 'F-1', name: 'Filters' })).id;
      const cash = (await w.made(`${w.c}/finance/accounts`, { name: 'Filter cash', type: 'cash' })).id;
      await w.made(tx, { type: 'expense', date: day(), amount: 100, costCodeId: code, accountId: cash, paymentMode: 'cash' });
      await w.made(tx, { type: 'expense', date: day(), amount: 200, accountId: w.accountId, paymentMode: 'upi' });
      const waiting = await w.made(tx, { type: 'expense', date: day(), amount: 60_000, costCodeId: code, accountId: cash });
      expect(waiting.approvalStatus).toBe('pending');
      await w.made(tx, { type: 'payment_in', date: day(), partyId: w.clientId, amount: 900, accountId: w.accountId });

      for (const url of [tx, office]) {
        const get = async (q: string) => (await w.admin.get(`${url}?${q}`).expect(200)).body as { items: { id: string; total: number }[]; summary: { expenses: number; moneyIn: number; moneyOut: number } };
        const totals = async (q: string) => (await get(q)).items.map((t) => t.total).sort((a, b) => a - b);
        expect(await totals('status=pending')).toEqual([60_000]);
        expect(await totals(`costCodeId=${code}`)).toEqual([100, 60_000]);
        expect(await totals(`accountId=${cash}&status=approved`)).toEqual([100]);
        expect(await totals('paymentMode=upi')).toEqual([200]);
        expect(await totals('partyType=client')).toEqual([900]);
        expect(await totals(`partyId=${w.clientId}`)).toEqual([900]);
        // Cards follow the filters and count approved entries only.
        expect((await get(`costCodeId=${code}`)).summary).toMatchObject({ expenses: 100, moneyOut: 100, moneyIn: 0 });
        expect((await get('partyType=client')).summary).toMatchObject({ expenses: 0, moneyIn: 900 });
        await w.admin.get(`${url}/export?costCodeId=${code}&status=approved`).expect(200);
        for (const type of ['material_return', 'material_transfer', 'write_off_payable', 'write_off_receivable']) await w.admin.get(`${url}?type=${type}`).expect(200);
        await w.admin.get(`${url}?status=nonsense`).expect(400);
      }
    });

    it('filters by who entered it, and lists those people', async () => {
      const pm = await w.invite(w.roles.project_manager);
      await w.as(pm.token).post(tx, { type: 'expense', date: day(), amount: 77, accountId: w.accountId }).expect(201);
      for (const url of [tx, office]) {
        const people = (await w.admin.get(`${url}/entered-by`).expect(200)).body as { id: string; name: string }[];
        const id = people.find((x) => x.name === 'Test Person')!.id;
        const { items } = (await w.admin.get(`${url}?createdById=${id}`).expect(200)).body;
        expect(items.map((t: { total: number }) => t.total)).toEqual([77]);
      }
    });
  });

  describe('retention', () => {
    it('cannot be paid, requested or written off before it is released', async () => {
      const sub = (await w.made(`${w.c}/parties`, { type: 'subcontractor', name: 'Rao Works' })).id;
      const wo = await w.made(`${w.p}/work-orders`, { title: 'Plaster', date: day(-9), partyId: sub, retentionPct: 10, items: [{ description: 'Plaster', unit: 'sqm', quantity: 10, rate: 1000, gstRate: 0 }] });
      await w.made(`${w.p}/work-orders/${wo.id}/measurements`, { itemId: wo.items[0].id, date: day(-5), quantity: 10 });
      const { billId } = await w.made(`${w.p}/work-orders/${wo.id}/bills`, { date: day(), reference: 'R/1', retentionPct: 10, lines: [{ itemId: wo.items[0].id, quantity: 10 }] });
      const settle = (amount: number) => w.admin.post(tx, { ...pay(amount, billId), partyId: sub });
      expect((await settle(10_000).expect(400)).body.errors[0].message).toContain('₹9,000.00 is left');
      const paid = (await settle(8_000).expect(201)).body;
      await w.admin.post(`${tx}/write-off`, { billId, kind: 'discount', date: day(), amount: 1_500 }).expect(400);
      const ask = (amount: number) => w.admin.post(`${w.c}/finance/payment-requests`, { kind: 'bill', amount, purpose: 'Final bill', projectId: w.projectId, partyId: sub, billId, neededBy: day(3) });
      await ask(1_001).expect(400);
      await w.admin.post(`${w.p}/work-orders/${wo.id}/bills/${billId}/retention`, { date: day() }).expect(200);
      await settle(2_000).expect(201);
      // Paid out, it can't be held again.
      await w.admin.del(`${w.p}/work-orders/${wo.id}/bills/${billId}/retention`).expect(400);
      await w.admin.del(`${tx}/${paid.id}`).expect(204);
    });
  });

  describe('accounts', () => {
    it('are named for bank transfers and cheques, and are bank accounts', async () => {
      const cash = (await w.made(`${w.c}/finance/accounts`, { name: 'Till', type: 'cash' })).id;
      const out = (more: object) => w.admin.post(tx, { type: 'payment_out', date: day(), partyId: w.vendorId, amount: 10, ...more });
      for (const paymentMode of ['bank_transfer', 'cheque']) {
        for (const accountId of [undefined, cash]) {
          const res = await out({ paymentMode, accountId }).expect(400);
          expect(res.body.errors[0].path).toBe('accountId');
        }
        await out({ paymentMode, accountId: w.accountId }).expect(201);
      }
      await out({ paymentMode: 'cash' }).expect(201);
      await w.admin.post(tx, { type: 'expense', date: day(), amount: 10, paymentMode: 'bank_transfer' }).expect(400);
    });

    it('leaves older entries without one editable, until the money itself changes', async () => {
      const t = await w.made(tx, { type: 'payment_out', date: day(), partyId: w.vendorId, amount: 10 });
      await w.prisma.transaction.update({ where: { id: t.id }, data: { paymentMode: 'bank_transfer' } });
      const edit = (more: object) => w.admin.patch(`${tx}/${t.id}`, { type: 'payment_out', date: day(), partyId: w.vendorId, amount: 10, paymentMode: 'bank_transfer', ...more });
      await edit({ notes: 'Found the slip' }).expect(200);
      await edit({ amount: 12 }).expect(400);
      await edit({ amount: 12, accountId: w.accountId }).expect(200);
    });
  });

  it('keeps a party whose petty cash was spent', async () => {
    const staff = (await w.made(`${w.c}/parties`, { type: 'staff', name: 'Kiran' })).id;
    const spend = await w.made(tx, { type: 'expense', date: day(), amount: 50, chargedToPartyId: staff });
    await w.admin.del(`${w.c}/parties/${staff}`).expect(400);
    await w.admin.del(`${tx}/${spend.id}`).expect(204);
    await w.admin.del(`${w.c}/parties/${staff}`).expect(204);
  });

  describe('payment requests on a bill', () => {
    const ask = (billId: string, amount: number) => w.admin.post(`${w.c}/finance/payment-requests`, { kind: 'bill', amount, purpose: 'Sand', projectId: w.projectId, partyId: w.vendorId, billId, neededBy: day(3) });

    it('never add up to more than the bill has left, even together', async () => {
      await w.rule('payment_request');
      const b = await bill(1_000);
      await w.made(tx, pay(300, b.id));
      expect(statuses(await Promise.all([ask(b.id, 500), ask(b.id, 500), ask(b.id, 500)]))).toEqual([201, 400, 400]);
      const res = await ask(b.id, 201).expect(400);
      expect(res.body.errors[0].path).toBe('amount');
      const last = (await ask(b.id, 200).expect(201)).body;
      // A withdrawn or rejected request lets go of its share.
      await w.admin.del(`${w.c}/finance/payment-requests/${last.id}`).expect(204);
      const again = (await ask(b.id, 200).expect(201)).body;
      await w.decide('payment_request', again.id, 'reject');
      await ask(b.id, 200).expect(201);
    });
  });

  it('converts a proforma once when two people do it together', async () => {
    const { id } = await w.made(`${w.p}/boqs`, { title: 'Works', date: day(-20), clientId: w.clientId });
    const base = `${w.p}/boqs/${id}`;
    const item = await w.made(`${base}/items`, { name: 'Flooring', unit: 'sqm', quantity: 100, unitCost: 8, saleRate: 10, gstRate: 18 });
    await w.admin.post(`${base}/agree`).expect(200);
    await w.made(`${base}/items/${item.id}/measurements`, { date: day(-1), quantity: 100 });
    const p = await w.made(`${base}/proformas`, { kind: 'ra', date: day(), clientId: w.clientId, lines: [{ boqItemId: item.id, quantity: 10 }] });
    const rs = await Promise.all([1, 2, 3].map(() => w.admin.post(`${base}/proformas/${p.id}/convert`, { date: day() })));
    expect(statuses(rs)).toEqual([201, 400, 400]);
  });
});
