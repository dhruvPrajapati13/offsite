import { createWorld, day, type World } from './world.js';

/** Records that must stay right when two people save at once, or when something is rejected, edited or deleted. */
describe('Record integrity (e2e)', () => {
  let w: World;
  let cement: string;
  const statuses = (rs: { status: number }[]) => rs.map((r) => r.status).sort((a, b) => a - b);

  beforeAll(async () => {
    w = await createWorld('Integrity Builders');
    cement = await material('PPC Cement');
  });
  afterAll(() => w.app.close());

  const material = async (name: string): Promise<string> => (await w.made(`${w.c}/materials`, { name, unit: 'bags' })).id;
  const receive = async (materialId: string, quantity: number, more: object = {}) =>
    w.made(`${w.p}/material-entries/received`, { date: day(), partyId: w.vendorId, lines: [{ materialId, quantity }], ...more });
  const use = (materialId: string, quantity: number) => w.admin.post(`${w.p}/material-entries/usage`, { type: 'used', date: day(), lines: [{ materialId, quantity }] });
  const stock = async (materialId: string) => (await w.admin.get(`${w.p}/materials/${materialId}`).expect(200)).body.stock as number;
  const purchase = (rate: number, more: object = {}) =>
    ({ type: 'purchase', date: day(), partyId: w.vendorId, items: [{ description: 'Sand', quantity: 1, rate }], ...more });

  describe('stock', () => {
    it('never goes below zero when several people take the last of it at once', async () => {
      for (let i = 0; i < 4; i++) {
        const m = await material(`Race steel ${i}`);
        await receive(m, 10);
        const rs = await Promise.all([use(m, 10), use(m, 10), use(m, 10)]);
        expect(statuses(rs)).toEqual([201, 400, 400]);
        expect(await stock(m)).toBe(0);
      }
    });

    it('compares to three decimals', async () => {
      const m = await material('Admixture');
      await receive(m, 10);
      await use(m, 10.004).expect(400);
      await use(m, 10).expect(201);
    });

    it('receives a transfer once when two people receive it together', async () => {
      const m = await material('Transfer tiles');
      await receive(m, 5);
      const other = (await w.made(`${w.c}/projects`, { name: 'Second site' })).id;
      const out = await w.made(`${w.p}/material-entries/transfer-out`, { date: day(), toProjectId: other, lines: [{ materialId: m, quantity: 5, rate: 10 }] });
      const rs = await Promise.all([1, 2, 3].map(() => w.admin.post(`${w.c}/projects/${other}/material-entries/${out.id}/transfer-in`, { date: day() })));
      expect(statuses(rs)).toEqual([201, 400, 400]);
    });
  });

  describe('receipts and bills', () => {
    const bill = (receivedLineId: string, quantity: number) =>
      w.admin.post(`${w.p}/material-bills`, { date: day(), partyId: w.vendorId, lines: [{ materialId: cement, quantity, rate: 300, receivedLineId }] });

    it('bills a receipt once when two bills are saved together', async () => {
      for (let i = 0; i < 4; i++) {
        const grn = await receive(cement, 10);
        const line = grn.lines[0].id;
        const rs = await Promise.all([bill(line, 10), bill(line, 10)]);
        expect(statuses(rs)).toEqual([201, 400]);
      }
    });

    it('keeps document numbers unique when requests arrive together', async () => {
      const rs = await Promise.all(Array.from({ length: 6 }, () => w.admin.post(`${w.p}/material-requests`, { date: day(), lines: [{ materialId: cement, quantity: 1 }] })));
      expect(statuses(rs)).toEqual([201, 201, 201, 201, 201, 201]);
      expect(new Set(rs.map((r) => r.body.number)).size).toBe(6);
    });

    it('refuses a typed number that is already used', async () => {
      await receive(cement, 1, { number: 'GRN-900' });
      const again = await w.admin.post(`${w.p}/material-entries/received`, { date: day(), number: 'grn-900', lines: [{ materialId: cement, quantity: 1 }] });
      expect(again.status).toBe(400);
      expect(again.body.errors[0].path).toBe('number');
      // The series carries on after the typed number.
      expect((await receive(cement, 1)).number).toBe('GRN-901');
    });
  });

  describe('when an approval is rejected', () => {
    let ruleId: string;
    beforeAll(async () => {
      ruleId = (await w.rule('transaction')).id;
    });
    afterAll(() => w.admin.del(`${w.c}/approval-rules/${ruleId}`));

    it('keeps received goods in stock and leaves the receipt to be billed again', async () => {
      const m = await material('Rejected bricks');
      const b = (await w.admin.post(`${w.p}/material-bills`, { date: day(), partyId: w.vendorId, lines: [{ materialId: m, quantity: 100, rate: 8 }] }).expect(201)).body;
      expect(await stock(m)).toBe(100);
      await w.decide('transaction', b.id, 'reject');
      expect(await stock(m)).toBe(100);
      const open = (await w.admin.get(`${w.p}/material-bills/unbilled/${w.vendorId}`).expect(200)).body.filter((x: { material: { id: string } }) => x.material.id === m);
      expect(open).toEqual([expect.objectContaining({ quantity: 100 })]);
      // Deleting the rejected bill leaves the goods alone; a mistaken receipt is deleted on its own.
      await w.admin.del(`${w.p}/material-bills/${b.id}`).expect(204);
      expect(await stock(m)).toBe(100);
      await w.admin.del(`${w.p}/material-entries/${open[0].entryId}`).expect(204);
      expect(await stock(m)).toBe(0);
    });

    it('puts a rejected return back into stock', async () => {
      const m = await material('Rejected return pipes');
      await receive(m, 50);
      const r = (await w.admin.post(`${w.p}/material-bills/returns`, { date: day(), partyId: w.vendorId, lines: [{ materialId: m, quantity: 20, rate: 5 }] }).expect(201)).body;
      expect(await stock(m)).toBe(30);
      await w.decide('transaction', r.id, 'reject');
      expect(await stock(m)).toBe(50);
    });

    it('frees the attendance days of a rejected labour bill', async () => {
      const contractor = (await w.made(`${w.c}/parties`, { type: 'labour_contractor', name: 'Mahesh Labour' })).id;
      const worker = (await w.made(`${w.c}/workers`, { name: 'Ram Lal', dailyWage: 900, partyId: contractor, projectId: w.projectId })).id;
      await w.admin.put(`${w.p}/attendance`, { date: day(-1), entries: [{ workerId: worker, status: 'present' }] }).expect(200);
      const settle = () => w.admin.post(`${w.c}/payroll/contractors/settle`, { partyId: contractor, projectId: w.projectId, from: day(-1), to: day(-1) });
      await settle().expect(201);
      const t = await w.prisma.transaction.findFirstOrThrow({ where: { partyId: contractor, type: 'purchase' } });
      await w.decide('transaction', t.id, 'reject');
      await settle().expect(201);
    });

    it('accepts only one decision when two arrive together', async () => {
      const t = await w.made(`${w.p}/transactions`, purchase(500));
      const [a, b] = await Promise.all([w.decide('transaction', t.id, 'approve'), w.decide('transaction', t.id, 'reject')]);
      expect(statuses([a, b])).toEqual([200, 403]);
    });
  });

  describe('settled bills and paid requests', () => {
    const pay = (amount: number, billId: string) =>
      w.admin.post(`${w.p}/transactions`, { type: 'payment_out', date: day(), partyId: w.vendorId, amount, accountId: w.accountId, settlements: [{ billId, amount }] });

    it('refuses to cut a bill below what is paid, or move it to another party', async () => {
      const b = await w.made(`${w.p}/transactions`, purchase(1000));
      await pay(1000, b.id).expect(201);
      const edit = (body: object) => w.admin.patch(`${w.p}/transactions/${b.id}`, { ...body, version: b.version });
      const cut = await edit(purchase(400));
      expect(cut.status).toBe(400);
      expect(cut.body.message).toMatch(/already (paid|settled)/i);
      const other = (await w.made(`${w.c}/parties`, { type: 'vendor', name: 'Other Traders' })).id;
      await edit(purchase(1000, { partyId: other })).expect(400);
      await edit(purchase(1200)).expect(200);
    });

    it('never settles more than the bill when an edit and a payment arrive together', async () => {
      for (let i = 0; i < 4; i++) {
        const b = await w.made(`${w.p}/transactions`, purchase(1000));
        await Promise.all([pay(1000, b.id), w.admin.patch(`${w.p}/transactions/${b.id}`, { ...purchase(400), version: b.version })]);
        const now = (await w.admin.get(`${w.p}/transactions/${b.id}`).expect(200)).body;
        expect(now.billPayment.settled).toBeLessThanOrEqual(now.total);
      }
    });

    it('sends a payment request back to Approved when its payment is deleted', async () => {
      const req = await w.made(`${w.c}/finance/payment-requests`, { amount: 700, purpose: 'Sand delivery', projectId: w.projectId, partyId: w.vendorId });
      const payReq = () => w.admin.post(`${w.c}/finance/payment-requests/${req.id}/pay`, { date: day(), accountId: w.accountId });
      const paid = (await payReq().expect(200)).body;
      expect(paid.status).toBe('paid');
      await w.admin.del(`${w.p}/transactions/${paid.transactionId}`).expect(204);
      const after = (await w.admin.get(`${w.c}/finance/payment-requests/${req.id}`).expect(200)).body;
      expect(after).toMatchObject({ status: 'approved', transactionId: null, paidAt: null });
      await payReq().expect(200);
    });
  });

  it('shows the same payables on Finance and the company dashboard, opening balances included', async () => {
    await w.made(`${w.c}/parties`, { type: 'vendor', name: 'Old Dues Ltd', openingBalance: -5000 });
    const finance = (await w.admin.get(`${w.c}/finance/overview`).expect(200)).body;
    const dash = (await w.admin.get(`${w.c}/dashboard`).expect(200)).body;
    expect(finance.payables).toBeGreaterThanOrEqual(5000);
    expect(dash.kpis.payables).toBe(finance.payables);
    expect(dash.kpis.receivables).toBe(finance.receivables);
  });

  it('refuses changes to labour days already on a contractor bill', async () => {
    const contractor = (await w.made(`${w.c}/parties`, { type: 'labour_contractor', name: 'Billed Labour' })).id;
    const worker = (await w.made(`${w.c}/workers`, { name: 'Shyam', dailyWage: 800, partyId: contractor, projectId: w.projectId })).id;
    const mark = (status: string | null, overtimeHours = 0) => w.admin.put(`${w.p}/attendance`, { date: day(-2), entries: [{ workerId: worker, status, overtimeHours }] });
    await mark('present').expect(200);
    await w.admin.post(`${w.c}/payroll/contractors/settle`, { partyId: contractor, projectId: w.projectId, from: day(-2), to: day(-2) }).expect(201);
    await mark('half_day').expect(400);
    await mark(null).expect(400);
    await mark('present', 2).expect(400);
    const same = await mark('present').expect(200);
    expect(same.body.rows.find((r: { worker: { id: string } }) => r.worker.id === worker)).toMatchObject({ status: 'present', wage: 800, billed: true });
  });
});
