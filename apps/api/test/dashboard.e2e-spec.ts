import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { auth, createTestApp, login, registerCompany, uniqueEmail, type Session } from './helpers.js';

function iso(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const today = () => iso(new Date());
const shift = (s: string, days: number) => {
  const d = new Date(`${s}T00:00:00`);
  d.setDate(d.getDate() + days);
  return iso(d);
};
/** First day of the month n months before this one. */
const monthStart = (n: number) => {
  const d = new Date();
  return iso(new Date(d.getFullYear(), d.getMonth() - n, 1));
};

describe('Dashboards (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let owner: Session;
  let c: string;
  let projectA: string;
  let projectB: string;
  let engineer: { token: string; memberId: string };
  let pm: { token: string; memberId: string };

  const as = (token: string) => ({
    get: (url: string) => request(http).get(url).set(auth(token)),
    post: (url: string) => request(http).post(url).set(auth(token)),
    put: (url: string) => request(http).put(url).set(auth(token)),
  });

  beforeAll(async () => {
    app = await createTestApp();
    http = app.getHttpServer();
    owner = await registerCompany(app, 'Dashboard Builders');
    c = `/companies/${owner.companyId}`;
    projectA = (await as(owner.token).post(`${c}/projects`).send({ name: 'Alpha Towers', estimatedBudget: 1000000 }).expect(201)).body.id;
    projectB = (await as(owner.token).post(`${c}/projects`).send({ name: 'Beta Mall' }).expect(201)).body.id;
    const roles = Object.fromEntries((await as(owner.token).get(`${c}/roles`).expect(200)).body.map((r: { key: string; id: string }) => [r.key, r.id]));
    for (const [key, target] of [
      ['site_engineer', 'engineer'],
      ['project_manager', 'pm'],
    ] as const) {
      const email = uniqueEmail(key);
      const invite = await as(owner.token).post(`${c}/members`).send({ name: `Person ${key}`, email, roleId: roles[key], projectIds: [projectA] }).expect(201);
      const s = { token: (await login(app, email, invite.body.temporaryPassword)).accessToken, memberId: invite.body.memberId };
      if (target === 'engineer') engineer = s;
      else pm = s;
    }

    // Money on project A: a ₹1,00,000 receipt, an ₹11,800 material bill (10,000 + 18% GST) with cost code, a ₹5,000 expense.
    const codes = (await as(owner.token).get(`${c}/masters/cost-codes`).expect(200)).body;
    const civil = codes.find((x: { code: string }) => x.code === 'CC-01').id;
    const client = (await as(owner.token).post(`${c}/parties`).send({ type: 'client', name: 'Alpha Client' }).expect(201)).body.id;
    const vendor = (await as(owner.token).post(`${c}/parties`).send({ type: 'vendor', name: 'Cement Co' }).expect(201)).body.id;
    const pA = `${c}/projects/${projectA}`;
    await as(owner.token).post(`${pA}/transactions`).send({ type: 'payment_in', date: today(), partyId: client, amount: 100000 }).expect(201);
    await as(owner.token)
      .post(`${pA}/transactions`)
      .send({ type: 'purchase', date: today(), partyId: vendor, costCodeId: civil, gstRate: 18, items: [{ description: 'Cement', quantity: 25, rate: 400 }] })
      .expect(201);
    await as(owner.token).post(`${pA}/transactions`).send({ type: 'expense', date: today(), amount: 5000 }).expect(201);
    // Project B money, which the engineer must never see.
    await as(owner.token).post(`${c}/projects/${projectB}/transactions`).send({ type: 'expense', date: today(), amount: 7777 }).expect(201);
  });

  afterAll(async () => {
    await app.close();
  });

  it('defaults to the last six months and fills the KPI and money blocks for an admin', async () => {
    const res = await as(owner.token).get(`${c}/dashboard`).expect(200);
    expect(res.body.range).toEqual({ from: monthStart(5), to: today() });
    expect(res.body.money.months).toHaveLength(6);
    // The client paid ₹1,00,000 with no invoice yet: an advance received, so it counts with payables (as in Finance).
    expect(res.body.kpis).toMatchObject({ activeProjects: 2, receivables: 0, payables: 111800 });
    expect(res.body.money.cumulativeIn.at(-1)).toBe(100000);
    expect(res.body.money.cumulativeOut.at(-1)).toBe(12777);
    expect(res.body.money.purchases.at(-1)).toBe(11800);
    const alpha = res.body.projects.find((p: { id: string }) => p.id === projectA);
    // Expense = bills + expenses (+ salaries): 11,800 + 5,000 against a ₹10,00,000 budget.
    expect(alpha).toMatchObject({ expense: 16800, expensePct: 1.68, moneyIn: 100000, moneyOut: 5000 });
    expect(res.body.activity.length).toBeGreaterThan(0);
    expect(res.body.salaryByStaffType).toEqual({ office: 0, site: 0, labour: 0 });
    expect(res.body.attendanceTrend.days).toHaveLength(30);
  });

  it('narrows charts and the projects table to a project', async () => {
    const res = await as(owner.token).get(`${c}/dashboard?projectId=${projectB}`).expect(200);
    expect(res.body.projects.map((p: { id: string }) => p.id)).toEqual([projectB]);
    expect(res.body.money.cumulativeOut.at(-1)).toBe(7777);
    expect(res.body.money.cumulativeIn.at(-1)).toBe(0);
    await as(owner.token).get(`${c}/dashboard?from=2026-05-01&to=2026-04-01`).expect(400);
  });

  it('gives a site engineer no money, payroll or company-wide numbers, and only their projects', async () => {
    const res = await as(engineer.token).get(`${c}/dashboard`).expect(200);
    expect(res.body.money).toBeNull();
    expect(res.body.salaryByStaffType).toBeNull();
    expect(res.body.kpis).toMatchObject({ cashAndBank: null, receivables: null, payables: null, netCash: null, payrollDue: null });
    expect(res.body.projects.map((p: { id: string }) => p.id)).toEqual([projectA]);
    expect(res.body.projects[0]).toMatchObject({ expense: null, moneyIn: null });
    // The engineer's own expense on project B doesn't exist; nothing from project B leaks into the feed.
    expect(JSON.stringify(res.body.activity)).not.toContain('7,777');
    // Asking for a project they can't open shows nothing.
    const other = await as(engineer.token).get(`${c}/dashboard?projectId=${projectB}`).expect(200);
    expect(other.body.projects).toEqual([]);
  });

  it("refuses roles without dashboard access and other companies' members", async () => {
    const outsider = await registerCompany(app, 'Other Co');
    await as(outsider.token).get(`${c}/dashboard`).expect(404);
    await as(outsider.token).get(`${c}/projects/${projectA}/dashboard`).expect(404);
    await as(engineer.token).get(`${c}/projects/${projectB}/dashboard`).expect(404);
  });

  it('builds the project dashboard: expense by cost code and cumulative progress', async () => {
    const pA = `${c}/projects/${projectA}`;
    // Two equal-length tasks; 50% of one done last month and the rest of it this month.
    const start = monthStart(1);
    const t1 = (await as(owner.token).post(`${pA}/tasks`).send({ name: 'Footings', startDate: start, endDate: shift(start, 9), plannedQty: 100 }).expect(201)).body.id;
    await as(owner.token).post(`${pA}/tasks`).send({ name: 'Columns', startDate: start, endDate: shift(start, 9), plannedQty: 100 }).expect(201);
    await as(owner.token).post(`${pA}/tasks/${t1}/progress`).send({ date: shift(start, 3), quantity: 50 }).expect(201);
    await as(owner.token).post(`${pA}/tasks/${t1}/progress`).send({ date: today(), quantity: 50 }).expect(201);

    const res = await as(pm.token).get(`${pA}/dashboard`).expect(200);
    const f = res.body.financial;
    expect(f).toMatchObject({ estimatedBudget: 1000000, salesInvoiced: 0, expense: 16800, moneyIn: 100000, moneyOut: 5000, receivables: 0, payables: 111800 });
    expect(f.projectBalance).toBe(95000);
    expect(f.netPosition).toBe(-16800); // 95,000 + 0 − 1,11,800
    expect(f.byCostCode).toEqual([
      { code: 'CC-01', name: 'Civil work', amount: 11800 },
      { code: '—', name: 'No cost code', amount: 5000 },
    ]);

    const o = res.body.operational;
    const lastMonth = start.slice(0, 7);
    const i = o.progress.months.indexOf(lastMonth);
    expect(o.progress.values[i]).toBe(25); // half of one of two equal tasks
    expect(o.progress.values.at(-1)).toBe(50); // one task complete
    expect(o.tasks).toMatchObject({ total: 2, completed: 1 });
    expect(o.labour.days).toHaveLength(30);
  });

  it('hides the financial block from a site engineer', async () => {
    const res = await as(engineer.token).get(`${c}/projects/${projectA}/dashboard`).expect(200);
    expect(res.body.financial).toBeNull();
    expect(res.body.operational.tasks.total).toBe(2);
    expect(res.body.operational.staffToday).not.toBeNull(); // site engineers can view Team Schedule
  });
});
