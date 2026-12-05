import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { auth, createTestApp, login, registerCompany, uniqueEmail, type Session } from './helpers.js';

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const shift = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

describe('Milestone 2 project work (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let owner: Session;
  let projectId: string;
  let otherProjectId: string;
  let engineer: { token: string; memberId: string };
  let p: string; // /companies/:id/projects/:projectId

  beforeAll(async () => {
    app = await createTestApp();
    http = app.getHttpServer();
    owner = await registerCompany(app, 'Beta Infra');
    const c = `/companies/${owner.companyId}`;
    projectId = (await request(http).post(`${c}/projects`).set(auth(owner.token)).send({ name: 'Main Site' }).expect(201)).body.id;
    otherProjectId = (await request(http).post(`${c}/projects`).set(auth(owner.token)).send({ name: 'Second Site' }).expect(201)).body.id;
    p = `${c}/projects/${projectId}`;

    const roles = await request(http).get(`${c}/roles`).set(auth(owner.token)).expect(200);
    const roleId = roles.body.find((r: { key: string }) => r.key === 'site_engineer').id;
    const email = uniqueEmail('site');
    const invite = await request(http)
      .post(`${c}/members`)
      .set(auth(owner.token))
      .send({ name: 'Site Person', email, roleId, projectIds: [projectId] })
      .expect(201);
    const session = await login(app, email, invite.body.temporaryPassword);
    engineer = { token: session.accessToken, memberId: invite.body.memberId };
  });

  afterAll(async () => {
    await app.close();
  });

  const as = (token: string) => ({
    get: (url: string) => request(http).get(url).set(auth(token)),
    post: (url: string) => request(http).post(url).set(auth(token)),
    patch: (url: string) => request(http).patch(url).set(auth(token)),
    put: (url: string) => request(http).put(url).set(auth(token)),
    del: (url: string) => request(http).delete(url).set(auth(token)),
  });

  describe('parties and transactions', () => {
    let vendorId: string;
    let clientId: string;

    it('creates parties and validates GSTIN', async () => {
      const c = `/companies/${owner.companyId}`;
      const bad = await as(owner.token).post(`${c}/parties`).send({ type: 'vendor', name: 'Bad GST', gstin: '123' }).expect(400);
      expect(bad.body.errors[0].path).toBe('gstin');
      vendorId = (await as(owner.token).post(`${c}/parties`).send({ type: 'vendor', name: 'Shree Cement Traders', gstin: '23aaaaa0000a1z5' }).expect(201)).body.id;
      clientId = (await as(owner.token).post(`${c}/parties`).send({ type: 'client', name: 'Patel Developers' }).expect(201)).body.id;
    });

    it('computes a purchase bill with CGST + SGST and links the party to the project', async () => {
      const res = await as(owner.token)
        .post(`${p}/transactions`)
        .send({
          type: 'purchase',
          date: today(),
          partyId: vendorId,
          gstRate: 18,
          items: [
            { description: 'OPC cement 53 grade', quantity: '100', unit: 'bags', rate: '385.50' },
            { description: 'Transport', quantity: 1, rate: 1200 },
          ],
        })
        .expect(201);
      // 100 × 385.50 + 1200 = 39,750; 9% each = 3,577.50
      expect(res.body).toMatchObject({ subtotal: 39750, cgst: 3577.5, sgst: 3577.5, total: 46905, gstRate: 18 });
      expect(res.body.items).toHaveLength(2);

      const parties = await as(owner.token).get(`${p}/parties`).expect(200);
      const vendor = parties.body.find((x: { id: string }) => x.id === vendorId);
      expect(vendor.balance).toBe(-46905); // we owe the vendor
    });

    it('rejects GST on payments and a bill without a party', async () => {
      const r1 = await as(owner.token).post(`${p}/transactions`).send({ type: 'payment_out', date: today(), partyId: vendorId, amount: 100, gstRate: 18 }).expect(400);
      expect(r1.body.errors.map((e: { path: string }) => e.path)).toContain('gstRate');
      const r2 = await as(owner.token).post(`${p}/transactions`).send({ type: 'purchase', date: today(), items: [{ description: 'x', quantity: 1, rate: 1 }] }).expect(400);
      expect(r2.body.errors.map((e: { path: string }) => e.path)).toContain('partyId');
    });

    it('keeps a running party ledger and project money totals', async () => {
      await as(owner.token).post(`${p}/transactions`).send({ type: 'payment_out', date: today(), partyId: vendorId, amount: 40000, paymentMode: 'bank_transfer' }).expect(201);
      await as(owner.token).post(`${p}/transactions`).send({ type: 'payment_in', date: today(), partyId: clientId, amount: 250000 }).expect(201);
      const ledger = await as(owner.token).get(`${p}/parties/${vendorId}/ledger`).expect(200);
      expect(ledger.body.balance).toBe(-6905);
      expect(ledger.body.entries.map((e: { credit: number; debit: number }) => [e.credit, e.debit])).toEqual([
        [46905, 0],
        [0, 40000],
      ]);

      const list = await as(owner.token).get(`${p}/transactions`).expect(200);
      expect(list.body.summary).toMatchObject({ moneyIn: 250000, moneyOut: 40000, purchases: 46905, inputGst: 7155 });
      const projects = await as(owner.token).get(`/companies/${owner.companyId}/projects`).expect(200);
      expect(projects.body.items.find((x: { id: string }) => x.id === projectId)).toMatchObject({ moneyIn: 250000, moneyOut: 40000 });
    });

    it('lets a site engineer record expenses but only see their own, without totals', async () => {
      const exp = await as(engineer.token)
        .post(`${p}/transactions`)
        .send({ type: 'expense', date: today(), amount: '1500', gstRate: 5, notes: 'Tea and snacks' })
        .expect(201);
      expect(exp.body).toMatchObject({ subtotal: 1500, cgst: 37.5, sgst: 37.5, total: 1575 });
      const list = await as(engineer.token).get(`${p}/transactions`).expect(200);
      expect(list.body.items).toHaveLength(1);
      expect(list.body.summary).toBeNull();
      expect(list.body.ownOnly).toBe(true);
      await as(engineer.token).del(`${p}/transactions/${exp.body.id}`).expect(403);
      await as(engineer.token).get(`${p}/parties/${vendorId}/ledger`).expect(403);
      // The engineer isn't on the second project.
      await as(engineer.token).get(`/companies/${owner.companyId}/projects/${otherProjectId}/transactions`).expect(404);
    });

    it('updates a bill, recomputing totals, and exports to Excel', async () => {
      const list = await as(owner.token).get(`${p}/transactions?type=purchase`).expect(200);
      const bill = list.body.items[0];
      const res = await as(owner.token)
        .patch(`${p}/transactions/${bill.id}`)
        .send({ type: 'purchase', date: bill.date, partyId: vendorId, gstRate: 12, items: [{ description: 'Steel', quantity: 2, rate: 1000 }] })
        .expect(200);
      expect(res.body).toMatchObject({ subtotal: 2000, cgst: 120, sgst: 120, total: 2240 });
      await as(owner.token).patch(`${p}/transactions/${bill.id}`).send({ type: 'expense', date: bill.date, amount: 5 }).expect(400);
      const xlsx = await as(owner.token).get(`${p}/transactions/export`).expect(200);
      expect(xlsx.headers['content-type']).toContain('spreadsheetml');
    });

    it("hides another company's transactions", async () => {
      const other = await registerCompany(app, 'Gamma Works');
      await as(other.token).get(`/companies/${owner.companyId}/projects/${projectId}/transactions`).expect(404);
      await as(other.token).get(`/companies/${other.companyId}/projects/${projectId}/transactions`).expect(404);
    });
  });

  describe('to-dos', () => {
    it('assigns, comments with a photo, and completes a to-do', async () => {
      const upload = await as(owner.token).post(`${p}/attachments`).attach('file', PNG, 'crack.png').expect(201);
      const todo = await as(owner.token)
        .post(`${p}/todos`)
        .send({ title: 'Fix crack in column C4', assigneeId: engineer.memberId, dueDate: shift(today(), -1), priority: 'high', attachmentIds: [upload.body.id] })
        .expect(201);
      expect(todo.body).toMatchObject({ overdue: true, assignee: { id: engineer.memberId }, priority: 'high' });
      expect(todo.body.attachments).toHaveLength(1);

      // The same upload can't be attached twice.
      await as(owner.token).post(`${p}/todos`).send({ title: 'Reuse', attachmentIds: [upload.body.id] }).expect(400);

      const withComment = await as(engineer.token).post(`${p}/todos/${todo.body.id}/comments`).send({ body: 'On it' }).expect(201);
      expect(withComment.body.comments[0]).toMatchObject({ body: 'On it', isMine: true });
      await as(engineer.token).post(`${p}/todos/${todo.body.id}/comments`).send({ body: '' }).expect(400);

      const mine = await as(engineer.token).get(`${p}/todos?mine=1`).expect(200);
      expect(mine.body).toHaveLength(1);
      const summary = await as(engineer.token).get(`/companies/${owner.companyId}/projects/summary`).expect(200);
      expect(summary.body.pendingTodos).toBe(1);

      await as(engineer.token).patch(`${p}/todos/${todo.body.id}/status`).send({ status: 'done' }).expect(200);
      const done = await as(owner.token).get(`${p}/todos/${todo.body.id}`).expect(200);
      expect(done.body).toMatchObject({ status: 'done', completedByName: 'Site Person', overdue: false });
    });

    it('rejects an assignee who is not on the project', async () => {
      const other = `/companies/${owner.companyId}/projects/${otherProjectId}`;
      const res = await as(owner.token).post(`${other}/todos`).send({ title: 'Check shuttering', assigneeId: engineer.memberId }).expect(400);
      expect(res.body.errors[0].path).toBe('assigneeId');
    });
  });

  describe('assignees', () => {
    it('lists the project team plus admins, but not members of other projects', async () => {
      const other = await as(owner.token).get(`/companies/${owner.companyId}/projects/${otherProjectId}/assignees`).expect(200);
      expect(other.body.map((m: { memberId: string }) => m.memberId)).toEqual([owner.memberId]);
      const main = await as(engineer.token).get(`${p}/assignees`).expect(200);
      expect(main.body.map((m: { memberId: string }) => m.memberId).sort()).toEqual([owner.memberId, engineer.memberId].sort());
    });
  });

  describe('tasks and progress', () => {
    let groupId: string;
    let footingId: string;
    let columnsId: string;

    it('builds a group with sub-tasks and rolls progress up to the project', async () => {
      const start = shift(today(), -10);
      groupId = (await as(owner.token).post(`${p}/tasks`).send({ name: 'Substructure', startDate: start, endDate: shift(start, 29), plannedQty: 100 }).expect(201)).body.id;
      footingId = (
        await as(owner.token)
          .post(`${p}/tasks`)
          .send({ name: 'Footing concrete', parentId: groupId, startDate: start, endDate: shift(start, 14), unit: 'cum', plannedQty: 40 })
          .expect(201)
      ).body.id;
      columnsId = (
        await as(owner.token)
          .post(`${p}/tasks`)
          .send({ name: 'Columns', parentId: groupId, startDate: shift(start, 15), endDate: shift(start, 29), plannedQty: 100, dependsOnId: footingId })
          .expect(201)
      ).body.id;

      const photo = await as(engineer.token).post(`${p}/attachments`).attach('file', PNG, 'pour.png').expect(201);
      await as(engineer.token).post(`${p}/tasks/${footingId}/progress`).send({ date: today(), quantity: 20, note: 'Half poured', attachmentIds: [photo.body.id] }).expect(201);

      const list = await as(owner.token).get(`${p}/tasks`).expect(200);
      const byId = Object.fromEntries(list.body.tasks.map((t: { id: string }) => [t.id, t]));
      expect(byId[footingId]).toMatchObject({ progress: 50, status: 'in_progress', doneQty: 20 });
      expect(byId[groupId]).toMatchObject({ isGroup: true, progress: 25 }); // equal durations: (50 + 0) / 2
      expect(list.body.tasks.map((t: { id: string }) => t.id)).toEqual([groupId, footingId, columnsId]);

      const project = await as(owner.token).get(p).expect(200);
      expect(project.body.progress).toBe(25);

      const entries = await as(owner.token).get(`${p}/tasks/${footingId}/progress`).expect(200);
      expect(entries.body[0].attachments).toHaveLength(1);
    });

    it('accepts dates sent as full ISO timestamps (what a parsed form date serialises to)', async () => {
      const res = await as(owner.token)
        .post(`${p}/tasks`)
        .send({ name: 'Site cleaning', startDate: `${today()}T00:00:00.000Z`, endDate: `${shift(today(), 2)}T00:00:00.000Z`, plannedQty: 100 })
        .expect(201);
      const list = await as(owner.token).get(`${p}/tasks`).expect(200);
      expect(list.body.tasks.find((t: { id: string }) => t.id === res.body.id)).toMatchObject({ startDate: today(), endDate: shift(today(), 2) });
      await as(owner.token).del(`${p}/tasks/${res.body.id}`).expect(204);
    });

    it('flags delays and rejects bad structure', async () => {
      const past = shift(today(), -30);
      const late = await as(owner.token).post(`${p}/tasks`).send({ name: 'Excavation', startDate: past, endDate: shift(past, 5), plannedQty: 100 }).expect(201);
      const list = await as(owner.token).get(`${p}/tasks`).expect(200);
      const t = list.body.tasks.find((x: { id: string }) => x.id === late.body.id);
      expect(t).toMatchObject({ status: 'delayed', delayDays: 25 }); // ended 25 days ago

      // Progress on a group, sub-sub-tasks, a dependency loop and future progress are refused.
      await as(owner.token).post(`${p}/tasks/${groupId}/progress`).send({ date: today(), quantity: 1 }).expect(400);
      await as(owner.token).post(`${p}/tasks`).send({ name: 'Deep', parentId: footingId, startDate: today(), endDate: today(), plannedQty: 1 }).expect(400);
      const loop = await as(owner.token)
        .patch(`${p}/tasks/${footingId}`)
        .send({ name: 'Footing concrete', parentId: groupId, startDate: shift(today(), -10), endDate: shift(today(), 4), unit: 'cum', plannedQty: 40, dependsOnId: columnsId })
        .expect(400);
      expect(loop.body.errors[0].path).toBe('dependsOnId');
      await as(owner.token).post(`${p}/tasks/${footingId}/progress`).send({ date: shift(today(), 2), quantity: 1 }).expect(400);
    });

    it('updates project progress when progress is removed', async () => {
      const entries = await as(owner.token).get(`${p}/tasks/${footingId}/progress`).expect(200);
      await as(owner.token).del(`${p}/tasks/${footingId}/progress/${entries.body[0].id}`).expect(204);
      const project = await as(owner.token).get(p).expect(200);
      expect(project.body.progress).toBe(0);
    });
  });

  describe('labour attendance', () => {
    let contractorId: string;
    let ramId: string;
    let shyamId: string;

    it('adds named workers under a labour contractor', async () => {
      const c = `/companies/${owner.companyId}`;
      contractorId = (await as(owner.token).post(`${c}/parties`).send({ type: 'labour_contractor', name: 'Mahesh Labour Supply' }).expect(201)).body.id;
      const vendor = (await as(owner.token).get(`${c}/parties?type=vendor`).expect(200)).body[0];
      await as(owner.token).post(`${c}/workers`).send({ name: 'X', dailyWage: 500, partyId: vendor.id }).expect(400);
      ramId = (
        await as(engineer.token)
          .post(`${c}/workers`)
          .send({ name: 'Ram Singh', trade: 'Mason', dailyWage: '900', overtimeRate: '120', partyId: contractorId, projectId })
          .expect(201)
      ).body.id;
      shyamId = (await as(owner.token).post(`${c}/workers`).send({ name: 'Shyam Lal', trade: 'Helper', dailyWage: 600, partyId: contractorId }).expect(201)).body.id;
      await as(owner.token).post(`${p}/workers`).send({ workerIds: [shyamId] }).expect(204);
    });

    it('marks attendance with wages and overtime', async () => {
      const res = await as(engineer.token)
        .put(`${p}/attendance`)
        .send({
          date: today(),
          entries: [
            { workerId: ramId, status: 'present', overtimeHours: 2 },
            { workerId: shyamId, status: 'half_day' },
          ],
        })
        .expect(200);
      expect(res.body.totals).toMatchObject({ present: 1, halfDay: 1, wages: 900 + 240 + 300 });
      const ram = res.body.rows.find((r: { worker: { id: string } }) => r.worker.id === ramId);
      expect(ram).toMatchObject({ status: 'present', overtimeHours: 2, wage: 1140 });
    });

    it('refuses future dates and a worker on two projects the same day', async () => {
      await as(owner.token).put(`${p}/attendance`).send({ date: shift(today(), 1), entries: [{ workerId: ramId, status: 'present' }] }).expect(400);
      const other = `/companies/${owner.companyId}/projects/${otherProjectId}`;
      await as(owner.token).post(`${other}/workers`).send({ workerIds: [ramId] }).expect(204);
      const clash = await as(owner.token).put(`${other}/attendance`).send({ date: today(), entries: [{ workerId: ramId, status: 'present' }] }).expect(400);
      expect(clash.body.message).toContain('Main Site');
      const day = await as(owner.token).get(`${other}/attendance?date=${today()}`).expect(200);
      expect(day.body.rows[0].markedElsewhere.name).toBe('Main Site');
    });

    it('summarises man-days and wages per contractor', async () => {
      const res = await as(owner.token).get(`${p}/attendance/summary?from=${shift(today(), -7)}&to=${today()}`).expect(200);
      expect(res.body.totals).toMatchObject({ manDays: 1.5, overtimeHours: 2, wages: 1440 });
      expect(res.body.contractors).toEqual([expect.objectContaining({ id: contractorId, workers: 2, manDays: 1.5, wages: 1440 })]);
    });

    it('clears an entry when status is null', async () => {
      const res = await as(owner.token).put(`${p}/attendance`).send({ date: today(), entries: [{ workerId: shyamId, status: null }] }).expect(200);
      expect(res.body.totals).toMatchObject({ halfDay: 0, unmarked: 1 });
    });
  });

  describe('drawings', () => {
    let drawingId: string;

    it('uploads versions, reviews them and pins comments', async () => {
      const created = await as(owner.token)
        .post(`${p}/drawings`)
        .field('name', 'Ground floor plan')
        .field('category', 'architectural')
        .attach('file', PNG, 'gf-plan.png')
        .expect(201);
      drawingId = created.body.id;
      expect(created.body.versions[0]).toMatchObject({ version: 1, status: 'pending' });

      const v2 = await as(engineer.token)
        .post(`${p}/drawings/${drawingId}/versions`)
        .field('notes', 'Staircase moved')
        .attach('file', PNG, 'gf-plan-r1.png')
        .expect(201);
      expect(v2.body.versions.map((v: { version: number }) => v.version)).toEqual([2, 1]);
      const latest = v2.body.versions[0];

      // Site engineers can't approve; admins can, once.
      await as(engineer.token).post(`${p}/drawings/${drawingId}/versions/${latest.id}/review`).send({ status: 'approved' }).expect(403);
      const summary = await as(owner.token).get(`/companies/${owner.companyId}/projects/summary`).expect(200);
      expect(summary.body.pendingApprovals).toBe(2);
      const reviewed = await as(owner.token).post(`${p}/drawings/${drawingId}/versions/${latest.id}/review`).send({ status: 'approved', note: 'Good to build' }).expect(201);
      expect(reviewed.body.versions[0]).toMatchObject({ status: 'approved', reviewNote: 'Good to build', reviewedByName: 'Owner Person' });
      await as(owner.token).post(`${p}/drawings/${drawingId}/versions/${latest.id}/review`).send({ status: 'rejected' }).expect(400);

      const comments = await as(engineer.token)
        .post(`${p}/drawings/${drawingId}/versions/${latest.id}/comments`)
        .send({ body: 'Check this beam', x: 0.42, y: 0.7 })
        .expect(201);
      expect(comments.body[0]).toMatchObject({ number: 1, x: 0.42, y: 0.7, resolved: false });
      await as(engineer.token).post(`${p}/drawings/${drawingId}/versions/${latest.id}/comments`).send({ body: 'Off the page', x: 1.5, y: 0 }).expect(400);
      const resolved = await as(owner.token)
        .patch(`${p}/drawings/${drawingId}/versions/${latest.id}/comments/${comments.body[0].id}`)
        .send({ resolved: true })
        .expect(200);
      expect(resolved.body[0].resolved).toBe(true);

      const list = await as(owner.token).get(`${p}/drawings`).expect(200);
      expect(list.body[0]).toMatchObject({ name: 'Ground floor plan', versionCount: 2, latest: { version: 2, status: 'approved', openComments: 0 } });
    });
  });
});
