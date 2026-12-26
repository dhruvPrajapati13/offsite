import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, day, type World } from './world.js';

/** The ways money is entered beyond plain payments: unpaid expenses, party to party, sales from stock, proformas, requests. */
describe('Finance workflows (e2e)', () => {
  let w: World;
  let tx: string;
  let fin: string;

  beforeAll(async () => {
    w = await createWorld('Finance Flows');
    tx = `${w.p}/transactions`;
    fin = `${w.c}/finance`;
  });
  afterAll(() => w.app.close());

  const statuses = (rs: { status: number }[]) => rs.map((r) => r.status).sort((a, b) => a - b);
  const party = async (type: string, name: string): Promise<string> => (await w.made(`${w.c}/parties`, { type, name })).id;
  const balance = async (id: string) => (await w.admin.get(`${fin}/parties/${id}/ledger`).expect(200)).body.balance as number;
  const bankBalance = async () => (await w.admin.get(`${fin}/accounts`).expect(200)).body.find((a: { id: string }) => a.id === w.accountId).balance as number;
  const get = async (id: string) => (await w.admin.get(`${tx}/${id}`).expect(200)).body;
  const summary = async (q = '') => (await w.admin.get(`${tx}${q}`).expect(200)).body.summary;
  const bill = (partyId: string, rate: number, more: object = {}) => w.made(tx, { type: 'purchase', date: day(), partyId, items: [{ description: 'Hire', quantity: 1, rate }], ...more });
  const invoice = (partyId: string, rate: number) => w.made(tx, { type: 'sales_invoice', date: day(), partyId, items: [{ description: 'Work', quantity: 1, rate }] });
  const payment = (partyId: string, amount: number, more: object = {}) => w.made(tx, { type: 'payment_out', date: day(), partyId, amount, accountId: w.accountId, ...more });
  const settle = (billId: string, settlements: [string, number][]) => w.admin.put(`${tx}/${billId}/settlements`, { settlements: settlements.map(([paymentId, amount]) => ({ paymentId, amount })) });

  describe('unpaid expenses', () => {
    it('count as cost when booked and as money out only when paid', async () => {
      const vendor = await party('vendor', 'Tarpaulin House');
      const [before, bank] = [await summary(), await bankBalance()];
      const t = await bill(vendor, 100, { reference: 'TH/9', dueDate: day(15), paidAmount: 40, accountId: w.accountId, paymentMode: 'upi' });
      expect(t).toMatchObject({ total: 100, dueDate: day(15), account: null, billPayment: { settled: 40, balanceDue: 60, status: 'partly_paid' } });
      expect(t.billPayment.payments).toEqual([expect.objectContaining({ type: 'payment_out', amount: 40, paymentMode: 'upi' })]);
      const after = await summary();
      expect(after.purchases - before.purchases).toBe(100);
      expect(after.moneyOut - before.moneyOut).toBe(40);
      expect(await bankBalance()).toBe(bank - 40);
      expect(await balance(vendor)).toBe(-60);
    });

    it('add charges and round-off, and take off a discount and a deduction', async () => {
      const vendor = await party('vendor', 'Scaffold Hire');
      const t = await bill(vendor, 1_000, { gstRate: 18, discount: 100, charges: 50, deduction: 20, roundOff: -0.5 });
      // As on a material bill: the discount is off the total, after GST.
      expect(t).toMatchObject({ cgst: 90, sgst: 90, total: 1_109.5, extras: { discount: 100, charges: 50, deduction: 20, roundOff: -0.5 } });
      const bad = async (more: object, path: string) => expect((await w.admin.post(tx, { type: 'purchase', date: day(), partyId: vendor, items: [{ description: 'Hire', quantity: 1, rate: 10 }], ...more }).expect(400)).body.errors[0].path).toBe(path);
      await bad({ discount: 10 }, 'discount');
      await bad({ paidAmount: 5 }, 'accountId');
      await bad({ dueDate: day(-1) }, 'dueDate');
      await bad({ paidAmount: 5, accountId: w.accountId, paymentMode: 'bank_transfer', chargedToPartyId: vendor }, 'chargedToPartyId');
      await w.admin.post(tx, { type: 'payment_out', date: day(), partyId: vendor, amount: 10, discount: 2 }).expect(400);
    });

    it('book a machine and the days it was hired for', async () => {
      const vendor = await party('vendor', 'Earthmovers');
      const equipmentId = (await w.made(`${w.c}/equipment`, { name: 'Excavator', code: 'EX-1', category: 'Earthmoving', measure: 'clock', unit: 'hours', ownership: 'rented', vendorId: vendor })).id;
      const t = await bill(vendor, 5_000, { equipmentId, periodFrom: day(-10), periodTo: day(-4) });
      expect(t).toMatchObject({ equipment: { id: equipmentId }, periodFrom: day(-10), periodTo: day(-4) });
      const machine = (await w.admin.get(`${w.c}/equipment/${equipmentId}`).expect(200)).body;
      expect(machine).toMatchObject({ cost: 5_000 });
      await w.admin.post(tx, { type: 'purchase', date: day(), partyId: vendor, items: [{ description: 'Hire', quantity: 1, rate: 1 }], equipmentId, periodFrom: day(-1), periodTo: day(-3) }).expect(400);
    });
  });

  describe('party to party', () => {
    it('moves both balances and no account, and settles bills on both sides', async () => {
      const [client, vendor] = [await party('client', 'Lake View'), await party('vendor', 'Ready Mix')];
      const inv = await invoice(client, 900);
      const owed = await bill(vendor, 700);
      const [before, bank] = [await summary(), await bankBalance()];
      const body = { type: 'party_payment', date: day(), chargedToPartyId: client, partyId: vendor, amount: 500, reference: 'UTR 1' };
      const p = await w.made(tx, { ...body, settlements: [{ billId: inv.id, amount: 500 }, { billId: owed.id, amount: 400 }] });
      expect(p).toMatchObject({ number: 'PP-1', chargedTo: { id: client }, party: { id: vendor }, account: null, total: 500 });
      expect(await balance(client)).toBe(400);
      expect(await balance(vendor)).toBe(-200);
      expect(await bankBalance()).toBe(bank);
      expect(await summary()).toMatchObject({ moneyIn: before.moneyIn, moneyOut: before.moneyOut, expenses: before.expenses, purchases: before.purchases });
      expect((await get(inv.id)).billPayment).toMatchObject({ settled: 500, balanceDue: 400 });
      expect((await get(owed.id)).billPayment).toMatchObject({ settled: 400, balanceDue: 300 });

      const edit = (more: object) => w.admin.patch(`${tx}/${p.id}`, { ...body, ...more });
      // Each side is capped at what was paid.
      await edit({ amount: 300, settlements: [{ billId: inv.id, amount: 400 }] }).expect(400);
      // The receiver's bill can't be settled as the payer's, nor the same party on both ends.
      await edit({ partyId: client }).expect(400);
      // An account sent with it is not used: the company's money didn't move.
      expect((await edit({ accountId: w.accountId }).expect(200)).body.account).toBeNull();
      expect(await bankBalance()).toBe(bank);
      await w.admin.del(`${tx}/${p.id}`).expect(204);
      expect(await balance(client)).toBe(900);
      expect((await get(owed.id)).billPayment).toMatchObject({ settled: 0 });
    });

    it('shows in the ledger of both parties and is refused without a payer', async () => {
      const [a, b] = [await party('client', 'Payer'), await party('subcontractor', 'Receiver')];
      const p = await w.made(tx, { type: 'party_payment', date: day(), chargedToPartyId: a, partyId: b, amount: 80 });
      for (const [id, effect] of [[a, -80], [b, 80]] as const) {
        const l = (await w.admin.get(`${fin}/parties/${id}/ledger`).expect(200)).body;
        expect(l.entries).toEqual([expect.objectContaining({ id: p.id, effect, title: 'Payer → Receiver', label: 'Party to party' })]);
      }
      const { body } = await w.admin.post(tx, { type: 'party_payment', date: day(), partyId: b, amount: 80 }).expect(400);
      expect(body.errors[0].path).toBe('chargedToPartyId');
      await w.admin.del(`${w.c}/parties/${a}`).expect(400);
    });
  });

  describe('settling a bill', () => {
    it('lists what the party has left over and applies the chosen amounts', async () => {
      const vendor = await party('vendor', 'Tile World');
      const [b1, b2] = [await bill(vendor, 1_000), await bill(vendor, 500)];
      const [p1, p2] = [await payment(vendor, 600), await payment(vendor, 700, { settlements: [{ billId: b2.id, amount: 500 }] })];
      const note = await w.made(tx, { type: 'debit_note', date: day(), partyId: vendor, items: [{ description: 'Broken', quantity: 1, rate: 100 }] });
      const options = (await w.admin.get(`${tx}/${b1.id}/settlements`).expect(200)).body;
      expect(options.payments).toEqual([
        expect.objectContaining({ id: p1.id, amount: 0, available: 600, whole: false }),
        expect.objectContaining({ id: p2.id, amount: 0, available: 200 }),
        expect.objectContaining({ id: note.id, amount: 0, available: 100, whole: true }),
      ]);
      const bank = await bankBalance();
      await settle(b1.id, [[p1.id, 600], [p2.id, 200], [note.id, 100]]).expect(200);
      expect((await get(b1.id)).billPayment).toMatchObject({ settled: 900, balanceDue: 100, status: 'partly_paid' });
      expect(await bankBalance()).toBe(bank);
      // More than is free, part of a note, or somebody else's payment.
      await settle(b1.id, [[p2.id, 201]]).expect(400);
      await settle(b1.id, [[note.id, 50]]).expect(400);
      const other = await payment(await party('vendor', 'Not Them'), 50);
      await settle(b1.id, [[other.id, 50]]).expect(400);
      // Unticked, a payment is an advance again.
      await settle(b1.id, [[p1.id, 100]]).expect(200);
      expect((await get(b1.id)).billPayment).toMatchObject({ settled: 100, balanceDue: 900 });
      expect((await get(b2.id)).billPayment).toMatchObject({ settled: 500 });
    });

    it('never settles more than the bill, or a payment twice, when done together', async () => {
      const vendor = await party('vendor', 'Race Traders');
      const [b1, b2] = [await bill(vendor, 300), await bill(vendor, 300)];
      const p = await payment(vendor, 300);
      expect(statuses(await Promise.all([settle(b1.id, [[p.id, 300]]), settle(b2.id, [[p.id, 300]])]))).toEqual([200, 400]);
      const q = await payment(vendor, 900);
      await settle(b1.id, [[q.id, 301]]).expect(400);
    });

    it('is saved over the version that was opened', async () => {
      const vendor = await party('vendor', 'Stale Supplies');
      const b = await bill(vendor, 300);
      const p = await payment(vendor, 300);
      const { version } = (await w.admin.get(`${tx}/${b.id}/settlements`).expect(200)).body.bill;
      const save = (amount: number) => settle(b.id, [[p.id, amount]]).set('If-Match', `"${version}"`);
      await save(100).expect(200);
      await save(200).expect(409);
    });

    it('needs the right to change entries', async () => {
      const b = await bill(w.vendorId, 10);
      const site = w.as((await w.invite(w.roles.site_engineer)).token);
      await site.put(`${tx}/${b.id}/settlements`, { settlements: [] }).expect(403);
      await site.get(`${tx}/${b.id}/settlements`).expect((r) => expect([403, 404]).toContain(r.status));
    });
  });

  describe('material sale', () => {
    let steel: string;
    const stock = async () => (await w.admin.get(`${w.p}/materials/${steel}`).expect(200)).body.stock as number;
    const sell = (quantity: number, more: object = {}) => w.admin.post(`${w.p}/material-bills/sales`, { date: day(), partyId: w.clientId, lines: [{ materialId: steel, quantity, rate: 60, gstRate: 18 }], ...more });

    beforeAll(async () => {
      steel = (await w.made(`${w.c}/materials`, { name: 'Scrap steel', unit: 'kg' })).id;
      await w.made(`${w.p}/material-entries/received`, { date: day(-1), partyId: w.vendorId, lines: [{ materialId: steel, quantity: 100 }] });
    });

    it('invoices the client and takes the material out of stock', async () => {
      const before = await summary();
      const t = (await sell(30, { charges: 100 }).expect(201)).body;
      expect(t).toMatchObject({ type: 'sales_invoice', isMaterial: true, total: 2_224, billPayment: { balanceDue: 2_224 } });
      expect(t.reference).toMatch(/^INV-/);
      expect(await stock()).toBe(70);
      expect((await summary()).sales - before.sales).toBe(2_224);
      expect((await sell(71).expect(400)).body.errors[0].path).toBe('lines.0.quantity');
      // It is changed by deleting and entering it again, never as a plain invoice.
      await w.admin.patch(`${tx}/${t.id}`, { type: 'sales_invoice', date: day(), partyId: w.clientId, items: [{ description: 'x', quantity: 1, rate: 1 }] }).expect(400);
      await w.admin.del(`${w.p}/material-bills/${t.id}`).expect(204);
      expect(await stock()).toBe(100);
    });

    it('never sells the same stock twice', async () => {
      const rs = await Promise.all([sell(60), sell(60), sell(60)]);
      expect(statuses(rs)).toEqual([201, 400, 400]);
      expect(await stock()).toBe(40);
      await w.admin.del(`${w.p}/material-bills/${rs.find((r) => r.status === 201)!.body.id}`).expect(204);
    });

    it('puts the stock back when it is rejected', async () => {
      const rule = await w.rule('transaction', 1_000);
      const t = (await sell(50).expect(201)).body;
      expect(t.approvalStatus).toBe('pending');
      expect(await stock()).toBe(50);
      await w.decide('transaction', t.id, 'reject').then((r) => expect(r.status).toBe(200));
      expect(await stock()).toBe(100);
      await w.admin.del(`${w.p}/material-bills/${t.id}`).expect(204);
      expect(await stock()).toBe(100);
      await w.admin.del(`${w.c}/approval-rules/${rule.id}`);
    });
  });

  describe('proformas', () => {
    let url: string;
    const body = (more: object = {}) => ({ date: day(), clientId: w.clientId, gstRate: 18, items: [{ description: 'Design fee', quantity: 1, rate: 1_000 }], ...more });
    beforeAll(() => { url = `${w.p}/proformas`; });

    it('without a BOQ are made, changed, converted once and reopened', async () => {
      const before = await summary();
      const p = await w.made(url, body());
      expect(p).toMatchObject({ kind: 'custom', status: 'open', totals: { total: 1_180 } });
      expect((await w.admin.patch(`${url}/${p.id}`, body({ items: [{ description: 'Design fee', quantity: 2, rate: 1_000 }] })).expect(200)).body).toMatchObject({ number: p.number, totals: { total: 2_360 } });
      // Nothing is posted until it is converted.
      expect(await summary()).toEqual(before);
      const rs = await Promise.all([1, 2, 3].map(() => w.admin.post(`${url}/${p.id}/convert`, { date: day() })));
      expect(statuses(rs)).toEqual([201, 400, 400]);
      const row = (await w.admin.get(url).expect(200)).body.find((x: { id: string }) => x.id === p.id);
      expect(row).toMatchObject({ status: 'converted', invoiceNumber: expect.stringMatching(/^INV-/), total: 2_360 });
      expect(await get(row.invoiceId)).toMatchObject({ type: 'sales_invoice', total: 2_360, party: { id: w.clientId } });
      expect((await summary()).sales - before.sales).toBe(2_360);
      await w.admin.patch(`${url}/${p.id}`, body()).expect(400);
      await w.admin.del(`${url}/${p.id}`).expect(400);
      await w.admin.del(`${tx}/${row.invoiceId}`).expect(204);
      expect((await w.admin.get(`${url}/${p.id}`).expect(200)).body).toMatchObject({ status: 'open', invoiceId: null });
      await w.admin.del(`${url}/${p.id}`).expect(204);
      await w.admin.get(`${url}/${p.id}`).expect(404);
    });

    it('can be cancelled, and are listed by status in company Finance', async () => {
      const [a, b] = [await w.made(url, body()), await w.made(url, body())];
      await w.admin.post(`${url}/${a.id}/cancel`).expect(200);
      await w.admin.post(`${url}/${a.id}/convert`, { date: day() }).expect(400);
      const ids = async (q: string) => (await w.admin.get(`${fin}/proformas${q}`).expect(200)).body.map((x: { id: string }) => x.id);
      expect(await ids('?status=open')).toEqual([b.id]);
      expect(await ids('?status=cancelled')).toEqual([a.id]);
      expect(await ids(`?projectId=${w.projectId}`)).toHaveLength(2);
    });

    it('are seen by whoever made them, or sees the books', async () => {
      const p = await w.made(url, body());
      const site = w.as((await w.invite(w.roles.site_engineer)).token);
      expect((await site.get(url).expect(200)).body).toEqual([]);
      await site.get(`${url}/${p.id}`).expect(404);
      await site.post(`${url}/${p.id}/cancel`).expect(404);
      await site.get(`${fin}/proformas`).expect(403);
      const hr = w.as((await w.invite(w.roles.hr)).token);
      await hr.get(url).expect(403);
    });

    it('are saved over the version that was opened', async () => {
      const p = await w.made(url, body());
      const save = () => w.admin.patch(`${url}/${p.id}`, body({ notes: 'Later' })).set('If-Match', `"${p.version}"`);
      await save().expect(200);
      await save().expect(409);
    });
  });

  describe('payment requests', () => {
    const ask = (more: object) => w.admin.post(`${fin}/payment-requests`, { amount: 500, purpose: 'Advance', projectId: w.projectId, neededBy: day(2), ...more });

    it('are raised against a purchase order, a work order or a BOQ', async () => {
      const cement = (await w.made(`${w.c}/materials`, { name: 'Cement', unit: 'bags' })).id;
      const po = await w.made(`${w.p}/purchase-orders`, { date: day(), vendorId: w.vendorId, lines: [{ materialId: cement, quantity: 10, rate: 300, gstRate: 0 }] });
      const sub = await party('subcontractor', 'Paint Co');
      const wo = await w.made(`${w.p}/work-orders`, { title: 'Painting', date: day(), partyId: sub, items: [{ description: 'Paint', unit: 'sqm', quantity: 10, rate: 100, gstRate: 0 }] });
      const boq = await w.made(`${w.p}/boqs`, { title: 'Civil', date: day(), clientId: w.clientId });
      const first = (await ask({ kind: 'order_advance', orderId: po.id, partyId: w.vendorId, paymentMode: 'bank_transfer', accountId: w.accountId }).expect(201)).body;
      expect(first).toMatchObject({ kind: 'order_advance', source: { type: 'order', id: po.id, label: po.number }, paymentMode: 'bank_transfer', account: { id: w.accountId }, approval: 'approved', settlement: 'unpaid' });
      expect(first.number).toMatch(/^PR-\d+$/);
      expect((await ask({ kind: 'work_order_advance', workOrderId: wo.id, partyId: sub }).expect(201)).body.source).toMatchObject({ type: 'work_order', id: wo.id });
      expect((await ask({ kind: 'boq_advance', boqId: boq.id, partyId: sub }).expect(201)).body.source).toMatchObject({ type: 'boq', id: boq.id });
      const path = async (more: object) => (await ask(more).expect(400)).body.errors[0].path;
      expect(await path({ kind: 'order_advance', partyId: w.vendorId })).toBe('orderId');
      expect(await path({ kind: 'order_advance', orderId: po.id, partyId: sub })).toBe('orderId');
      expect(await path({ kind: 'other', orderId: po.id })).toBe('orderId');
      expect(await path({ neededBy: undefined })).toBe('neededBy');
      expect(await path({ paymentMode: 'cheque' })).toBe('accountId');
      expect(await path({ kind: 'labour_advance', partyId: w.vendorId })).toBe('partyId');
    });

    it('for labour and petty cash are paid as wages and petty cash', async () => {
      const worker = await party('worker', 'Suresh');
      const staff = await party('staff', 'Meena');
      const pay = async (id: string) => w.admin.post(`${fin}/payment-requests/${id}/pay`, { date: day(), accountId: w.accountId, paymentMode: 'cheque', reference: '000123', chequeDate: day(5) }).expect(200);
      const [wage, cash] = [(await ask({ kind: 'labour_advance', partyId: worker }).expect(201)).body, (await ask({ kind: 'petty_cash', partyId: staff }).expect(201)).body];
      const paid = (await pay(wage.id)).body;
      expect(paid).toMatchObject({ approval: 'approved', settlement: 'paid', status: 'paid' });
      expect(await get(paid.transactionId)).toMatchObject({ type: 'payment_out', staffPaymentType: 'salary', chequeDate: day(5), total: 500 });
      const given = (await pay(cash.id)).body;
      expect((await get(given.transactionId)).staffPaymentType).toBe('petty_cash');
      await w.admin.post(`${fin}/payment-requests/${cash.id}/pay`, { date: day(), accountId: w.accountId }).expect(400);
    });

    it('filter by what they are for, with one number each', async () => {
      const list = (await w.admin.get(`${fin}/payment-requests?kind=order_advance`).expect(200)).body.items;
      expect(list.map((r: { kind: string }) => r.kind)).toEqual(['order_advance']);
      await ask({ number: 'REQ/7' }).expect(201);
      expect((await ask({ number: 'req/7' }).expect(400)).body.errors[0].path).toBe('number');
      const many = await Promise.all([1, 2, 3, 4].map(() => ask({})));
      expect(new Set(many.map((r) => r.body.number)).size).toBe(4);
    });
  });

  describe('accounts', () => {
    it('keep bank details, warn past the overdraft and export the statement', async () => {
      const id = (await w.made(`${fin}/accounts`, { name: 'Over / draft', type: 'bank', holderName: 'Flows Pvt Ltd', bankAddress: 'MG Road', iban: 'GB82WEST12345698765432', upiId: 'flows@bank', overdraftLimit: 100, openingBalance: 50 })).id;
      const row = async () => (await w.admin.get(`${fin}/accounts`).expect(200)).body.find((a: { id: string }) => a.id === id);
      expect(await row()).toMatchObject({ holderName: 'Flows Pvt Ltd', iban: 'GB82WEST12345698765432', upiId: 'flows@bank', overdraftLimit: 100, balance: 50, overLimit: 0 });
      await payment(w.vendorId, 150, { accountId: id });
      expect(await row()).toMatchObject({ balance: -100, overLimit: 0 });
      await payment(w.vendorId, 1, { accountId: id });
      expect(await row()).toMatchObject({ balance: -101, overLimit: 1 });
      const file = await w.admin.get(`${fin}/accounts/${id}/statement/export?from=${day(-1)}&to=${day()}`).responseType('blob').expect(200);
      expect(file.headers['content-disposition']).toContain('filename="Over-draft-statement.xlsx"');
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(file.body);
      const rows = wb.worksheets[0].getSheetValues().slice(5).map((r) => (r as unknown[]).slice(2));
      expect(rows).toEqual([
        ['Opening balance', null, null, null, null, 50],
        ['Payment out · Shree Traders', 'Finance Flows Site', null, null, 150, -100],
        ['Payment out · Shree Traders', 'Finance Flows Site', null, null, 1, -101],
        ['Closing balance', null, null, 0, 151, -101],
      ].map((r) => expect.arrayContaining(r.filter((x) => x !== null)) as unknown[]));
      const pm = w.as((await w.invite(w.roles.project_manager)).token);
      await pm.get(`${fin}/accounts/${id}/statement/export`).expect(403);
    });
  });

  it('names entries by what they are for in the export', async () => {
    const file = await w.admin.get(`${tx}/export`).responseType('blob').expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(file.body);
    const types = new Set((wb.worksheets[0].getColumn(2).values as string[]).slice(2));
    for (const label of ['Other expense', 'Equipment expense', 'Party to party', 'Sales invoice', 'Debit note', 'Payment out']) expect(types).toContain(label);
  });
});
