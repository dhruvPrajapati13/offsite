import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { auth, createTestApp, login, registerCompany, uniqueEmail, type Session } from './helpers.js';

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

describe('Company Finance (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let owner: Session;
  let c: string;
  let projectId: string;
  let hiddenProjectId: string;
  let bankId: string;
  let cashId: string;
  let vendorId: string;
  let requestId: string;
  const people: Record<string, { token: string; memberId: string }> = {};
  const roles: Record<string, string> = {};

  beforeAll(async () => {
    app = await createTestApp();
    http = app.getHttpServer();
    owner = await registerCompany(app, 'Finance Builders');
    c = `/companies/${owner.companyId}/finance`;
    const base = `/companies/${owner.companyId}`;
    projectId = (await request(http).post(`${base}/projects`).set(auth(owner.token)).send({ name: 'Money Site' }).expect(201)).body.id;
    hiddenProjectId = (await request(http).post(`${base}/projects`).set(auth(owner.token)).send({ name: 'Other Site' }).expect(201)).body.id;
    for (const r of (await request(http).get(`${base}/roles`).set(auth(owner.token)).expect(200)).body) roles[r.key] = r.id;
    for (const key of ['site_engineer', 'project_manager', 'accountant']) {
      const email = uniqueEmail(key);
      const invite = await request(http)
        .post(`${base}/members`)
        .set(auth(owner.token))
        .send({ name: key, email, roleId: roles[key], projectIds: key === 'accountant' ? [] : [projectId], allProjects: key === 'accountant' })
        .expect(201);
      people[key] = { token: (await login(app, email, invite.body.temporaryPassword)).accessToken, memberId: invite.body.memberId };
    }
    vendorId = (await request(http).post(`${base}/parties`).set(auth(owner.token)).send({ type: 'vendor', name: 'Steel Traders' }).expect(201)).body.id;
  });

  afterAll(async () => {
    await app.close();
  });

  const as = (token: string) => ({
    get: (url: string) => request(http).get(url).set(auth(token)),
    post: (url: string) => request(http).post(url).set(auth(token)),
    patch: (url: string) => request(http).patch(url).set(auth(token)),
    del: (url: string) => request(http).delete(url).set(auth(token)),
  });
  const balanceOf = async (id: string) => {
    const list = (await as(owner.token).get(`${c}/accounts`).expect(200)).body;
    return list.find((a: { id: string }) => a.id === id).balance as number;
  };

  describe('accounts and transfers', () => {
    it('creates accounts and validates IFSC', async () => {
      const bad = await as(owner.token).post(`${c}/accounts`).send({ name: 'Bad', type: 'bank', ifsc: '1234' }).expect(400);
      expect(bad.body.errors[0].path).toBe('ifsc');
      bankId = (await as(owner.token).post(`${c}/accounts`).send({ name: 'HDFC Current', type: 'bank', ifsc: 'hdfc0001234', openingBalance: '500000' }).expect(201)).body.id;
      cashId = (await as(owner.token).post(`${c}/accounts`).send({ name: 'Site cash', type: 'cash', openingBalance: 10000 }).expect(201)).body.id;
      expect(await balanceOf(bankId)).toBe(500000);
    });

    it('moves balances with payments and transfers, and keeps a statement', async () => {
      const p = `/companies/${owner.companyId}/projects/${projectId}`;
      await as(owner.token).post(`${p}/transactions`).send({ type: 'payment_in', date: today(), partyId: vendorId, amount: 100000, accountId: bankId }).expect(201);
      await as(owner.token).post(`${p}/transactions`).send({ type: 'payment_out', date: today(), partyId: vendorId, amount: 40000, accountId: bankId }).expect(201);
      // A bill doesn't move money.
      await as(owner.token)
        .post(`${p}/transactions`)
        .send({ type: 'purchase', date: today(), partyId: vendorId, accountId: bankId, items: [{ description: 'Steel', quantity: 1, rate: 99999 }] })
        .expect(201);
      await as(owner.token).post(`${c}/transfers`).send({ fromAccountId: bankId, toAccountId: cashId, amount: 20000, date: today() }).expect(201);
      await as(owner.token).post(`${c}/transfers`).send({ fromAccountId: bankId, toAccountId: bankId, amount: 1, date: today() }).expect(400);

      expect(await balanceOf(bankId)).toBe(500000 + 100000 - 40000 - 20000);
      expect(await balanceOf(cashId)).toBe(30000);

      const st = (await as(owner.token).get(`${c}/accounts/${bankId}/statement?from=${today()}&to=${today()}`).expect(200)).body;
      expect(st.openingBalance).toBe(500000);
      expect(st.closingBalance).toBe(540000);
      expect(st.entries).toHaveLength(3);
      expect(st.entries.at(-1).balance).toBe(540000);

      await as(owner.token).del(`${c}/accounts/${bankId}`).expect(400);
    });
  });

  describe('company transactions', () => {
    it('records an office expense and lists it with project entries', async () => {
      const office = await as(owner.token)
        .post(`${c}/transactions`)
        .send({ type: 'expense', date: today(), amount: 25000, gstRate: 18, notes: 'Office rent', accountId: bankId })
        .expect(201);
      expect(office.body).toMatchObject({ project: null, total: 29500, approvalStatus: 'approved' });
      const officeOnly = (await as(owner.token).get(`${c}/transactions?projectId=company`).expect(200)).body;
      expect(officeOnly.items).toHaveLength(1);
      const all = (await as(owner.token).get(`${c}/transactions`).expect(200)).body;
      expect(all.items.length).toBe(4);
      expect(all.summary.moneyOut).toBe(40000 + 29500);
      expect(await balanceOf(bankId)).toBe(540000 - 29500);
      const xlsx = await as(owner.token).get(`${c}/transactions/export`).expect(200);
      expect(xlsx.headers['content-type']).toContain('spreadsheetml');
    });

    it('keeps pending entries out of balances until approved', async () => {
      await as(owner.token)
        .post(`/companies/${owner.companyId}/approval-rules`)
        .send({ docType: 'transaction', name: 'Big payments', minAmount: 50000, levels: [{ roleId: roles.accountant }] })
        .expect(201);
      const before = await balanceOf(bankId);
      const big = await as(people.project_manager.token).post(`${c}/transactions`).send({ type: 'expense', date: today(), amount: 60000, projectId, accountId: bankId }).expect(201);
      expect(big.body.approvalStatus).toBe('pending');
      expect(await balanceOf(bankId)).toBe(before);
      const pending = (await as(owner.token).get(`${c}/transactions?status=pending`).expect(200)).body.items;
      expect(pending[0]).toMatchObject({ id: big.body.id, waitingOn: 'Accountant' });

      const [req] = (await as(people.accountant.token).get(`/companies/${owner.companyId}/approvals`).expect(200)).body;
      await as(people.accountant.token).post(`/companies/${owner.companyId}/approvals/${req.id}/decision`).send({ decision: 'approve' }).expect(200);
      expect(await balanceOf(bankId)).toBe(before - 60000);
    });

    it('limits create-only members to their own entries and accessible projects', async () => {
      const site = people.site_engineer.token;
      await as(site).post(`${c}/transactions`).send({ type: 'expense', date: today(), amount: 300, projectId }).expect(201);
      await as(site).post(`${c}/transactions`).send({ type: 'expense', date: today(), amount: 300, projectId: hiddenProjectId }).expect(404);
      const mine = (await as(site).get(`${c}/transactions`).expect(200)).body;
      expect(mine.items).toHaveLength(1);
      expect(mine.summary).toBeNull();
      await as(site).get(`${c}/accounts`).expect(403);
      expect((await as(site).get(`${c}/accounts/options`).expect(200)).body.length).toBe(2);
      await as(site).get(`${c}/overview`).expect(403);
    });
  });

  describe('payment requests', () => {
    it('raises a request that goes through approval', async () => {
      await as(owner.token)
        .post(`/companies/${owner.companyId}/approval-rules`)
        .send({ docType: 'payment_request', name: 'All requests', levels: [{ roleId: roles.project_manager }] })
        .expect(201);
      const res = await as(people.site_engineer.token)
        .post(`${c}/payment-requests`)
        .send({ amount: '15000', purpose: 'Advance for shuttering material', projectId, partyId: vendorId, neededBy: today() })
        .expect(201);
      requestId = res.body.id;
      expect(res.body).toMatchObject({ status: 'pending', waitingOn: 'Project Manager', amount: 15000 });
      // Can't pay before approval.
      await as(owner.token).post(`${c}/payment-requests/${requestId}/pay`).send({ date: today(), accountId: bankId }).expect(400);
      const [req] = (await as(people.project_manager.token).get(`/companies/${owner.companyId}/approvals`).expect(200)).body;
      await as(people.project_manager.token).post(`/companies/${owner.companyId}/approvals/${req.id}/decision`).send({ decision: 'approve' }).expect(200);
      expect((await as(owner.token).get(`${c}/payment-requests/${requestId}`).expect(200)).body.status).toBe('approved');
    });

    it('records the payment when paid, once, and tells the requester', async () => {
      const before = await balanceOf(bankId);
      await as(people.site_engineer.token).post(`${c}/payment-requests/${requestId}/pay`).send({ date: today(), accountId: bankId }).expect(403);
      const paid = await as(people.accountant.token)
        .post(`${c}/payment-requests/${requestId}/pay`)
        .send({ date: today(), accountId: bankId, paymentMode: 'bank_transfer', reference: 'UTR123' })
        .expect(200);
      expect(paid.body.status).toBe('paid');
      expect(paid.body.transactionId).toBeTruthy();
      await as(people.accountant.token).post(`${c}/payment-requests/${requestId}/pay`).send({ date: today(), accountId: bankId }).expect(400);
      expect(await balanceOf(bankId)).toBe(before - 15000);

      const t = (await as(owner.token).get(`${c}/transactions/${paid.body.transactionId}`).expect(200)).body;
      expect(t).toMatchObject({ type: 'payment_out', total: 15000, approvalStatus: 'approved', notes: 'Advance for shuttering material', project: { id: projectId } });
      const notes = (await as(people.site_engineer.token).get(`/companies/${owner.companyId}/notifications`).expect(200)).body.items;
      expect(notes.some((n: { type: string }) => n.type === 'payment_request_paid')).toBe(true);
      await as(people.site_engineer.token).del(`${c}/payment-requests/${requestId}`).expect(400);
    });

    it('shows requesters only their own, and lets them withdraw a pending one', async () => {
      const r = await as(people.project_manager.token).post(`${c}/payment-requests`).send({ amount: 500, purpose: 'Diesel for generator' }).expect(201);
      expect((await as(people.site_engineer.token).get(`${c}/payment-requests`).expect(200)).body.items).toHaveLength(1);
      expect((await as(owner.token).get(`${c}/payment-requests`).expect(200)).body.items).toHaveLength(2);
      await as(people.site_engineer.token).del(`${c}/payment-requests/${r.body.id}`).expect(404);
      await as(people.project_manager.token).del(`${c}/payment-requests/${r.body.id}`).expect(204);
      expect((await as(owner.token).get(`/companies/${owner.companyId}/approvals?view=all&status=pending`).expect(200)).body).toHaveLength(0);
    });
  });

  describe('parties and overview', () => {
    it('totals party balances across projects and shows a ledger', async () => {
      const parties = (await as(owner.token).get(`${c}/parties`).expect(200)).body;
      const vendor = parties.find((p: { id: string }) => p.id === vendorId);
      // payment in 1,00,000 (−), payment out 40,000 (+), bill 99,999 (−), paid request 15,000 (+)
      expect(vendor).toMatchObject({ billed: 99999, paid: 155000, balance: -100000 + 40000 - 99999 + 15000, projectCount: 1 });
      const ledger = (await as(owner.token).get(`${c}/parties/${vendorId}/ledger`).expect(200)).body;
      expect(ledger.entries).toHaveLength(4);
      expect(ledger.entries[0].project.name).toBe('Money Site');
      expect(ledger.balance).toBe(vendor.balance);
    });

    it('summarises cash, receivables and payables', async () => {
      const o = (await as(owner.token).get(`${c}/overview`).expect(200)).body;
      expect(o.cashAndBank).toBe(o.bank + o.cash);
      expect(o.cash).toBe(30000);
      expect(o.payables).toBe(144999);
      expect(o.months).toHaveLength(6);
      expect(o.thisMonth.moneyIn).toBe(100000);
      expect(o.paymentRequests).toMatchObject({ pendingCount: 0, toPayCount: 0 });
    });

    it("hides another company's finance", async () => {
      const other = await registerCompany(app, 'Other Money Co');
      await as(other.token).get(`${c}/accounts`).expect(404);
      await as(other.token).get(`/companies/${other.companyId}/finance/accounts/${bankId}/statement`).expect(404);
      await as(other.token).get(`/companies/${other.companyId}/finance/payment-requests/${requestId}`).expect(404);
    });
  });

  describe('staff and worker parties', () => {
    it('pays staff petty cash or salary and shows both balances on the ledger', async () => {
      const company = `/companies/${owner.companyId}`;
      const staff = (await as(owner.token).post(`${company}/parties`).send({ type: 'staff', name: 'Sumit' }).expect(201)).body.id;
      const tx = `${company}/projects/${projectId}/transactions`;
      const pay = (body: object) => as(owner.token).post(tx).send({ date: today(), partyId: staff, paymentMode: 'cash', ...body });
      // No type given: petty cash.
      expect((await pay({ type: 'payment_out', amount: 500 }).expect(201)).body.staffPaymentType).toBe('petty_cash');
      await pay({ type: 'payment_out', amount: 500, staffPaymentType: 'petty_cash' }).expect(201);
      await pay({ type: 'payment_out', amount: 8000, staffPaymentType: 'salary' }).expect(201);
      await pay({ type: 'payment_in', amount: 200, staffPaymentType: 'petty_cash' }).expect(201);
      const ledger = (await as(owner.token).get(`${c}/parties/${staff}/ledger`).expect(200)).body;
      expect(ledger.staff).toEqual({ pettyCash: 800, salary: 8000 });
      expect(ledger.entries.map((e: { staffPaymentType: string }) => e.staffPaymentType)).toEqual(['petty_cash', 'petty_cash', 'salary', 'petty_cash']);
      // Other parties carry no payment type.
      expect((await as(owner.token).post(tx).send({ type: 'payment_out', date: today(), partyId: vendorId, amount: 1, staffPaymentType: 'salary' }).expect(201)).body.staffPaymentType).toBeNull();
      expect((await as(owner.token).get(`${c}/parties/${vendorId}/ledger`).expect(200)).body.staff).toBeNull();
    });
  });
});
