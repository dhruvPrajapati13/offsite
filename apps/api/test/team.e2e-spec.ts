import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { addDaysIso, weekday } from '@offsite/shared';
import { auth, createTestApp, login, registerCompany, uniqueEmail, type Session } from './helpers.js';

const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

describe('Team Schedule (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let owner: Session;
  let c: string;
  let projectId: string;
  const today = localToday();
  const people: Record<string, { token: string; memberId: string }> = {};

  // A past Sunday (week-off) and the Friday before it (made a holiday).
  let sunday = addDaysIso(today, -1);
  while (weekday(sunday) !== 0) sunday = addDaysIso(sunday, -1);
  const friday = addDaysIso(sunday, -2);
  // Monday and Tuesday at least a week ahead, for leave.
  let monday = addDaysIso(today, 7);
  while (weekday(monday) !== 1) monday = addDaysIso(monday, 1);
  const tuesday = addDaysIso(monday, 1);

  beforeAll(async () => {
    app = await createTestApp();
    http = app.getHttpServer();
    owner = await registerCompany(app, 'Team Builders');
    c = `/companies/${owner.companyId}`;
    projectId = (await request(http).post(`${c}/projects`).set(auth(owner.token)).send({ name: 'Tower A' }).expect(201)).body.id;
    const roles: Record<string, string> = {};
    for (const r of (await request(http).get(`${c}/roles`).set(auth(owner.token)).expect(200)).body) roles[r.key] = r.id;
    for (const key of ['site_engineer', 'project_manager', 'hr', 'accountant']) {
      const email = uniqueEmail(key);
      const invite = await request(http)
        .post(`${c}/members`)
        .set(auth(owner.token))
        .send({ name: `Person ${key}`, email, roleId: roles[key], projectIds: [projectId] })
        .expect(201);
      people[key] = { token: (await login(app, email, invite.body.temporaryPassword)).accessToken, memberId: invite.body.memberId };
    }
  });

  afterAll(async () => {
    await app.close();
  });

  const as = (token: string) => ({
    get: (url: string) => request(http).get(url).set(auth(token)),
    post: (url: string) => request(http).post(url).set(auth(token)),
    put: (url: string) => request(http).put(url).set(auth(token)),
    patch: (url: string) => request(http).patch(url).set(auth(token)),
    del: (url: string) => request(http).delete(url).set(auth(token)),
  });

  it('applies the day-status rule: entry, then holiday, then week-off', async () => {
    await as(owner.token).post(`${c}/team/holidays`).send({ date: friday, name: 'Founders day' }).expect(201);
    await as(owner.token)
      .put(`${c}/team/attendance`)
      .send({ date: friday, entries: [{ memberId: people.hr.memberId, status: 'present', projectId }] })
      .expect(200);
    const fri = await as(owner.token).get(`${c}/team/attendance?date=${friday}`).expect(200);
    expect(fri.body.holiday).toBe('Founders day');
    const status = (body: { rows: { member: { id: string }; status: string | null }[] }, id: string) => body.rows.find((r) => r.member.id === id)!.status;
    expect(status(fri.body, people.hr.memberId)).toBe('present');
    expect(status(fri.body, people.site_engineer.memberId)).toBe('holiday');
    const sun = await as(owner.token).get(`${c}/team/attendance?date=${sunday}`).expect(200);
    expect(status(sun.body, people.site_engineer.memberId)).toBe('week_off');

    const register = await as(owner.token).get(`${c}/team/register?month=${friday.slice(0, 7)}`).expect(200);
    const hrRow = register.body.rows.find((r: { member: { id: string } }) => r.member.id === people.hr.memberId);
    const idx = register.body.days.findIndex((d: { date: string }) => d.date === friday);
    expect(hrRow.statuses[idx]).toBe('present');
    const xlsx = await as(owner.token).get(`${c}/team/register/export?month=${friday.slice(0, 7)}`).expect(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
  });

  it('lets a member punch in and out once a day', async () => {
    const se = as(people.site_engineer.token);
    const before = await se.get(`${c}/team/me/today`).expect(200);
    expect(before.body).toMatchObject({ canPunchIn: true, canPunchOut: false });
    const after = await se.post(`${c}/team/me/punch-in`).send({ projectId }).expect(200);
    expect(after.body).toMatchObject({ status: 'present', canPunchIn: false, canPunchOut: true, project: { id: projectId } });
    await se.post(`${c}/team/me/punch-in`).send({}).expect(400);
    const out = await se.post(`${c}/team/me/punch-out`).expect(200);
    expect(out.body.punchOut).toBeTruthy();
    await se.post(`${c}/team/me/punch-out`).expect(400);
    // Someone who hasn't punched in can't punch out.
    await as(people.accountant.token).post(`${c}/team/me/punch-out`).expect(400);
    const month = await se.get(`${c}/team/me/attendance?month=${today.slice(0, 7)}`).expect(200);
    expect(month.body.days.find((d: { date: string }) => d.date === today).status).toBe('present');
  });

  it('plans a roster and copies a week, only with projects the planner can open', async () => {
    const shift = await as(owner.token).post(`${c}/team/shifts`).send({ name: 'Site', startTime: '08:00', endTime: '17:00' }).expect(201);
    await as(owner.token).post(`${c}/team/shifts`).send({ name: 'Bad', startTime: '25:00', endTime: '17:00' }).expect(400);
    await as(owner.token)
      .put(`${c}/team/roster`)
      .send({ entries: [{ memberId: people.site_engineer.memberId, date: today, projectId, shiftId: shift.body.id }] })
      .expect(200);
    const other = await registerCompany(app, 'Other Co');
    const foreign = (await request(http).post(`/companies/${other.companyId}/projects`).set(auth(other.token)).send({ name: 'Theirs' }).expect(201)).body.id;
    await as(owner.token).put(`${c}/team/roster`).send({ entries: [{ memberId: people.site_engineer.memberId, date: today, projectId: foreign }] }).expect(400);

    const week = await as(owner.token).get(`${c}/team/roster?from=${today}&to=${addDaysIso(today, 6)}`).expect(200);
    expect(week.body.entries).toEqual([expect.objectContaining({ memberId: people.site_engineer.memberId, date: today, project: expect.objectContaining({ id: projectId }) })]);
    await as(owner.token).get(`${c}/team/roster?from=${today}&to=${addDaysIso(today, 40)}`).expect(400);

    const copy = await as(owner.token).post(`${c}/team/roster/copy-week`).send({ weekStart: addDaysIso(today, 7) }).expect(201);
    expect(copy.body.copied).toBe(1);
    const again = await as(owner.token).post(`${c}/team/roster/copy-week`).send({ weekStart: addDaysIso(today, 7) }).expect(201);
    expect(again.body.copied).toBe(0);
  });

  it('marks a team in bulk and lets a supervisor punch in a crew', async () => {
    await as(people.project_manager.token).put(`${c}/team/attendance`).send({ date: addDaysIso(today, 1), entries: [{ memberId: people.hr.memberId, status: 'present' }] }).expect(400);
    const saved = await as(people.project_manager.token)
      .put(`${c}/team/attendance`)
      .send({
        date: today,
        entries: [
          { memberId: people.accountant.memberId, status: 'absent' },
          { memberId: owner.memberId, status: 'half_day', overtimeHours: 1 },
        ],
      })
      .expect(200);
    expect(saved.body.totals).toMatchObject({ absent: 1, half_day: 1 });

    const crew = await as(people.project_manager.token)
      .post(`${c}/team/attendance/punch`)
      .send({ memberIds: [people.hr.memberId, people.site_engineer.memberId], action: 'in', projectId })
      .expect(200);
    // The site engineer already punched in today.
    expect(crew.body).toMatchObject({ done: 1, skipped: ['Person site_engineer'] });

    const cleared = await as(people.project_manager.token).put(`${c}/team/attendance`).send({ date: today, entries: [{ memberId: people.accountant.memberId, status: null }] }).expect(200);
    expect(cleared.body.rows.find((r: { member: { id: string } }) => r.member.id === people.accountant.memberId).status).toBeNull();
  });

  it('runs leave through HR approval, then marks the days and reduces the balance', async () => {
    const casual = await as(owner.token).post(`${c}/team/leave-types`).send({ name: 'Casual leave', code: 'cl', yearlyQuota: 2, paid: true }).expect(201);
    const lop = await as(owner.token).post(`${c}/team/leave-types`).send({ name: 'Loss of pay', code: 'LOP', paid: false }).expect(201);
    const se = as(people.site_engineer.token);

    await se.post(`${c}/team/me/leave`).send({ leaveTypeId: casual.body.id, fromDate: monday, toDate: tuesday, halfDay: true }).expect(400);
    const applied = await se.post(`${c}/team/me/leave`).send({ leaveTypeId: casual.body.id, fromDate: monday, toDate: tuesday, reason: 'Family function' }).expect(201);
    expect(applied.body).toMatchObject({ status: 'pending', days: 2, waitingOn: 'HR' });

    let mine = await se.get(`${c}/team/me/leave?year=${monday.slice(0, 4)}`).expect(200);
    const cl = () => mine.body.balances.find((b: { leaveType: { id: string } }) => b.leaveType.id === casual.body.id);
    expect(cl()).toMatchObject({ quota: 2, pending: 2, available: 0 });

    // Overlap and balance checks.
    const overlap = await se.post(`${c}/team/me/leave`).send({ leaveTypeId: lop.body.id, fromDate: tuesday, toDate: tuesday }).expect(400);
    expect(overlap.body.errors[0].path).toBe('fromDate');
    const noBalance = await se.post(`${c}/team/me/leave`).send({ leaveTypeId: casual.body.id, fromDate: addDaysIso(monday, 2), toDate: addDaysIso(monday, 2) }).expect(400);
    expect(noBalance.body.message).toContain('Only 0');

    // HR approves from their inbox.
    const inbox = (await as(people.hr.token).get(`${c}/approvals`).expect(200)).body;
    const req = inbox.find((r: { docId: string }) => r.docId === applied.body.id);
    await as(people.hr.token).post(`${c}/approvals/${req.id}/decision`).send({ decision: 'approve' }).expect(200);

    const day = await as(owner.token).get(`${c}/team/attendance?date=${monday}`).expect(200);
    const row = day.body.rows.find((r: { member: { id: string } }) => r.member.id === people.site_engineer.memberId);
    expect(row).toMatchObject({ status: 'paid_leave', source: 'leave', leave: expect.objectContaining({ code: 'CL' }) });
    mine = await se.get(`${c}/team/me/leave?year=${monday.slice(0, 4)}`).expect(200);
    expect(cl()).toMatchObject({ used: 2, pending: 0, available: 0 });
    const notes = (await se.get(`${c}/notifications`).expect(200)).body.items;
    expect(notes[0]).toMatchObject({ type: 'approval_approved', link: expect.stringContaining('/team-schedule/leave?open=') });

    // Unpaid leave has no limit; a pending request can be cancelled by its owner.
    const unpaid = await se.post(`${c}/team/me/leave`).send({ leaveTypeId: lop.body.id, fromDate: addDaysIso(monday, 2), toDate: addDaysIso(monday, 2), halfDay: true }).expect(201);
    expect(unpaid.body).toMatchObject({ status: 'pending', days: 0.5 });
    await as(people.hr.token).del(`${c}/team/me/leave/${unpaid.body.id}`).expect(400);
    await se.del(`${c}/team/me/leave/${unpaid.body.id}`).expect(204);
    const all = await as(people.hr.token).get(`${c}/team/leave`).expect(200);
    expect(all.body.map((r: { id: string }) => r.id)).toEqual([applied.body.id]);
    const balances = await as(people.hr.token).get(`${c}/team/leave/balances?year=${monday.slice(0, 4)}`).expect(200);
    expect(balances.body.rows.length).toBeGreaterThanOrEqual(5);
  });

  it('enforces permissions and company isolation', async () => {
    await as(people.accountant.token).get(`${c}/team/staff`).expect(403);
    await as(people.accountant.token).get(`${c}/team/me/today`).expect(200);
    await as(people.site_engineer.token).post(`${c}/team/shifts`).send({ name: 'Night', startTime: '20:00', endTime: '05:00' }).expect(403);
    await as(people.site_engineer.token).patch(`${c}/team/staff/${people.hr.memberId}`).send({ designation: 'Boss' }).expect(403);
    const staff = await as(owner.token).patch(`${c}/team/staff/${people.site_engineer.memberId}`).send({ designation: 'Site engineer', staffType: 'site', joiningDate: '2025-04-01' }).expect(200);
    expect(staff.body.ok).toBe(true);
    const list = await as(people.project_manager.token).get(`${c}/team/staff`).expect(200);
    expect(list.body.find((m: { id: string }) => m.id === people.site_engineer.memberId)).toMatchObject({ designation: 'Site engineer', staffType: 'site', joiningDate: '2025-04-01' });

    const other = await registerCompany(app, 'Snoop Co');
    await as(other.token).get(`${c}/team/staff`).expect(404);
    await as(other.token).patch(`/companies/${other.companyId}/team/staff/${people.hr.memberId}`).send({ designation: 'x' }).expect(400);
  });
});
