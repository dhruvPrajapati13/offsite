import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PermissionMatrix } from '@offsite/shared';
import { createWorld, day, type Person, type World } from './world.js';

/** A Supervisor enters site expenses and their own money only, whatever finance rights the role is given. */
describe('Supervisor money entries (e2e)', () => {
  let w: World;
  let sup: Person;
  let own: string;
  let steel: string;
  const s = () => w.as(sup.token);
  const tx = () => `${w.p}/transactions`;
  const grant = (more: PermissionMatrix) =>
    w.admin.patch(`${w.c}/roles/${w.roles.site_engineer}`, { name: 'Supervisor', permissions: { project: ['view', 'edit'], finance: ['create'], ...more } }).expect(200);
  const bill = (type: string) => ({ type, date: day(), partyId: type === 'purchase' || type === 'debit_note' ? w.vendorId : w.clientId, items: [{ description: 'Work', quantity: 1, rate: 100 }] });

  beforeAll(async () => {
    w = await createWorld('Supervisor');
    sup = await w.invite(w.roles.site_engineer);
    steel = (await w.made(`${w.c}/materials`, { name: 'Steel', unit: 'kg' })).id;
    await w.made(`${w.p}/material-entries/received`, { date: day(-1), partyId: w.vendorId, lines: [{ materialId: steel, quantity: 100 }] });
    own = (await s().post(`${w.c}/parties/team-members`, { memberId: sup.memberId }).expect(201)).body.id;
  });
  afterAll(() => w.app.close());

  it('records what they paid and received, from their own balance', async () => {
    const paid = (await s().post(tx(), { type: 'payment_out', date: day(), partyId: w.vendorId, chargedToPartyId: own, amount: 500 }).expect(201)).body;
    expect(paid).toMatchObject({ chargedTo: { id: own }, account: null, total: 500 });
    const got = (await s().post(tx(), { type: 'party_payment', date: day(), partyId: own, chargedToPartyId: w.clientId, amount: 2000, paymentMode: 'cash' }).expect(201)).body;
    expect(got).toMatchObject({ party: { id: own }, chargedTo: { id: w.clientId } });
    const [mine] = (await s().get(`${w.c}/finance/my-petty-cash/options`).expect(200)).body;
    expect(mine).toMatchObject({ id: own, pettyCash: 1500 });
  });

  it('numbers their site expenses like receipts, and nobody else’s', async () => {
    const next = async () => (await s().get(`${w.c}/finance/transactions/next-number?type=expense`).expect(200)).body.number;
    const spend = (more: object = {}) => ({ type: 'expense', date: day(), chargedToPartyId: own, amount: 50, ...more });
    expect(await next()).toBe('RE-1');
    expect((await s().post(tx(), spend()).expect(201)).body.number).toBe('RE-1');
    expect((await s().post(tx(), spend({ number: 'RE-7' })).expect(201)).body.number).toBe('RE-7');
    await s().post(tx(), spend({ number: 're-7' })).expect(400);
    expect(await next()).toBe('RE-8');
    expect((await w.made(tx(), { type: 'expense', date: day(), amount: 50 })).number).toBeNull();
  });

  it('adds site bills and material bills and returns', async () => {
    await s().post(tx(), bill('purchase')).expect(201);
    const lines = [{ materialId: steel, quantity: 5, rate: 60 }];
    await s().post(`${w.p}/material-bills`, { date: day(), partyId: w.vendorId, lines }).expect(201);
    await s().post(`${w.p}/material-bills/returns`, { date: day(), partyId: w.vendorId, lines }).expect(201);
  });

  const refused = async () => {
    const company = { date: day(), amount: 100 };
    const other = (await w.made(`${w.c}/parties`, { type: 'staff', name: 'Someone else' })).id;
    const entries = [
      { ...company, type: 'payment_in', partyId: w.clientId },
      { ...company, type: 'payment_out', partyId: w.vendorId },
      { ...company, type: 'payment_out', partyId: w.vendorId, chargedToPartyId: other },
      { ...company, type: 'party_payment', partyId: w.vendorId, chargedToPartyId: w.clientId },
      ...['sales_invoice', 'debit_note', 'credit_note'].map(bill),
    ];
    for (const e of entries) await s().post(tx(), e).expect((r) => expect([e.type, r.status]).toEqual([e.type, 403]));
    await s().post(`${w.p}/material-bills/sales`, { date: day(), partyId: w.clientId, lines: [{ materialId: steel, quantity: 1, rate: 60, gstRate: 0 }] }).expect(403);
    await s().post(`${w.p}/proformas`, { date: day(), clientId: w.clientId, items: [{ description: 'Advance', quantity: 1, rate: 100 }] }).expect(403);
    return entries;
  };

  it('refuses company payments, sales, notes and proformas', refused);

  it('refuses them in company Finance too, with every finance right ticked', async () => {
    const all = ['view', 'create', 'edit', 'delete', 'approve'] as const;
    await grant({ finance: [...all], companyFinance: [...all] });
    const entries = await refused();
    for (const e of entries) await s().post(`${w.c}/finance/transactions`, { ...e, projectId: w.projectId }).expect(403);
    const owed = await w.made(tx(), bill('purchase'));
    for (const url of [tx(), `${w.c}/finance/transactions`]) await s().post(`${url}/write-off`, { billId: owed.id, kind: 'discount', date: day(), amount: 10 }).expect(403);
    await s().post(`${w.c}/finance/transactions`, { type: 'expense', date: day(), amount: 20, chargedToPartyId: own }).expect(201);
  });

  it('leaves other roles as they were', async () => {
    const pm = w.as((await w.invite(w.roles.project_manager)).token);
    await pm.post(tx(), { type: 'payment_in', date: day(), partyId: w.clientId, amount: 100 }).expect(201);
    await pm.post(tx(), bill('sales_invoice')).expect(201);
  });
});
