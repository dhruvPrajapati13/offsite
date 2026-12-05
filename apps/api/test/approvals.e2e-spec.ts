import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { auth, createTestApp, login, registerCompany, uniqueEmail, type Session } from './helpers.js';

const today = () => new Date().toISOString().slice(0, 10);

describe('Approvals and notifications (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let owner: Session;
  let c: string;
  let p: string;
  const people: Record<string, { token: string; memberId: string }> = {};
  const roles: Record<string, string> = {};

  beforeAll(async () => {
    app = await createTestApp();
    http = app.getHttpServer();
    owner = await registerCompany(app, 'Approval Builders');
    c = `/companies/${owner.companyId}`;
    const projectId = (await request(http).post(`${c}/projects`).set(auth(owner.token)).send({ name: 'Approval Site' }).expect(201)).body.id;
    p = `${c}/projects/${projectId}`;
    for (const r of (await request(http).get(`${c}/roles`).set(auth(owner.token)).expect(200)).body) roles[r.key] = r.id;
    for (const key of ['site_engineer', 'project_manager', 'accountant']) {
      const email = uniqueEmail(key);
      const invite = await request(http)
        .post(`${c}/members`)
        .set(auth(owner.token))
        .send({ name: key, email, roleId: roles[key], projectIds: [projectId] })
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
    patch: (url: string) => request(http).patch(url).set(auth(token)),
  });
  const expense = (token: string, amount: number) =>
    as(token).post(`${p}/transactions`).send({ type: 'expense', date: today(), amount, notes: `Expense ${amount}` }).expect(201);

  it('approves at once when no rule applies', async () => {
    const t = await expense(people.site_engineer.token, 500);
    expect(t.body.approvalStatus).toBe('approved');
  });

  it('validates rules and only lets Settings editors manage them', async () => {
    await as(owner.token).post(`${c}/approval-rules`).send({ docType: 'transaction', name: 'Bad', minAmount: 100, maxAmount: 50, levels: [{ roleId: roles.project_manager }] }).expect(400);
    await as(owner.token).post(`${c}/approval-rules`).send({ docType: 'transaction', name: 'No levels', levels: [] }).expect(400);
    await as(people.project_manager.token).post(`${c}/approval-rules`).send({ docType: 'transaction', name: 'PM', levels: [{ roleId: roles.project_manager }] }).expect(403);
    await as(owner.token)
      .post(`${c}/approval-rules`)
      .send({
        docType: 'transaction',
        name: 'Expenses from ₹10,000',
        minAmount: 10000,
        levels: [{ roleId: roles.project_manager }, { roleId: roles.accountant }],
      })
      .expect(201);
  });

  it('walks a large expense through two levels; pending entries do not count', async () => {
    const t = await expense(people.site_engineer.token, 15000);
    expect(t.body.approvalStatus).toBe('pending');
    expect(t.body.approval).toMatchObject({ status: 'pending', currentLevel: 1, waitingOn: 'Project Manager' });

    let totals = (await as(owner.token).get(`${p}/transactions`).expect(200)).body.summary;
    expect(totals.moneyOut).toBe(500);

    // The accountant is level 2 and can't jump ahead; the requester can't approve their own entry.
    expect((await as(people.accountant.token).get(`${c}/approvals`).expect(200)).body).toHaveLength(0);
    expect((await as(people.project_manager.token).get(`${c}/approvals/count`).expect(200)).body.pending).toBe(1);
    const pmNote = (await as(people.project_manager.token).get(`${c}/notifications`).expect(200)).body;
    expect(pmNote.unread).toBeGreaterThan(0);
    expect(pmNote.items[0].title).toContain('Approval needed');

    const [req] = (await as(people.project_manager.token).get(`${c}/approvals`).expect(200)).body;
    await as(people.accountant.token).post(`${c}/approvals/${req.id}/decision`).send({ decision: 'approve' }).expect(403);
    const step1 = await as(people.project_manager.token).post(`${c}/approvals/${req.id}/decision`).send({ decision: 'approve', comment: 'OK from site' }).expect(200);
    expect(step1.body.status).toBe('pending');
    expect(step1.body.request.steps.map((s: { status: string }) => s.status)).toEqual(['done', 'current']);

    const step2 = await as(people.accountant.token).post(`${c}/approvals/${req.id}/decision`).send({ decision: 'approve' }).expect(200);
    expect(step2.body.status).toBe('approved');
    totals = (await as(owner.token).get(`${p}/transactions`).expect(200)).body.summary;
    expect(totals.moneyOut).toBe(15500);

    const mine = (await as(people.site_engineer.token).get(`${c}/notifications`).expect(200)).body.items;
    expect(mine[0].title).toContain('Approved');
    await as(people.site_engineer.token).post(`${c}/notifications/read-all`).expect(204);
    expect((await as(people.site_engineer.token).get(`${c}/notifications/unread-count`).expect(200)).body.unread).toBe(0);
  });

  it('rejects, and an admin approval completes every level', async () => {
    const t1 = await expense(people.site_engineer.token, 20000);
    const [r1] = (await as(people.project_manager.token).get(`${c}/approvals`).expect(200)).body;
    await as(people.project_manager.token).post(`${c}/approvals/${r1.id}/decision`).send({ decision: 'reject', comment: 'No bill attached' }).expect(200);
    const detail = await as(people.site_engineer.token).get(`${p}/transactions/${t1.body.id}`).expect(200);
    expect(detail.body.approvalStatus).toBe('rejected');
    await as(people.project_manager.token).post(`${c}/approvals/${r1.id}/decision`).send({ decision: 'approve' }).expect(403);

    await expense(people.site_engineer.token, 30000);
    const [r2] = (await as(owner.token).get(`${c}/approvals`).expect(200)).body;
    const done = await as(owner.token).post(`${c}/approvals/${r2.id}/decision`).send({ decision: 'approve' }).expect(200);
    expect(done.body.status).toBe('approved');
  });

  it('lets a higher level skip ahead when the rule allows it', async () => {
    const rules = (await as(owner.token).get(`${c}/approval-rules`).expect(200)).body;
    const rule = rules[0];
    await as(owner.token)
      .patch(`${c}/approval-rules/${rule.id}`)
      .send({ ...rule, allowSkip: true, levels: rule.levels.map((l: { roleId: string }) => ({ roleId: l.roleId })) })
      .expect(200);
    await expense(people.site_engineer.token, 12000);
    const inbox = (await as(people.accountant.token).get(`${c}/approvals`).expect(200)).body;
    expect(inbox).toHaveLength(1);
    const res = await as(people.accountant.token).post(`${c}/approvals/${inbox[0].id}/decision`).send({ decision: 'approve' }).expect(200);
    expect(res.body.status).toBe('approved');
    expect(res.body.request.steps.map((s: { status: string }) => s.status)).toEqual(['skipped', 'done']);
  });

  it('notifies a new to-do assignee', async () => {
    await as(owner.token).post(`${p}/todos`).send({ title: 'Check scaffolding', assigneeId: people.site_engineer.memberId }).expect(201);
    const items = (await as(people.site_engineer.token).get(`${c}/notifications`).expect(200)).body.items;
    expect(items[0]).toMatchObject({ type: 'todo_assigned', read: false });
    expect(items[0].link).toContain('/todo?open=');
  });
});
