import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { auth, createTestApp, login, registerCompany, uniqueEmail, type Session } from './helpers.js';

const isoToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const shift = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const prevMonth = () => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

describe('Reports (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let owner: Session;
  let c: string;
  let projectA: string;
  let projectB: string;
  const people: Record<string, { token: string; memberId: string }> = {};
  const today = isoToday();
  const range = `from=${shift(today, -90)}&to=${today}`;

  const as = (token: string) => ({
    get: (url: string) => request(http).get(url).set(auth(token)),
    post: (url: string) => request(http).post(url).set(auth(token)),
    patch: (url: string) => request(http).patch(url).set(auth(token)),
    put: (url: string) => request(http).put(url).set(auth(token)),
  });

  beforeAll(async () => {
    app = await createTestApp();
    http = app.getHttpServer();
    owner = await registerCompany(app, 'Report Builders');
    c = `/companies/${owner.companyId}`;
    const o = as(owner.token);
    projectA = (await o.post(`${c}/projects`).send({ name: 'Alpha Towers', estimatedBudget: 1000000 }).expect(201)).body.id;
    projectB = (await o.post(`${c}/projects`).send({ name: 'Beta Mall' }).expect(201)).body.id;

    const roles: Record<string, string> = {};
    for (const r of (await o.get(`${c}/roles`).expect(200)).body) roles[r.key] = r.id;
    for (const key of ['project_manager', 'hr', 'site_engineer']) {
      const email = uniqueEmail(key);
      const invite = await o.post(`${c}/members`).send({ name: key, email, roleId: roles[key], projectIds: [projectA] }).expect(201);
      people[key] = { token: (await login(app, email, invite.body.temporaryPassword)).accessToken, memberId: invite.body.memberId };
    }

    const client = (await o.post(`${c}/parties`).send({ type: 'client', name: 'Alpha Client' }).expect(201)).body.id;
    const vendor = (await o.post(`${c}/parties`).send({ type: 'vendor', name: 'Cement Vendor' }).expect(201)).body.id;
    const codes = Object.fromEntries((await o.get(`${c}/masters/cost-codes`).expect(200)).body.map((x: { code: string; id: string }) => [x.code, x.id]));
    const tx = (projectId: string, body: object) => o.post(`${c}/projects/${projectId}/transactions`).send(body).expect(201);
    await tx(projectA, { type: 'sales_invoice', date: shift(today, -40), partyId: client, reference: 'INV-1', gstRate: 18, items: [{ description: 'RA bill 1', quantity: 1, rate: 100000 }] });
    await tx(projectA, { type: 'purchase', date: shift(today, -70), partyId: vendor, costCodeId: codes['CC-01'], reference: 'B-9', gstRate: 12, items: [{ description: 'Cement', quantity: 100, rate: 500 }] });
    await tx(projectB, { type: 'expense', date: today, amount: 2000, costCodeId: codes['CC-07'], notes: 'Tea' });
    await tx(projectA, { type: 'payment_out', date: shift(today, -10), partyId: vendor, amount: 20000 });
    await tx(projectA, { type: 'payment_in', date: shift(today, -5), partyId: client, amount: 18000 });
  });

  afterAll(async () => {
    await app.close();
  });

  it('lists only the reports each role may run', async () => {
    const all = (await as(owner.token).get(`${c}/reports`).expect(200)).body;
    expect(all.map((g: { group: string }) => g.group)).toEqual(['sales', 'boq', 'payments', 'progress', 'purchase', 'parties', 'materials', 'team']);
    const keys = (body: { reports: { key: string }[] }[]) => body.flatMap((g) => g.reports.map((r) => r.key));

    const hr = keys((await as(people.hr.token).get(`${c}/reports`).expect(200)).body);
    expect(hr).toContain('attendance-register');
    expect(hr).toContain('salary-register');
    expect(hr).not.toContain('sales-register');
    expect(hr).not.toContain('task-report');

    const pm = keys((await as(people.project_manager.token).get(`${c}/reports`).expect(200)).body);
    expect(pm).toEqual(expect.arrayContaining(['sales-register', 'task-report', 'attendance-register']));
    expect(pm).not.toContain('salary-register');
    for (const key of ['account-statement', 'payment-requests']) {
      expect(pm).not.toContain(key);
      await as(people.project_manager.token).get(`${c}/reports/${key}`).expect(403);
    }

    // Site engineers have no Reports access at all; no role reaches a report it can't see.
    await as(people.site_engineer.token).get(`${c}/reports`).expect(403);
    await as(people.hr.token).get(`${c}/reports/sales-register`).expect(403);
    await as(owner.token).get(`${c}/reports/no-such-report`).expect(404);
  });

  it('builds the sales register and GST summary with CGST + SGST', async () => {
    const sales = (await as(owner.token).get(`${c}/reports/sales-register?${range}`).expect(200)).body;
    expect(sales.rows).toHaveLength(1);
    expect(sales.totals).toMatchObject({ subtotal: 100000, cgst: 9000, sgst: 9000, total: 118000 });
    expect(sales.filterSummary).toContain('All projects');

    const gst = (await as(owner.token).get(`${c}/reports/gst-summary?${range}`).expect(200)).body;
    // Output 9,000 + 9,000 on sales; input 3,000 + 3,000 on the 12% bill; the expense carries no GST.
    expect(gst.totals).toMatchObject({ outCgst: 9000, outSgst: 9000, inCgst: 3000, inSgst: 3000, net: 12000 });
  });

  it('splits cost by cost code, and limits it to the projects a member can open', async () => {
    const all = (await as(owner.token).get(`${c}/reports/expense-by-cost-code?${range}`).expect(200)).body;
    const by = Object.fromEntries(all.rows.map((r: { costCode: string; total: number }) => [r.costCode, r.total]));
    expect(by['CC-01 Civil work']).toBe(50000);
    expect(by['CC-07 Site overheads']).toBe(2000);
    expect(all.totals.total).toBe(52000);

    // The project manager can see Alpha Towers but neither office expenses nor Beta Mall.
    await as(owner.token).post(`${c}/finance/transactions`).send({ type: 'expense', date: today, amount: 300, notes: 'Office' }).expect(201);
    const pm = (await as(people.project_manager.token).get(`${c}/reports/expense-by-cost-code?${range}`).expect(200)).body;
    expect(pm.totals.total).toBe(50000);
    await as(people.project_manager.token).get(`${c}/reports/expense-by-cost-code?${range}&projectId=${projectB}`).expect(400);
  });

  it('ages receivables and payables FIFO into buckets', async () => {
    const pay = (await as(owner.token).get(`${c}/reports/payables-ageing?to=${today}`).expect(200)).body;
    // Bill of 56,000 from 70 days ago, 20,000 paid → 36,000 in 61–90 days.
    expect(pay.rows).toEqual([expect.objectContaining({ party: 'Cement Vendor', d61_90: 36000, total: 36000, d0_30: 0 })]);
    const rec = (await as(owner.token).get(`${c}/reports/receivables-ageing?to=${today}`).expect(200)).body;
    // Invoice of 1,18,000 from 40 days ago, 18,000 received → 1,00,000 in 31–60 days.
    expect(rec.rows).toEqual([expect.objectContaining({ party: 'Alpha Client', d31_60: 100000, total: 100000 })]);
  });

  it('needs a party for a statement, then shows a running balance', async () => {
    const res = await as(owner.token).get(`${c}/reports/party-statement?${range}`).expect(400);
    expect(res.body.errors[0].path).toBe('partyId');
    const parties = (await as(owner.token).get(`${c}/parties?type=vendor`).expect(200)).body;
    const st = (await as(owner.token).get(`${c}/reports/party-statement?${range}&partyId=${parties[0].id}`).expect(200)).body;
    expect(st.rows.map((r: { balance: number }) => r.balance)).toEqual([0, -56000, -36000]);
    expect(st.totals).toMatchObject({ type: 'Closing balance', balance: -36000 });
  });

  it('builds the attendance register from entries, holidays and week-offs', async () => {
    await as(people.hr.token)
      .put(`${c}/team/attendance`)
      .send({ date: today, entries: [{ memberId: owner.memberId, status: 'present', overtimeHours: 2 }, { memberId: people.hr.memberId, status: 'half_day' }] })
      .expect(200);
    const reg = (await as(people.hr.token).get(`${c}/reports/attendance-register?month=${today.slice(0, 7)}`).expect(200)).body;
    const ownerRow = reg.rows.find((r: { name: string }) => r.name === 'Owner Person');
    expect(ownerRow[`d${today.slice(8)}`]).toBe('P');
    expect(ownerRow).toMatchObject({ present: 1, ot: 2 });
    // Sundays are the default weekly off.
    expect(ownerRow.week_off).toBeGreaterThanOrEqual(4);
    expect(reg.rows.find((r: { name: string }) => r.name === 'hr')).toMatchObject({ half_day: 1 });
  });

  it('lists a payroll run in the salary register', async () => {
    const empty = (await as(people.hr.token).get(`${c}/reports/salary-register`).expect(200)).body;
    expect(empty.rows).toHaveLength(0);
    await as(owner.token).patch(`${c}/payroll/staff/${owner.memberId}`).send({ wageType: 'monthly', monthlySalary: 30000 }).expect(200);
    await as(owner.token).post(`${c}/payroll/runs`).send({ month: prevMonth() }).expect(201);
    const reg = (await as(people.hr.token).get(`${c}/reports/salary-register`).expect(200)).body;
    expect(reg.rows).toEqual([expect.objectContaining({ name: 'Owner Person' })]);
    expect(reg.filterSummary).toContain('latest run');
    expect(reg.totals.net).toBe(reg.rows[0].net);
  });

  it('exports Excel and keeps other companies out', async () => {
    const xlsx = await as(owner.token).get(`${c}/reports/sales-register/export?${range}`).expect(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
    expect(xlsx.headers['content-disposition']).toContain('sales-register-');
    const other = await registerCompany(app, 'Other Co');
    await as(other.token).get(`${c}/reports`).expect(404);
    const theirs = (await as(other.token).get(`/companies/${other.companyId}/reports/sales-register?${range}`).expect(200)).body;
    expect(theirs.rows).toHaveLength(0);
    await as(other.token).get(`/companies/${other.companyId}/reports/task-report?projectId=${projectA}`).expect(400);
  });
});
