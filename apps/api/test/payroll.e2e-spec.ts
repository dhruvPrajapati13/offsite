import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { auth, createTestApp, login, registerCompany, uniqueEmail, type Session } from './helpers.js';

/**
 * November 2025: 30 days, Sundays on the 2nd, 9th, 16th, 23rd and 30th (the default week-off).
 * Staff attendance, holidays and accounts are written straight to the database: their own screens belong to
 * Team Schedule and Finance.
 */
const MONTH = '2025-11';
const day = (d: number) => `${MONTH}-${String(d).padStart(2, '0')}`;
const SUNDAYS = [2, 9, 16, 23, 30];
const HOLIDAY = 5;
const WORKING = Array.from({ length: 30 }, (_, i) => i + 1).filter((d) => !SUNDAYS.includes(d) && d !== HOLIDAY);
const isoToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const shift = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

describe('Payroll (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let prisma: PrismaService;
  let owner: Session;
  let c: string;
  let projectA: string;
  let projectB: string;
  let accountId: string;
  const people: Record<string, { token: string; memberId: string }> = {};
  const roles: Record<string, string> = {};
  let runId: string;

  const as = (token: string) => ({
    get: (url: string) => request(http).get(url).set(auth(token)),
    post: (url: string) => request(http).post(url).set(auth(token)),
    patch: (url: string) => request(http).patch(url).set(auth(token)),
    put: (url: string) => request(http).put(url).set(auth(token)),
    del: (url: string) => request(http).delete(url).set(auth(token)),
  });

  beforeAll(async () => {
    app = await createTestApp();
    http = app.getHttpServer();
    prisma = app.get(PrismaService);
    owner = await registerCompany(app, 'Payroll Builders');
    c = `/companies/${owner.companyId}`;
    projectA = (await as(owner.token).post(`${c}/projects`).send({ name: 'Tower A' }).expect(201)).body.id;
    projectB = (await as(owner.token).post(`${c}/projects`).send({ name: 'Tower B' }).expect(201)).body.id;
    for (const r of (await as(owner.token).get(`${c}/roles`).expect(200)).body) roles[r.key] = r.id;
    for (const key of ['accountant', 'hr', 'site_engineer']) {
      const email = uniqueEmail(key);
      const invite = await as(owner.token)
        .post(`${c}/members`)
        .send({ name: key === 'site_engineer' ? 'Ravi Site' : key, email, roleId: roles[key], projectIds: [projectA] })
        .expect(201);
      people[key] = { token: (await login(app, email, invite.body.temporaryPassword)).accessToken, memberId: invite.body.memberId };
    }
    accountId = (await prisma.account.create({ data: { companyId: owner.companyId, name: 'HDFC current', type: 'bank' } })).id;
    await prisma.holiday.create({ data: { companyId: owner.companyId, date: new Date(day(HOLIDAY)), name: 'Founders day' } });

    const mark = (memberId: string, d: number, status: string, projectId: string | null, overtimeHours = 0) =>
      prisma.staffAttendance.create({
        data: { companyId: owner.companyId, memberId, date: new Date(day(d)), status: status as never, projectId, overtimeHours },
      });
    // Owner: present except unpaid leave on the 10th, nothing on the 11th (absent), half day on the 12th at Tower B.
    for (const d of WORKING) {
      if (d === 10) await mark(owner.memberId, d, 'unpaid_leave', null);
      else if (d === 12) await mark(owner.memberId, d, 'half_day', projectB);
      else if (d !== 11) await mark(owner.memberId, d, 'present', projectA);
    }
    // Accountant: present every working day at the office.
    for (const d of WORKING) await mark(people.accountant.memberId, d, 'present', null);
    // Site engineer (daily wage): 20 days present (2 h overtime on three), one half day.
    for (const [i, d] of WORKING.slice(0, 21).entries()) {
      await mark(people.site_engineer.memberId, d, i === 20 ? 'half_day' : 'present', projectA, i < 3 ? 2 : 0);
    }
  });

  afterAll(async () => {
    await app.close();
  });

  describe('setup', () => {
    it('creates the Standard (PF + ESI) template on first use and validates templates', async () => {
      const list = await as(people.accountant.token).get(`${c}/payroll/templates`).expect(200);
      expect(list.body).toHaveLength(1);
      expect(list.body[0]).toMatchObject({ name: 'Standard (PF + ESI)', isDefault: true });
      await as(people.accountant.token)
        .post(`${c}/payroll/templates`)
        .send({ name: 'Bad', components: { earnings: [{ name: 'HRA', type: 'pct_basic', value: 40 }], deductions: [] } })
        .expect(400);
      await as(people.site_engineer.token).get(`${c}/payroll/templates`).expect(403);
    });

    it('saves pay details', async () => {
      const set = (memberId: string, body: object) => as(people.accountant.token).patch(`${c}/payroll/staff/${memberId}`).send(body);
      const bad = await set(owner.memberId, { wageType: 'monthly', pan: 'nope' }).expect(400);
      expect(bad.body.errors.map((e: { path: string }) => e.path)).toEqual(expect.arrayContaining(['monthlySalary', 'pan']));
      await set(owner.memberId, { wageType: 'monthly', monthlySalary: '30000', pan: 'abcde1234f', bankName: 'HDFC', bankAccount: '5010012345', ifsc: 'hdfc0001234' }).expect(200);
      await set(people.accountant.memberId, { wageType: 'monthly', monthlySalary: 18000 }).expect(200);
      await set(people.site_engineer.memberId, { wageType: 'daily', dailyRate: 800, overtimeRate: 100 }).expect(200);
      const staff = await as(people.accountant.token).get(`${c}/payroll/staff`).expect(200);
      const me = staff.body.find((s: { memberId: string }) => s.memberId === owner.memberId);
      expect(me).toMatchObject({ configured: true, pan: 'ABCDE1234F', ifsc: 'HDFC0001234', monthlySalary: 30000 });
      expect(staff.body.find((s: { memberId: string }) => s.memberId === people.hr.memberId).configured).toBe(false);
    });

    it('records a salary advance as money out', async () => {
      await as(people.accountant.token)
        .post(`${c}/payroll/advances`)
        .send({ memberId: people.site_engineer.memberId, date: day(15), amount: 5000, monthlyRecovery: 6000 })
        .expect(400);
      await as(people.accountant.token)
        .post(`${c}/payroll/advances`)
        .send({ memberId: people.site_engineer.memberId, date: day(15), amount: 5000, monthlyRecovery: 2000, accountId })
        .expect(201);
      const tx = await prisma.transaction.findFirst({ where: { companyId: owner.companyId, type: 'salary_advance' } });
      expect(tx).toMatchObject({ projectId: null, accountId, approvalStatus: 'approved' });
      expect(Number(tx!.total)).toBe(5000);
    });
  });

  describe('a monthly run', () => {
    it('refuses future months', async () => {
      const next = shift(isoToday(), 40).slice(0, 7);
      await as(people.accountant.token).post(`${c}/payroll/runs`).send({ month: next }).expect(400);
    });

    it('works out pay from attendance, week-offs, holidays and leave', async () => {
      const res = await as(people.accountant.token).post(`${c}/payroll/runs`).send({ month: MONTH }).expect(201);
      runId = res.body.id;
      expect(res.body).toMatchObject({ status: 'draft', people: 3 });
      const item = (memberId: string) => res.body.items.find((i: { memberId: string }) => i.memberId === memberId);

      // Owner: 21 present + ½ + 5 Sundays + 1 holiday = 27.5 of 30 days → ₹27,500.
      expect(item(owner.memberId)).toMatchObject({ presentDays: 21, halfDays: 1, unpaidLeaveDays: 1, absentDays: 1, weekOffDays: 5, holidayDays: 1, payableDays: 27.5, gross: 27500 });
      // PF 12% of basic 13,750 = 1,650 (under the cap), no ESI above ₹21,000, PT 200.
      expect(item(owner.memberId).deductions).toEqual([
        { name: 'Provident fund (PF)', amount: 1650 },
        { name: 'Professional tax', amount: 200 },
      ]);
      expect(item(owner.memberId).net).toBe(25650);

      // Accountant: full month at ₹18,000 → ESI applies. PF 1,080, ESI 135, PT 200.
      expect(item(people.accountant.memberId)).toMatchObject({ payableDays: 30, gross: 18000, totalDeductions: 1415, net: 16585 });

      // Site engineer (daily ₹800): 20.5 days = ₹16,400, 6 h × ₹100 overtime, advance recovery ₹2,000.
      expect(item(people.site_engineer.memberId)).toMatchObject({ payableDays: 20.5, gross: 16400, overtimePay: 600, totalDeductions: 1307, advanceRecovery: 2000, net: 13693 });

      await as(people.accountant.token).post(`${c}/payroll/runs`).send({ month: MONTH }).expect(400);
    });

    it('takes TDS and adjustments, and keeps them on recalculation', async () => {
      const run = (await as(people.accountant.token).get(`${c}/payroll/runs/${runId}`).expect(200)).body;
      const ownerItem = run.items.find((i: { memberId: string }) => i.memberId === owner.memberId);
      const res = await as(people.accountant.token)
        .patch(`${c}/payroll/runs/${runId}/items/${ownerItem.id}`)
        .send({ tds: '500', adjustment: 1000, note: 'Diwali bonus' })
        .expect(200);
      expect(res.body.items.find((i: { memberId: string }) => i.memberId === owner.memberId)).toMatchObject({ tds: 500, adjustment: 1000, net: 26150 });
      expect(res.body.totalNet).toBe(26150 + 16585 + 13693);

      const again = await as(people.accountant.token).post(`${c}/payroll/runs/${runId}/recalculate`).expect(201);
      expect(again.body.items.find((i: { memberId: string }) => i.memberId === owner.memberId)).toMatchObject({ tds: 500, net: 26150, note: 'Diwali bonus' });
    });

    it('needs approval when a rule applies, then pays and charges projects', async () => {
      await as(owner.token).post(`${c}/approval-rules`).send({ docType: 'payroll_run', name: 'Payroll', levels: [{ roleId: roles.hr }] }).expect(201);
      const submitted = await as(people.accountant.token).post(`${c}/payroll/runs/${runId}/submit`).expect(200);
      expect(submitted.body.status).toBe('pending_approval');
      // Locked while waiting.
      await as(people.accountant.token).post(`${c}/payroll/runs/${runId}/recalculate`).expect(400);
      await as(people.accountant.token).post(`${c}/payroll/runs/${runId}/pay`).send({ date: isoToday(), accountId }).expect(400);

      // Staff can't see their payslip until it's approved.
      const engineerItem = submitted.body.items.find((i: { memberId: string }) => i.memberId === people.site_engineer.memberId);
      await as(people.site_engineer.token).get(`${c}/payroll/items/${engineerItem.id}`).expect(404);

      const [req] = (await as(people.hr.token).get(`${c}/approvals`).expect(200)).body;
      expect(req.docType).toBe('payroll_run');
      await as(people.hr.token).post(`${c}/approvals/${req.id}/decision`).send({ decision: 'approve' }).expect(200);
      expect((await as(people.accountant.token).get(`${c}/payroll/runs/${runId}`).expect(200)).body.status).toBe('approved');

      const paid = await as(people.accountant.token).post(`${c}/payroll/runs/${runId}/pay`).send({ date: isoToday(), accountId, paymentMode: 'bank_transfer' }).expect(200);
      expect(paid.body).toMatchObject({ status: 'paid', account: { id: accountId } });

      const salaries = await prisma.transaction.findMany({ where: { companyId: owner.companyId, type: 'salary' } });
      const byProject = Object.fromEntries(salaries.map((t) => [t.projectId ?? 'office', Number(t.total)]));
      // Owner 26,150 split 21 : 0.5 between A and B; engineer all on A; accountant at the office.
      expect(byProject.office).toBe(16585);
      expect(byProject[projectB]).toBe(608.14);
      expect(byProject[projectA]).toBeCloseTo(25541.86 + 13693, 2);
      expect(salaries.every((t) => t.approvalStatus === 'approved' && t.accountId === accountId)).toBe(true);

      const advance = await prisma.salaryAdvance.findFirstOrThrow({ where: { memberId: people.site_engineer.memberId } });
      expect(Number(advance.recovered)).toBe(2000);

      // The project shows the salary as money out.
      const projects = (await as(owner.token).get(`${c}/projects`).expect(200)).body.items;
      expect(projects.find((p: { id: string }) => p.id === projectB).moneyOut).toBe(608.14);

      const notes = (await as(people.site_engineer.token).get(`${c}/notifications`).expect(200)).body.items;
      expect(notes[0].title).toBe('Your payslip for November 2025 is ready');
    });

    it('shows each person their own payslip only', async () => {
      const mine = (await as(people.site_engineer.token).get(`${c}/payroll/me/payslips`).expect(200)).body;
      expect(mine).toEqual([expect.objectContaining({ month: MONTH, monthLabel: 'November 2025', net: 13693, status: 'paid' })]);
      const slip = await as(people.site_engineer.token).get(`${c}/payroll/items/${mine[0].id}`).expect(200);
      expect(slip.body).toMatchObject({ employee: { name: 'Ravi Site' }, company: { name: 'Payroll Builders' }, net: 13693 });
      expect(slip.body.earnings.at(-1)).toEqual({ name: 'Overtime', amount: 600 });

      const run = (await as(people.accountant.token).get(`${c}/payroll/runs/${runId}`).expect(200)).body;
      const ownerItem = run.items.find((i: { memberId: string }) => i.memberId === owner.memberId);
      await as(people.site_engineer.token).get(`${c}/payroll/items/${ownerItem.id}`).expect(404);
      await as(people.accountant.token).get(`${c}/payroll/items/${ownerItem.id}`).expect(200);
    });

    it('exports the salary register and locks the paid run', async () => {
      const xlsx = await as(people.accountant.token).get(`${c}/payroll/runs/${runId}/export`).expect(200);
      expect(xlsx.headers['content-type']).toContain('spreadsheetml');
      await as(owner.token).del(`${c}/payroll/runs/${runId}`).expect(400);
      // Recovered advances can't be deleted.
      const [adv] = (await as(owner.token).get(`${c}/payroll/advances`).expect(200)).body;
      expect(adv).toMatchObject({ recovered: 2000, outstanding: 3000 });
      await as(owner.token).del(`${c}/payroll/advances/${adv.id}`).expect(400);
    });
  });

  describe('permissions and isolation', () => {
    it('keeps payroll to payroll roles and to the company', async () => {
      await as(people.site_engineer.token).get(`${c}/payroll/runs`).expect(403);
      await as(people.site_engineer.token).post(`${c}/payroll/runs`).send({ month: '2025-10' }).expect(403);
      // Accountants can create runs but not delete them.
      const draft = await as(people.accountant.token).post(`${c}/payroll/runs`).send({ month: '2025-10' }).expect(201);
      await as(people.accountant.token).del(`${c}/payroll/runs/${draft.body.id}`).expect(403);
      await as(owner.token).del(`${c}/payroll/runs/${draft.body.id}`).expect(204);

      const other = await registerCompany(app, 'Other Payroll Co');
      await as(other.token).get(`${c}/payroll/runs/${runId}`).expect(404);
      await as(other.token).get(`/companies/${other.companyId}/payroll/runs/${runId}`).expect(404);
    });
  });

  describe('labour contractor settlement', () => {
    it('bills unbilled labour wages once', async () => {
      const contractor = (await as(owner.token).post(`${c}/parties`).send({ type: 'labour_contractor', name: 'Mahesh Labour' }).expect(201)).body.id;
      const worker = (
        await as(owner.token).post(`${c}/workers`).send({ name: 'Ram', dailyWage: 900, partyId: contractor, projectId: projectA }).expect(201)
      ).body.id;
      const d1 = shift(isoToday(), -2);
      const d2 = shift(isoToday(), -1);
      for (const [d, status] of [
        [d1, 'present'],
        [d2, 'half_day'],
      ]) {
        await as(owner.token).put(`${c}/projects/${projectA}/attendance`).send({ date: d, entries: [{ workerId: worker, status }] }).expect(200);
      }
      const range = `from=${d1}&to=${d2}`;
      const before = (await as(people.accountant.token).get(`${c}/payroll/contractors?${range}`).expect(200)).body;
      expect(before).toEqual([expect.objectContaining({ partyId: contractor, projectId: projectA, manDays: 1.5, wages: 1350, settledWages: 0, workers: 1 })]);

      const settled = await as(people.accountant.token)
        .post(`${c}/payroll/contractors/settle`)
        .send({ partyId: contractor, projectId: projectA, from: d1, to: d2 })
        .expect(201);
      expect(settled.body).toMatchObject({ amount: 1350, manDays: 1.5 });
      const bill = await prisma.transaction.findFirstOrThrow({ where: { companyId: owner.companyId, type: 'purchase', partyId: contractor } });
      expect(Number(bill.total)).toBe(1350);

      await as(people.accountant.token).post(`${c}/payroll/contractors/settle`).send({ partyId: contractor, projectId: projectA, from: d1, to: d2 }).expect(400);
      const after = (await as(people.accountant.token).get(`${c}/payroll/contractors?${range}`).expect(200)).body;
      expect(after[0]).toMatchObject({ manDays: 0, wages: 0, settledManDays: 1.5, settledWages: 1350 });
      const history = (await as(people.accountant.token).get(`${c}/payroll/contractors/settlements`).expect(200)).body;
      expect(history[0]).toMatchObject({ partyName: 'Mahesh Labour', amount: 1350, billStatus: 'approved' });
    });

    it('frees the days again when the labour bill is deleted', async () => {
      const settlement = await prisma.labourSettlement.findFirstOrThrow({ where: { companyId: owner.companyId } });
      const bill = await prisma.transaction.findUniqueOrThrow({ where: { id: settlement.transactionId } });
      await as(owner.token).del(`${c}/projects/${bill.projectId}/transactions/${bill.id}`).expect(204);
      const d1 = shift(isoToday(), -2);
      const d2 = shift(isoToday(), -1);
      const again = (await as(people.accountant.token).get(`${c}/payroll/contractors?from=${d1}&to=${d2}`).expect(200)).body;
      expect(again[0]).toMatchObject({ manDays: 1.5, wages: 1350, settledWages: 0 });
    });
  });
});
