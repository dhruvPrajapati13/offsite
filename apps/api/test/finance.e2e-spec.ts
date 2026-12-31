import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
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
      const big = await as(people.project_manager.token).post(`/companies/${owner.companyId}/projects/${projectId}/transactions`).send({ type: 'expense', date: today(), amount: 60000, projectId, accountId: bankId }).expect(201);
      expect(big.body.approvalStatus).toBe('pending');
      expect(await balanceOf(bankId)).toBe(before);
      const pending = (await as(owner.token).get(`${c}/transactions?status=pending`).expect(200)).body.items;
      expect(pending[0]).toMatchObject({ id: big.body.id, waitingOn: 'Accountant' });

      const req = (await as(people.accountant.token).get(`/companies/${owner.companyId}/approvals/for/transaction/${big.body.id}`).expect(200)).body;
      await as(people.accountant.token).post(`/companies/${owner.companyId}/approvals/${req.id}/decision`).send({ decision: 'approve' }).expect(200);
      expect(await balanceOf(bankId)).toBe(before - 60000);
    });

    it('protects company finance even for roles with project finance permissions', async () => {
      for (const { token } of Object.values(people)) {
        for (const path of ['accounts', 'transfers', 'transactions', 'transactions/export', 'overview', 'parties', 'my-petty-cash', 'payment-requests']) {
          await as(token).get(`${c}/${path}`).expect(403);
        }
        await as(token).post(`${c}/accounts`).send({ name: 'Office', type: 'cash' }).expect(403);
        await as(token).post(`${c}/transactions`).send({ type: 'expense', date: today(), amount: 300 }).expect(403);
        await as(token).post(`${c}/payment-requests`).send({ amount: 100, purpose: 'Office', neededBy: today() }).expect(403);
      }
    });

    it('limits create-only members to their own entries and accessible projects', async () => {
      const site = people.site_engineer.token;
      const tx = (id: string) => `/companies/${owner.companyId}/projects/${id}/transactions`;
      await as(site).post(tx(projectId)).send({ type: 'expense', date: today(), amount: 300 }).expect(201);
      await as(site).post(tx(hiddenProjectId)).send({ type: 'expense', date: today(), amount: 300 }).expect(404);
      const mine = (await as(site).get(tx(projectId)).expect(200)).body;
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
      expect(res.body).toMatchObject({ status: 'pending', waitingOn: 'Admin', amount: 15000 });
      // Can't pay before approval.
      await as(owner.token).post(`${c}/payment-requests/${requestId}/pay`).send({ date: today(), accountId: bankId }).expect(400);
      const approvals = `/companies/${owner.companyId}/approvals`;
      const [req] = (await as(owner.token).get(approvals).expect(200)).body;
      // Project finance shows how far it got; deciding still needs company Finance.
      expect((await as(people.project_manager.token).get(`${approvals}/for/payment_request/${requestId}`).expect(200)).body).toMatchObject({ status: 'pending', canAct: false });
      await as(people.project_manager.token).post(`${approvals}/${req.id}/decision`).send({ decision: 'approve' }).expect(403);
      await as(owner.token).post(`${approvals}/${req.id}/decision`).send({ decision: 'approve' }).expect(200);
      expect((await as(owner.token).get(`${c}/payment-requests/${requestId}`).expect(200)).body.status).toBe('approved');
    });

    it('lists a project’s requests on the project: all with finance view, else only their own', async () => {
      const at = (id: string) => `/companies/${owner.companyId}/projects/${id}/payment-requests`;
      const site = as(people.site_engineer.token);
      const pm = as(people.project_manager.token);
      const other = (await pm.post(`${c}/payment-requests`).send({ projectId, amount: 700, purpose: 'Crane hire', neededBy: today() }).expect(201)).body.id;
      const office = (await as(owner.token).post(`${c}/payment-requests`).send({ amount: 50, purpose: 'Office tea', neededBy: today() }).expect(201)).body.id;
      const ids = (b: { items: { id: string }[] }) => b.items.map((r) => r.id);

      const mine = (await site.get(at(projectId)).expect(200)).body;
      expect(ids(mine)).toEqual([requestId]);
      expect(mine).toMatchObject({ ownOnly: true, totals: { toPay: 15000, pending: 0 } });
      const all = (await pm.get(at(projectId)).expect(200)).body;
      expect(ids(all)).toEqual([other, requestId]);
      expect(all.ownOnly).toBe(false);
      expect(ids((await pm.get(`${at(projectId)}?status=pending`).expect(200)).body)).toEqual([other]);
      const sheet = async (who: typeof pm) => {
        const wb = new ExcelJS.Workbook();
        const file = await who.get(`${at(projectId)}/export`).responseType('blob').expect(200);
        await wb.xlsx.load(file.body);
        const details = (wb.worksheets[0].getRow(1).values as string[]).indexOf('Details');
        return (wb.worksheets[0].getColumn(details).values as string[]).slice(2);
      };
      expect(await sheet(pm)).toEqual(['Crane hire', 'Advance for shuttering material']);
      expect(await sheet(site)).toEqual(['Advance for shuttering material']);

      // Their own opens, with its approval; someone else's, another project's and office ones don't.
      expect((await site.get(`${at(projectId)}/${requestId}`).expect(200)).body.status).toBe('approved');
      expect((await site.get(`/companies/${owner.companyId}/approvals/for/payment_request/${requestId}`).expect(200)).body.status).toBe('approved');
      await site.get(`${at(projectId)}/${other}`).expect(404);
      await site.get(`/companies/${owner.companyId}/approvals/for/payment_request/${other}`).expect(403);
      await pm.get(`${at(projectId)}/${office}`).expect(404);
      await pm.get(`/companies/${owner.companyId}/approvals/for/payment_request/${office}`).expect(403);
      await site.get(at(hiddenProjectId)).expect(404);

      // Only the person who raised it can withdraw it.
      await site.del(`${at(projectId)}/${other}`).expect(404);
      await as(people.accountant.token).del(`${at(projectId)}/${other}`).expect(403);
      await pm.del(`${at(projectId)}/${other}`).expect(204);
      await as(owner.token).del(`${c}/payment-requests/${office}`).expect(204);
      const bell = (await site.get(`/companies/${owner.companyId}/notifications`).expect(200)).body.items as { type: string; link: string | null }[];
      expect(bell.find((n) => n.type === 'approval_approved')?.link).toBe(`/c/${owner.companyId}/p/${projectId}/transaction?view=requests&open=${requestId}`);
    });

    it('records the payment when paid, once, and tells the requester', async () => {
      const before = await balanceOf(bankId);
      await as(people.site_engineer.token).post(`${c}/payment-requests/${requestId}/pay`).send({ date: today(), accountId: bankId }).expect(403);
      await as(people.accountant.token).post(`${c}/payment-requests/${requestId}/pay`).send({ date: today(), accountId: bankId }).expect(403);
      const paid = await as(owner.token)
        .post(`${c}/payment-requests/${requestId}/pay`)
        .send({ date: today(), accountId: bankId, paymentMode: 'bank_transfer', reference: 'UTR123' })
        .expect(200);
      expect(paid.body.status).toBe('paid');
      expect(paid.body.transactionId).toBeTruthy();
      await as(owner.token).post(`${c}/payment-requests/${requestId}/pay`).send({ date: today(), accountId: bankId }).expect(400);
      expect(await balanceOf(bankId)).toBe(before - 15000);

      const t = (await as(owner.token).get(`${c}/transactions/${paid.body.transactionId}`).expect(200)).body;
      expect(t).toMatchObject({ type: 'payment_out', total: 15000, approvalStatus: 'approved', notes: 'Advance for shuttering material', project: { id: projectId } });
      const notes = (await as(people.site_engineer.token).get(`/companies/${owner.companyId}/notifications`).expect(200)).body.items;
      expect(notes.some((n: { type: string }) => n.type === 'payment_request_paid')).toBe(true);
      await as(owner.token).del(`${c}/payment-requests/${requestId}`).expect(400);
    });

    it('reserves listing and withdrawing pending requests for admins', async () => {
      const r = await as(people.project_manager.token).post(`${c}/payment-requests`).send({ projectId, amount: 500, purpose: 'Diesel for generator', neededBy: today() }).expect(201);
      await as(people.site_engineer.token).get(`${c}/payment-requests`).expect(403);
      expect((await as(owner.token).get(`${c}/payment-requests`).expect(200)).body.items).toHaveLength(2);
      await as(people.project_manager.token).del(`${c}/payment-requests/${r.body.id}`).expect(403);
      await as(owner.token).del(`${c}/payment-requests/${r.body.id}`).expect(204);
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

  describe('Others (no party record)', () => {
    it('records payments and expenses with Others without keeping a balance', async () => {
      const tx = `/companies/${owner.companyId}/projects/${projectId}/transactions`;
      const before = (await as(owner.token).get(`${c}/overview`).expect(200)).body;
      const paid = (await as(owner.token).post(tx).send({ type: 'payment_out', date: today(), otherParty: true, amount: 700, accountId: cashId }).expect(201)).body;
      expect(paid).toMatchObject({ party: null, otherParty: true, total: 700, staffPaymentType: null });
      const after = (await as(owner.token).get(`${c}/overview`).expect(200)).body;
      expect(after.receivables).toBe(before.receivables);
      expect(after.payables).toBe(before.payables);
      expect(after.cash).toBe(before.cash - 700);

      // Editing can name the party after all.
      const named = (await as(owner.token).patch(`${tx}/${paid.id}`).send({ type: 'payment_out', date: today(), partyId: vendorId, amount: 700, accountId: cashId }).expect(200)).body;
      expect(named).toMatchObject({ party: { id: vendorId }, otherParty: false });
      await as(owner.token).del(`${tx}/${paid.id}`).expect(204);
    });

    it('counts a payment out to Others as project cost, once, everywhere', async () => {
      const company = `/companies/${owner.companyId}`;
      const pid = (await as(owner.token).post(`${company}/projects`).send({ name: 'Cost Site', estimatedBudget: 10000 }).expect(201)).body.id;
      const tx = `${company}/projects/${pid}/transactions`;
      const add = (body: object) => as(owner.token).post(tx).send({ date: today(), ...body }).expect(201);
      const codes = (await as(owner.token).get(`${company}/masters/cost-codes`).expect(200)).body;
      await add({ type: 'purchase', partyId: vendorId, items: [{ description: 'Sand', quantity: 1, rate: 1000 }] });
      await add({ type: 'payment_out', partyId: vendorId, amount: 1000 }); // settles the bill: not cost again
      await add({ type: 'expense', amount: 200 });
      await add({ type: 'payment_out', otherParty: true, amount: 300, costCodeId: codes[0].id });
      await add({ type: 'payment_in', otherParty: true, amount: 50 });

      const { summary } = (await as(owner.token).get(tx).expect(200)).body;
      expect(summary).toMatchObject({ expenses: 500, moneyOut: 1500, moneyIn: 50, purchases: 1000 });
      const f = (await as(owner.token).get(`${company}/projects/${pid}/dashboard`).expect(200)).body.financial;
      expect(f).toMatchObject({ expense: 1500, expensePct: 15, moneyOut: 1500 });
      expect(f.byCostCode).toContainEqual({ code: codes[0].code, name: codes[0].name, amount: 300 });
      expect(f.byCostCode.reduce((s: number, l: { amount: number }) => s + l.amount, 0)).toBe(1500);
      const dash = (await as(owner.token).get(`${company}/dashboard?projectId=${pid}`).expect(200)).body;
      expect(dash.projects.find((p: { id: string }) => p.id === pid)).toMatchObject({ expense: 1500 });

      const report = async (key: string) => (await as(owner.token).get(`${company}/reports/${key}?from=${today()}&to=${today()}&projectId=${pid}`).expect(200)).body.rows;
      expect((await report('budget-vs-actual'))[0]).toMatchObject({ purchases: 1000, expenses: 500, actual: 1500, variance: 8500 });
      expect((await report('project-payments'))[0]).toMatchObject({ paid: 1000, expenses: 500, net: -1450 });
      expect((await report('expense-by-cost-code')).reduce((s: number, r: { total: number }) => s + r.total, 0)).toBe(1500);
    });

    it('needs a party or Others for a payment, and a named party for a bill', async () => {
      const tx = `${c}/transactions`;
      for (const body of [
        { type: 'payment_out', amount: 10 },
        { type: 'payment_out', amount: 10, otherParty: true, partyId: vendorId },
        { type: 'purchase', otherParty: true, items: [{ description: 'Sand', quantity: 1, rate: 10 }] },
      ]) {
        const res = await as(owner.token).post(tx).send({ date: today(), ...body }).expect(400);
        expect(res.body.errors[0].path).toBe('partyId');
      }
    });

    it('pays a request for Others as an expense marked Others', async () => {
      const req = (await as(owner.token).post(`${c}/payment-requests`).send({ amount: 900, purpose: 'Day labour', projectId, otherParty: true, neededBy: today() }).expect(201)).body;
      expect(req).toMatchObject({ party: null, otherParty: true, status: 'pending' });
      const company = `/companies/${owner.companyId}`;
      const approval = (await as(owner.token).get(`${company}/approvals`).expect(200)).body.find((a: { docId: string }) => a.docId === req.id);
      await as(owner.token).post(`${company}/approvals/${approval.id}/decision`).send({ decision: 'approve' }).expect(200);
      const done = (await as(owner.token).post(`${c}/payment-requests/${req.id}/pay`).send({ date: today(), accountId: cashId }).expect(200)).body;
      const tx = (await as(owner.token).get(`${c}/transactions/${done.transactionId}`).expect(200)).body;
      expect(tx).toMatchObject({ type: 'expense', party: null, otherParty: true, total: 900 });
    });
  });

  describe('team roles on parties', () => {
    it('adds a staff party with a company role, linked to the picked team member', async () => {
      const company = `/companies/${owner.companyId}`;
      const engineer = people.site_engineer;
      // Anyone who can add parties can read the role names, without access to Settings.
      const options = (await as(engineer.token).get(`${company}/roles/options`).expect(200)).body;
      expect(options).toContainEqual({ id: roles.site_engineer, name: 'Supervisor' });

      const body = { type: 'staff', name: 'Engineer', roleId: roles.site_engineer, memberId: engineer.memberId, openingBalance: 250 };
      const party = (await as(owner.token).post(`${company}/parties`).send(body).expect(201)).body;
      expect(party).toMatchObject({ roleId: roles.site_engineer, memberId: engineer.memberId });
      const listed = (await as(owner.token).get(`${c}/parties`).expect(200)).body.find((p: { id: string }) => p.id === party.id);
      expect(listed).toMatchObject({ type: 'staff', role: { name: 'Supervisor' }, member: { id: engineer.memberId } });
      expect((await as(engineer.token).get(`${c}/my-petty-cash/options`).expect(200)).body.map((a: { id: string }) => a.id)).toContain(party.id);

      // The project's Party tab returns everything the edit form saves back.
      await as(owner.token).post(`${company}/projects/${projectId}/parties`).send({ partyId: party.id }).expect(204);
      const onProject = (await as(owner.token).get(`${company}/projects/${projectId}/parties`).expect(200)).body.find((p: { id: string }) => p.id === party.id);
      expect(onProject).toMatchObject({ role: { id: roles.site_engineer }, memberId: engineer.memberId });
      expect(Number(onProject.openingBalance)).toBe(250);

      // Another type drops the role and the link.
      const vendor = (await as(owner.token).patch(`${company}/parties/${party.id}`).send({ ...body, type: 'vendor' }).expect(200)).body;
      expect(vendor).toMatchObject({ roleId: null, memberId: null });
      await as(owner.token).del(`${company}/parties/${party.id}`).expect(204);
    });

    it('rejects a role or team member of another company', async () => {
      const other = await registerCompany(app, 'Someone Else Ltd');
      const otherRole = (await as(other.token).get(`/companies/${other.companyId}/roles/options`).expect(200)).body[0].id;
      const url = `/companies/${owner.companyId}/parties`;
      await as(owner.token).post(url).send({ type: 'staff', name: 'Wrong role', roleId: otherRole }).expect(400);
      const res = await as(owner.token).post(url).send({ type: 'staff', name: 'Wrong person', memberId: other.memberId }).expect(400);
      expect(res.body.errors[0].path).toBe('memberId');
    });
  });

  describe('party details and payment numbers', () => {
    const url = () => `/companies/${owner.companyId}/parties`;
    const upload = async () =>
      (await as(owner.token).post(`/companies/${owner.companyId}/attachments`).attach('file', Buffer.from('%PDF-1.4 test'), { filename: 'card.pdf', contentType: 'application/pdf' }).expect(201)).body.id as string;

    it('saves department, joining date, Aadhaar and PAN, and shows identity numbers only to those who can edit', async () => {
      const department = (await as(owner.token).post(`/companies/${owner.companyId}/masters/departments`).send({ name: 'Site team' }).expect(201)).body.id;
      const [aadhaarFile, panFile] = [await upload(), await upload()];
      const body = { type: 'worker', name: 'Ravi Mason', departmentId: department, joiningDate: '2026-11-03', aadhaar: '1234 5678 9012', pan: 'abcde1234f' };
      const next = (await as(owner.token).get(`${url()}/next-code`).expect(200)).body.code;
      const saved = (await as(owner.token).post(url()).send({ ...body, aadhaarFileIds: [aadhaarFile], panFileIds: [panFile] }).expect(201)).body;
      expect(saved).toMatchObject({ code: next, departmentId: department });
      expect(saved).not.toHaveProperty('aadhaar');

      const detail = (await as(owner.token).get(`${url()}/${saved.id}`).expect(200)).body;
      expect(detail).toMatchObject({ aadhaar: '123456789012', pan: 'ABCDE1234F', joiningDate: '2026-11-03', aadhaarFiles: [{ id: aadhaarFile }], panFiles: [{ id: panFile }] });
      await as(people.site_engineer.token).get(`${url()}/${saved.id}`).expect(403);
      for (const list of [url(), `${c}/parties`]) {
        const row = (await as(owner.token).get(list).expect(200)).body.find((p: { id: string }) => p.id === saved.id);
        expect(row.code).toBe(next);
        expect(JSON.stringify(row)).not.toMatch(/123456789012|ABCDE1234F/);
      }

      // Editing keeps the ID when it isn't sent, and drops a scan that was removed.
      await as(owner.token).patch(`${url()}/${saved.id}`).send({ ...body, aadhaarFileIds: [aadhaarFile], panFileIds: [] }).expect(200);
      expect((await as(owner.token).get(`${url()}/${saved.id}`).expect(200)).body).toMatchObject({ code: next, aadhaarFiles: [{ id: aadhaarFile }], panFiles: [] });

      for (const [field, value] of [['aadhaar', '1234'], ['pan', 'ABC'], ['departmentId', projectId]] as const) {
        const bad = await as(owner.token).post(url()).send({ ...body, [field]: value }).expect(400);
        expect(bad.body.errors[0].path).toBe(field);
      }

      // The party form doesn't show the department: one deleted since doesn't get in the way of an edit.
      await as(owner.token).del(`/companies/${owner.companyId}/masters/departments/${department}`).expect(204);
      await as(owner.token).patch(`${url()}/${saved.id}`).send({ ...body, name: 'Ravi Kumar' }).expect(200);
    });

    it('takes a party of another type, whose balance reads like a supplier’s', async () => {
      const other = (await as(owner.token).post(url()).send({ type: 'other', name: 'Village Panchayat' }).expect(201)).body;
      await as(owner.token).post(`${c}/transactions`).send({ type: 'payment_out', date: '2026-11-20', partyId: other.id, amount: 1200, paymentMode: 'cash' }).expect(201);
      expect((await as(owner.token).get(`${url()}?type=other`).expect(200)).body).toMatchObject([{ id: other.id, type: 'other' }]);
      const row = (await as(owner.token).get(`${c}/parties`).expect(200)).body.find((p: { id: string }) => p.id === other.id);
      expect(row).toMatchObject({ type: 'other', balance: 1200, paid: 1200 });
      const listed = (await as(owner.token).get(`/companies/${owner.companyId}/finance/parties`).expect(200)).body.find((p: { id: string }) => p.id === other.id);
      expect(listed).toMatchObject({ balance: 1200, status: 'advance_paid' });
    });

    it('numbers parties itself, takes a typed ID, and refuses one in use', async () => {
      const typed = (await as(owner.token).post(url()).send({ type: 'vendor', name: 'Typed ID', code: 'EMP-7' }).expect(201)).body;
      expect(typed.code).toBe('EMP-7');
      const clash = await as(owner.token).post(url()).send({ type: 'vendor', name: 'Clash', code: 'emp-7' }).expect(400);
      expect(clash.body.errors[0].path).toBe('code');
      const many = await Promise.all(Array.from({ length: 5 }, (_, i) => as(owner.token).post(url()).send({ type: 'vendor', name: `Together ${i}` }).expect(201)));
      expect(new Set(many.map((m) => m.body.code)).size).toBe(5);
    });

    it('marks a party inactive without losing its ledger', async () => {
      const id = (await as(owner.token).post(url()).send({ type: 'vendor', name: 'Old Supplier' }).expect(201)).body.id;
      await as(people.site_engineer.token).patch(`${url()}/${id}/active`).send({ active: false }).expect(403);
      await as(owner.token).patch(`${url()}/${id}/active`).send({ active: false }).expect(204);
      expect((await as(owner.token).get(url()).expect(200)).body.find((p: { id: string }) => p.id === id).active).toBe(false);
      await as(owner.token).get(`${c}/parties/${id}/ledger`).expect(200);
    });

    it('numbers payments in and out in one series, editable but unique', async () => {
      const pay = (body: object) => as(owner.token).post(`${c}/transactions`).send({ date: today(), partyId: vendorId, amount: 10, ...body });
      const next = (await as(owner.token).get(`${c}/transactions/next-number`).expect(200)).body.number;
      const out = (await pay({ type: 'payment_out' }).expect(201)).body;
      expect(out.number).toBe(next);
      const n = Number(next.slice(4));
      const received = (await pay({ type: 'payment_in' }).expect(201)).body;
      expect(received.number).toBe(`PAY-${n + 1}`);
      expect((await pay({ type: 'expense' }).expect(201)).body.number).toBeNull();
      expect((await pay({ type: 'payment_out', number: next }).expect(400)).body.errors[0].path).toBe('number');

      const edit = { type: 'payment_out', date: today(), partyId: vendorId, amount: 12 };
      expect((await as(owner.token).patch(`${c}/transactions/${out.id}`).send(edit).expect(200)).body.number).toBe(next);
      expect((await as(owner.token).patch(`${c}/transactions/${out.id}`).send({ ...edit, number: 'CB-9' }).expect(200)).body.number).toBe('CB-9');
      await as(owner.token).patch(`${c}/transactions/${out.id}`).send({ ...edit, number: received.number }).expect(400);
      for (const id of [out.id, received.id]) await as(owner.token).del(`${c}/transactions/${id}`).expect(204);
    });

    it('shows which site expenses the petty cash given has covered, oldest first', async () => {
      const staff = (await as(owner.token).post(url()).send({ type: 'staff', name: 'Site Boy' }).expect(201)).body.id;
      const post = (body: object) => as(owner.token).post(`${c}/transactions`).send(body).expect(201);
      await post({ type: 'payment_out', date: '2026-11-01', partyId: staff, amount: 1000, projectId });
      for (const [date, amount] of [['2026-11-02', 700], ['2026-11-03', 500], ['2026-11-04', 100]] as const) {
        await post({ type: 'expense', date, amount, chargedToPartyId: staff, projectId });
      }
      const ledger = (await as(owner.token).get(`${c}/parties/${staff}/ledger`).expect(200)).body;
      const statuses = ledger.entries.filter((e: { category: string }) => e.category === 'expense').map((e: { total: number; billStatus: string }) => [e.total, e.billStatus]);
      expect(statuses).toEqual([[100, 'unpaid'], [500, 'partly_paid'], [700, 'paid']]);
      expect(ledger.staff.pettyCash).toBe(-300);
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
      const mine = (await as(sup.token).get(`${c}/my-petty-cash/options`).expect(200)).body;
      expect(mine).toHaveLength(1);
      expect(mine[0]).toEqual({ id: staffId, name: 'Ramesh (site)', pettyCash: 5000 });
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

      const mine = (await as(sup.token).get(`${c}/my-petty-cash/options`).expect(200)).body[0];
      expect(mine).toMatchObject({ pettyCash: 3500 });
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
      const mine = (await as(people.project_manager.token).get(`${c}/my-petty-cash/options`).expect(200)).body;
      expect(mine.map((a: { id: string }) => a.id)).toEqual([party.id]);
    });

    it('keeps another member out of petty cash that isn’t theirs', async () => {
      expect((await as(people.site_engineer.token).get(`${c}/my-petty-cash/options`).expect(200)).body).toEqual([]);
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

  it('counts petty cash as money out once, when it is given', async () => {
    const boss = await registerCompany(app, 'Petty Builders');
    const base = `/companies/${boss.companyId}`;
    const get = async (path: string) => (await as(boss.token).get(`${base}${path}`).expect(200)).body;
    const party = async (type: string, name: string) => (await as(boss.token).post(`${base}/parties`).send({ type, name }).expect(201)).body.id as string;
    const site = (await as(boss.token).post(`${base}/projects`).send({ name: 'Petty Site', status: 'ongoing' }).expect(201)).body.id;
    const tx = (body: object) => as(boss.token).post(`${base}/projects/${site}/transactions`).send({ date: today(), ...body }).expect(201);
    const [holder, vendor] = [await party('staff', 'Cash Holder'), await party('vendor', 'Paint Shop')];
    for (const partyId of [holder, vendor]) await as(boss.token).post(`${base}/projects/${site}/parties`).send({ partyId }).expect(204);

    await tx({ type: 'payment_in', partyId: vendor, amount: 100 });
    await tx({ type: 'payment_out', partyId: holder, amount: 1000 });
    await tx({ type: 'expense', amount: 200, chargedToPartyId: holder });
    await tx({ type: 'payment_out', otherParty: true, amount: 50, chargedToPartyId: holder });
    await tx({ type: 'payment_out', partyId: vendor, amount: 150, chargedToPartyId: holder });
    await tx({ type: 'expense', amount: 30 });

    // Out: 1000 given + 30 spent directly. Cost: 200 + 50 + 30. The holder still has 600, the vendor was overpaid 50.
    for (const path of [`/projects/${site}/transactions`, '/finance/transactions']) {
      expect((await get(path)).summary).toMatchObject({ moneyIn: 100, moneyOut: 1030, net: -930, expenses: 280 });
    }
    expect(await get('/finance/overview')).toMatchObject({ thisMonth: { moneyIn: 100, moneyOut: 1030 }, receivables: 650, payables: 0 });

    const { financial } = await get(`/projects/${site}/dashboard`);
    expect(financial).toMatchObject({ expense: 280, moneyIn: 100, moneyOut: 1030, projectBalance: -930, receivables: 650, payables: 0, netPosition: -280 });
    expect(financial.monthly.moneyOut.at(-1)).toBe(1030);
    const company = await get('/dashboard');
    expect(company.projects.find((p: { id: string }) => p.id === site)).toMatchObject({ expense: 280, moneyOut: 1030 });
    expect(company.money.cumulativeOut.at(-1)).toBe(1030);
    expect(company.money).toMatchObject({ receivables: 650, payables: 0 });
    const projects = await get('/projects');
    expect((projects.items ?? projects).find((p: { id: string }) => p.id === site)).toMatchObject({ moneyIn: 100, moneyOut: 1030 });

    expect((await get(`/projects/${site}/parties`)).find((p: { id: string }) => p.id === holder).balance).toBe(600);
    const ledger = await get(`/projects/${site}/parties/${holder}/ledger`);
    expect(ledger.entries).toHaveLength(4);
    expect(ledger.balance).toBe(600);

    const range = `from=${today()}&to=${today()}`;
    expect((await get(`/reports/payments?${range}`)).totals).toMatchObject({ moneyIn: 100, moneyOut: 1030 });
    expect((await get(`/reports/project-payments?${range}`)).rows[0]).toMatchObject({ moneyIn: 100, paid: 1000, expenses: 30, net: -930 });
    expect((await get(`/reports/party-statement?${range}&partyId=${holder}`)).totals).toMatchObject({ debit: 1000, credit: 400, balance: 600 });
    expect((await get(`/reports/receivables-ageing?to=${today()}`)).rows.map((r: { party: string; total: number }) => [r.party, r.total])).toEqual([
      ['Cash Holder', 600],
      ['Paint Shop', 50],
    ]);
  });

  it('shows money given to a project member as a payment in on their side', async () => {
    const boss = await registerCompany(app, 'Two Sides Builders');
    const base = `/companies/${boss.companyId}`;
    const site = (await as(boss.token).post(`${base}/projects`).send({ name: 'Two Sides Site' }).expect(201)).body.id;
    const roleId = (await as(boss.token).get(`${base}/roles`).expect(200)).body.find((r: { key: string }) => r.key === 'site_engineer').id;
    const invite = async (name: string, projectIds: string[]) => {
      const email = uniqueEmail(name.toLowerCase());
      const res = await as(boss.token).post(`${base}/members`).send({ name, email, phone: '', roleId, projectIds }).expect(201);
      return { memberId: res.body.memberId as string, token: (await login(app, email, res.body.temporaryPassword)).accessToken };
    };
    const [dhruv, ansh] = [await invite('Dhruv', [site]), await invite('Ansh', [])];
    const tx = `${base}/projects/${site}/transactions`;

    // Everyone on the project can be paid without adding a party by hand; the party is made once.
    const names = async (q: string) => (await as(boss.token).get(`${base}/parties/team-members${q}`).expect(200)).body.map((m: { name: string }) => m.name);
    expect(await names(`?projectId=${site}`)).toEqual(['Dhruv']);
    expect(await names('')).toEqual(['Ansh', 'Dhruv']);
    const add = async () => (await as(boss.token).post(`${base}/parties/team-members`).send({ memberId: dhruv.memberId }).expect(201)).body.id as string;
    const [partyId, again] = await Promise.all([add(), add()]);
    expect(again).toBe(partyId);
    expect(await names(`?projectId=${site}`)).toEqual([]);
    expect((await as(boss.token).get(`${base}/parties`).expect(200)).body).toEqual([expect.objectContaining({ id: partyId, type: 'staff', name: 'Dhruv', memberId: dhruv.memberId })]);

    const paid = (await as(boss.token).post(tx).send({ type: 'payment_out', date: today(), partyId, amount: 2500 }).expect(201)).body;
    const returned = (await as(boss.token).post(tx).send({ type: 'payment_in', date: today(), partyId, amount: 100 }).expect(201)).body;
    expect(paid).toMatchObject({ type: 'payment_out', myType: null, viewOnly: false });
    const spent = (await as(dhruv.token).post(tx).send({ type: 'payment_out', date: today(), otherParty: true, amount: 400, chargedToPartyId: partyId }).expect(201)).body;

    for (const url of [tx, `${base}/finance/transactions`]) {
      const list = async (token: string, q = '') => (await as(token).get(`${url}${q}`).expect(200)).body.items as { id: string; type: string; myType: string | null; viewOnly: boolean; createdByName: string }[];
      // The Admin's books: out, in, out.
      const books = await list(boss.token);
      expect(books.find((t) => t.id === paid.id)).toMatchObject({ type: 'payment_out', myType: null });
      if (url !== tx) {
        await as(dhruv.token).get(url).expect(403);
        continue;
      }
      // Dhruv's side is the other way round, except for what he entered.
      const mine = await list(dhruv.token);
      expect(mine).toHaveLength(3);
      expect(mine.find((t) => t.id === paid.id)).toMatchObject({ myType: 'payment_in', viewOnly: true });
      expect(mine.find((t) => t.id === returned.id)).toMatchObject({ myType: 'payment_out', viewOnly: true });
      expect(mine.find((t) => t.id === spent.id)).toMatchObject({ type: 'payment_out', myType: null, viewOnly: false });
      // The type filter follows what each person sees.
      expect((await list(dhruv.token, '?type=payment_in')).map((t) => t.id)).toEqual([paid.id]);
      expect(new Set((await list(dhruv.token, '?type=payment_out')).map((t) => t.id))).toEqual(new Set([returned.id, spent.id]));
      expect((await list(boss.token, '?type=payment_in')).map((t) => t.id)).toEqual([returned.id]);
      expect((await as(dhruv.token).get(`${url}/${paid.id}`).expect(200)).body).toMatchObject({ myType: 'payment_in', total: 2500 });
    }
    // Others on the team don't see it.
    await as(ansh.token).get(tx).expect(404);
    await as(ansh.token).get(`${tx}/${paid.id}`).expect(404);

    // With edit and delete rights but no finance "view", they still can't change what others entered.
    const custom = (await as(boss.token).get(`${base}/roles`).expect(200)).body.find((r: { key: string }) => r.key === 'site_engineer');
    await as(boss.token).patch(`${base}/roles/${custom.id}`).send({ name: custom.name, permissions: { ...custom.permissions, finance: ['create', 'edit', 'delete'] } }).expect(200);
    for (const url of [tx, `${base}/finance/transactions`]) {
      await as(dhruv.token).patch(`${url}/${paid.id}`).send({ type: 'payment_out', date: today(), partyId, amount: 1 }).expect(url === tx ? 404 : 403);
      await as(dhruv.token).del(`${url}/${paid.id}`).expect(url === tx ? 404 : 403);
    }
    await as(dhruv.token).del(`${tx}/${spent.id}`).expect(204);
  });

  it('reads payment out to whoever gives and payment in to whoever receives, whatever their role', async () => {
    const boss = await registerCompany(app, 'Any Role Builders');
    const base = `/companies/${boss.companyId}`;
    const site = (await as(boss.token).post(`${base}/projects`).send({ name: 'Any Role Site' }).expect(201)).body.id;
    const role = (await as(boss.token).get(`${base}/roles`).expect(200)).body.find((r: { key: string }) => r.key === 'site_engineer');
    // Site engineers here can see the books too.
    await as(boss.token).patch(`${base}/roles/${role.id}`).send({ name: role.name, permissions: { ...role.permissions, finance: ['view', 'create'] } }).expect(200);
    const join = async (name: string) => {
      const email = uniqueEmail(name.toLowerCase());
      const res = await as(boss.token).post(`${base}/members`).send({ name, email, phone: '', roleId: role.id, projectIds: [site] }).expect(201);
      return { name, memberId: res.body.memberId as string, token: (await login(app, email, res.body.temporaryPassword)).accessToken };
    };
    const [dhruv, ansh] = [await join('Dhruv'), await join('Ansh')];
    const bossMember = (await as(dhruv.token).get(`${base}/parties/team-members?projectId=${site}`).expect(200)).body.find((m: { name: string }) => !['Dhruv', 'Ansh'].includes(m.name)).memberId;
    const partyOf = async (by: string, memberId: string) => (await as(by).post(`${base}/parties/team-members`).send({ memberId }).expect(201)).body.id as string;
    const tx = `${base}/projects/${site}/transactions`;
    const enter = async (by: string, type: string, partyId: string) =>
      (await as(by).post(tx).send({ type, date: today(), partyId, amount: 100 }).expect(201)).body.id as string;

    const dhruvParty = await partyOf(boss.token, dhruv.memberId);
    const bossToDhruv = await enter(boss.token, 'payment_out', dhruvParty);
    const dhruvToAnsh = await enter(dhruv.token, 'payment_out', await partyOf(dhruv.token, ansh.memberId));
    const dhruvToBoss = await enter(dhruv.token, 'payment_out', await partyOf(dhruv.token, bossMember));
    // Entered by the one who received.
    const anshFromDhruv = await enter(ansh.token, 'payment_in', dhruvParty);

    for (const url of [tx, `${base}/finance/transactions`]) {
      const reads = async (token: string, q = '') => {
        const items = (await as(token).get(`${url}${q}`).expect(200)).body.items as { id: string; type: string; myType: string | null }[];
        return Object.fromEntries(items.map((t) => [t.id, t.myType ?? t.type]));
      };
      if (url !== tx) {
        await as(dhruv.token).get(url).expect(403);
        await as(ansh.token).get(url).expect(403);
        continue;
      }
      expect(await reads(dhruv.token)).toEqual({ [bossToDhruv]: 'payment_in', [dhruvToAnsh]: 'payment_out', [dhruvToBoss]: 'payment_out', [anshFromDhruv]: 'payment_out' });
      expect(await reads(ansh.token)).toMatchObject({ [dhruvToAnsh]: 'payment_in', [anshFromDhruv]: 'payment_in' });
      expect(await reads(boss.token)).toMatchObject({ [bossToDhruv]: 'payment_out', [dhruvToBoss]: 'payment_in' });
      expect(await reads(dhruv.token, '?type=payment_in')).toEqual({ [bossToDhruv]: 'payment_in' });
      expect(Object.keys(await reads(boss.token, '?type=payment_in'))).toContain(dhruvToBoss);
    }
  });
});
