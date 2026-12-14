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
      expect(ledger.staff).toEqual({ pettyCash: 800, salary: 8000, given: 1000, returned: 200, spent: 0 });
      // Newest first.
      expect(ledger.entries.map((e: { staffPaymentType: string }) => e.staffPaymentType)).toEqual(['petty_cash', 'salary', 'petty_cash', 'petty_cash']);
      // Other parties carry no payment type.
      expect((await as(owner.token).post(tx).send({ type: 'payment_out', date: today(), partyId: vendorId, amount: 1, staffPaymentType: 'salary' }).expect(201)).body.staffPaymentType).toBeNull();
      expect((await as(owner.token).get(`${c}/parties/${vendorId}/ledger`).expect(200)).body.staff).toBeNull();
    });
  });

  describe('petty cash held by a supervisor', () => {
    const company = () => `/companies/${owner.companyId}`;
    let sup: { token: string; memberId: string };
    let staffId: string;
    let otherStaffId: string;

    beforeAll(async () => {
      const email = uniqueEmail('supervisor');
      const invite = await as(owner.token)
        .post(`${company()}/members`)
        .send({ name: 'Ramesh Supervisor', email, phone: '+91 98765-43210', roleId: roles.site_engineer, projectIds: [projectId] })
        .expect(201);
      sup = { token: (await login(app, email, invite.body.temporaryPassword)).accessToken, memberId: invite.body.memberId };
    });

    it('links a staff party to the login with the same mobile number', async () => {
      const party = (await as(owner.token).post(`${company()}/parties`).send({ type: 'staff', name: 'Ramesh (site)', phone: '9876543210' }).expect(201)).body;
      expect(party.memberId).toBe(sup.memberId);
      staffId = party.id;
      // Vendors are never linked, and other numbers aren't either.
      expect((await as(owner.token).post(`${company()}/parties`).send({ type: 'vendor', name: 'Same Phone Vendor', phone: '9876543210' }).expect(201)).body.memberId).toBeNull();
      otherStaffId = (await as(owner.token).post(`${company()}/parties`).send({ type: 'staff', name: 'Someone Else', phone: '9000000000' }).expect(201)).body.id;
      const listed = (await as(owner.token).get(`${c}/parties`).expect(200)).body.find((p: { id: string }) => p.id === staffId);
      expect(listed.member).toEqual({ id: sup.memberId, name: 'Ramesh Supervisor' });
    });

    it('tells the supervisor when petty cash is given', async () => {
      await as(owner.token)
        .post(`${company()}/projects/${projectId}/transactions`)
        .send({ type: 'payment_out', date: today(), partyId: staffId, amount: 5000, paymentMode: 'cash', accountId: cashId, notes: 'For site' })
        .expect(201);
      const notes = (await as(sup.token).get(`/companies/${owner.companyId}/notifications`).expect(200)).body.items;
      expect(notes[0]).toMatchObject({ type: 'petty_cash_given', title: expect.stringContaining('petty cash given to you') });
      const mine = (await as(sup.token).get(`${c}/my-petty-cash`).expect(200)).body;
      expect(mine.accounts).toHaveLength(1);
      expect(mine.accounts[0]).toMatchObject({ pettyCash: 5000, given: 5000, spent: 0 });
    });

    it('lets the supervisor spend their own petty cash, tells the admin, and moves no company account', async () => {
      const cashBefore = await balanceOf(cashId);
      const tx = `${company()}/projects/${projectId}/transactions`;
      // Account given anyway: ignored, the money came out of the supervisor's pocket.
      const expense = (
        await as(sup.token).post(tx).send({ type: 'expense', date: today(), amount: 1200, chargedToPartyId: staffId, accountId: cashId, notes: 'Cement bags' }).expect(201)
      ).body;
      expect(expense.chargedTo).toMatchObject({ id: staffId });
      expect(expense.account).toBeNull();
      await as(sup.token).post(tx).send({ type: 'payment_out', date: today(), partyId: vendorId, amount: 300, chargedToPartyId: staffId }).expect(201);
      // Someone else's petty cash: refused.
      await as(sup.token).post(tx).send({ type: 'expense', date: today(), amount: 50, chargedToPartyId: otherStaffId }).expect(400);
      // Only expenses and payments out can be paid from petty cash.
      await as(owner.token).post(tx).send({ type: 'payment_in', date: today(), partyId: vendorId, amount: 50, chargedToPartyId: staffId }).expect(400);
      expect(await balanceOf(cashId)).toBe(cashBefore);

      const ownerNotes = (await as(owner.token).get(`/companies/${owner.companyId}/notifications`).expect(200)).body.items;
      expect(ownerNotes.filter((n: { type: string }) => n.type === 'petty_cash_spent').map((n: { title: string }) => n.title)).toEqual([
        expect.stringContaining('Ramesh (site) paid Steel Traders'),
        expect.stringContaining('Ramesh (site) spent'),
      ]);

      const mine = (await as(sup.token).get(`${c}/my-petty-cash`).expect(200)).body.accounts[0];
      expect(mine).toMatchObject({ pettyCash: 3500, given: 5000, spent: 1500 });
      const ledger = (await as(owner.token).get(`${c}/parties/${staffId}/ledger`).expect(200)).body;
      expect(ledger.balance).toBe(3500);
      expect(ledger.status).toBe('advance_paid');
      expect(ledger.tabs.map((t: { key: string }) => t.key)).toEqual(['received', 'paid', 'expense']);
      expect(ledger.entries.find((e: { category: string }) => e.category === 'paid').title).toBe('Ramesh (site) → Steel Traders');
      const listed = (await as(owner.token).get(`${c}/parties`).expect(200)).body.find((p: { id: string }) => p.id === staffId);
      expect(listed).toMatchObject({ balance: 3500, spent: 1500, status: 'advance_paid' });
    });

    it('links an existing member when an Admin adds their mobile number later', async () => {
      const party = (await as(owner.token).post(`${company()}/parties`).send({ type: 'worker', name: 'PM Site Wallet', phone: '+91 91234 56789' }).expect(201)).body;
      expect(party.memberId).toBeNull();
      await as(owner.token).patch(`${company()}/members/${people.project_manager.memberId}`).send({ phone: '9123456789' }).expect(200);
      const mine = (await as(people.project_manager.token).get(`${c}/my-petty-cash`).expect(200)).body.accounts;
      expect(mine.map((a: { party: { id: string } }) => a.party.id)).toEqual([party.id]);
    });

    it('keeps another member out of petty cash that isn’t theirs', async () => {
      expect((await as(people.site_engineer.token).get(`${c}/my-petty-cash`).expect(200)).body.accounts).toEqual([]);
      await as(sup.token).get(`${c}/parties/${staffId}/ledger`).expect(403);
    });
  });

  describe('opening balances and export', () => {
    it('starts a party from its opening balance', async () => {
      const id = (await as(owner.token).post(`/companies/${owner.companyId}/parties`).send({ type: 'vendor', name: 'Old Supplier', openingBalance: -2500 }).expect(201)).body.id;
      const listed = (await as(owner.token).get(`${c}/parties`).expect(200)).body.find((p: { id: string }) => p.id === id);
      expect(listed).toMatchObject({ openingBalance: -2500, balance: -2500, status: 'to_pay' });
      expect((await as(owner.token).get(`${c}/parties/${id}/ledger`).expect(200)).body).toMatchObject({ balance: -2500, entries: [] });
    });

    it('exports parties and a ledger to Excel', async () => {
      const list = await as(owner.token).get(`${c}/parties/export`).expect(200);
      expect(list.headers['content-type']).toContain('spreadsheetml');
      const ledger = await as(owner.token).get(`${c}/parties/${vendorId}/ledger/export`).expect(200);
      expect(ledger.headers['content-disposition']).toContain('Steel-Traders-ledger.xlsx');
      await as(people.site_engineer.token).get(`${c}/parties/export`).expect(403);
    });
  });
});
