import ExcelJS from 'exceljs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, day, type World } from './world.js';
import { auth } from './helpers.js';

/** BOQ: items, agreement and revisions, work done from tasks or measurements, milestones, Excel, budget and who may see it. */
describe('BOQ (e2e)', () => {
  let w: World;
  let boqs: string;
  const item = (extra: object = {}) => ({ name: 'Brickwork 230mm', unit: 'sqm', quantity: 100, unitCost: 10, markupPct: 20, gstRate: 18, ...extra });

  const newBoq = async (extra: object = {}) => (await w.made(boqs, { title: 'Main works', date: day(), clientId: w.clientId, ...extra })).id as string;
  const read = async (id: string) => (await w.admin.get(`${boqs}/${id}`).expect(200)).body;
  const task = async (name: string, extra: object = {}) => (await w.made(`${w.p}/tasks`, { name, startDate: day(-5), endDate: day(5), unit: '%', plannedQty: 100, ...extra })).id as string;

  beforeAll(async () => {
    w = await createWorld('Boq');
    boqs = `${w.p}/boqs`;
  });
  afterAll(() => w.app.close());

  it('works out quantity, cost and sale rate: 10 + 20% = 12', async () => {
    const id = await newBoq();
    await w.made(`${boqs}/${id}/items`, item());
    await w.made(`${boqs}/${id}/items`, item({ name: 'Slab concrete', unit: 'cum', quantity: null, nos: 2, length: 5, width: 4, height: 0.15, unitCost: 5000, markupPct: 10 }));
    await w.made(`${boqs}/${id}/items`, item({ name: 'Plaster', components: [{ kind: 'material', name: 'Cement', quantity: 0.2, rate: 400 }, { kind: 'labour', name: 'Mason', quantity: 0.1, rate: 900 }], saleRate: 200 }));
    const b = await read(id);
    expect(b).toMatchObject({ number: 'BOQ-1', status: 'draft', revision: 0 });
    expect(b.items[0]).toMatchObject({ saleRate: 12, amount: 1200 });
    expect(b.items[1]).toMatchObject({ quantity: 6, saleRate: 5500, amount: 33000 });
    expect(b.items[2]).toMatchObject({ unitCost: 170, saleRate: 200, markupPct: 17.65 });
    expect(b.totals).toMatchObject({ value: 54200, cost: 48000, workDone: 0, billed: 0 });
  });

  it('locks once agreed, keeps each agreed copy, and reopens only as a revision', async () => {
    const id = await newBoq();
    await w.admin.post(`${boqs}/${id}/agree`).expect(400);
    const { id: itemId } = await w.made(`${boqs}/${id}/items`, item());
    await w.admin.post(`${boqs}/${id}/agree`, { note: 'Signed by client' }).expect(200);
    await w.admin.post(`${boqs}/${id}/items`, item()).expect(400);
    await w.admin.patch(`${boqs}/${id}/items/${itemId}`, item({ quantity: 50 })).expect(400);
    await w.admin.del(`${boqs}/${id}/items/${itemId}`).expect(400);
    await w.admin.post(`${boqs}/${id}/revise`).expect(200);
    await w.admin.patch(`${boqs}/${id}/items/${itemId}`, item({ quantity: 150 })).expect(200);
    // The agreed value stands on the dashboard while the revision is a draft.
    const during = (await w.admin.get(`${w.p}/dashboard`).expect(200)).body.commercial;
    expect(during.boqValue).toBe(1200);
    await w.admin.post(`${boqs}/${id}/agree`).expect(200);
    const b = await read(id);
    expect(b).toMatchObject({ status: 'agreed', revision: 2, totals: { value: 1800 } });
    expect(b.revisions.map((r: { value: number }) => r.value)).toEqual([1800, 1200]);
    const first = (await w.admin.get(`${boqs}/${id}/revisions/1`).expect(200)).body;
    expect(first.snapshot.items[0].quantity).toBe(100);
    await w.admin.del(`${boqs}/${id}`).expect(204);
  });

  it('follows the progress of linked tasks, groups included', async () => {
    const id = await newBoq();
    const { id: itemId } = await w.made(`${boqs}/${id}/items`, item());
    const a = await task('North wall');
    const group = await task('South wall');
    const sub = await task('South wall lower', { parentId: group });
    const url = `${boqs}/${id}/items/${itemId}/tasks`;
    await w.admin.put(url, { links: [{ taskId: a, quantity: 60 }, { taskId: group, quantity: 60 }] }).expect(400);
    await w.admin.put(url, { links: [{ taskId: a, quantity: 60 }, { taskId: group, quantity: 40 }] }).expect(200);
    await w.made(`${w.p}/tasks/${a}/progress`, { date: day(), quantity: 50 });
    await w.made(`${w.p}/tasks/${sub}/progress`, { date: day(), quantity: 25 });
    const b = await read(id);
    expect(b.items[0].doneQty).toBe(40);
    expect(b.totals).toMatchObject({ workDone: 480, progress: 40 });
    // One way of counting the work, not both.
    await w.admin.post(`${boqs}/${id}/items/${itemId}/measurements`, { date: day(), quantity: 5 }).expect(400);
    await w.admin.del(`${w.p}/tasks/${a}`).expect(400);
    await w.admin.put(url, { links: [] }).expect(200);
    await w.admin.del(`${w.p}/tasks/${a}`).expect(204);
    await w.made(`${boqs}/${id}/items/${itemId}/measurements`, { date: day(), quantity: 5 });
    await w.admin.post(`${boqs}/${id}/items/${itemId}/measurements`, { date: day(1), quantity: 5 }).expect(400);
    expect((await read(id)).items[0]).toMatchObject({ doneQty: 5, measured: true });
  });

  it('keeps milestones within the BOQ value', async () => {
    const id = await newBoq({ discountPct: 10 });
    await w.made(`${boqs}/${id}/items`, item({ quantity: 1000 }));
    await w.made(`${boqs}/${id}/milestones`, { name: 'Advance', pct: 30, gstRate: 18 });
    await w.made(`${boqs}/${id}/milestones`, { name: 'Handover', amount: 7000 });
    await w.admin.post(`${boqs}/${id}/milestones`, { name: 'Extra', amount: 1000 }).expect(400);
    await w.admin.post(`${boqs}/${id}/milestones`, { name: 'Both', amount: 10, pct: 1 }).expect(400);
    const b = await read(id);
    expect(b.totals.value).toBe(10800);
    expect(b.milestones.map((m: { amount: number }) => m.amount)).toEqual([3240, 7000]);
  });

  it('imports from Excel after showing what is wrong with each row', async () => {
    const id = await newBoq();
    const code = await w.made(`${w.c}/masters/cost-codes`, { code: 'BRK', name: 'Brickwork' });
    const template = await request(w.http).get(`${boqs}/import-template`).set(auth(w.owner.token)).buffer().parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(template.body);
    const ws = wb.getWorksheet('BOQ')!;
    ws.getRow(2).values = ['Civil', 'C1', 'Brickwork', null, 'cum', 2, 10, 0.23, 3, null, 5000, 20, null, 18, '9954', 'brk'];
    ws.addRow(['Civil', 'C2', 'Plaster', null, 'sqm', null, null, null, null, 100, 50, null, 80, 18]);
    ws.addRow(['Finishes', null, 'Paint', null, null, null, null, null, null, 'lots', 50, null, null, 7, null, 'NOPE']);
    const send = async () =>
      (await request(w.http).post(`${boqs}/${id}/import/preview`).set(auth(w.owner.token)).attach('file', Buffer.from(await wb.xlsx.writeBuffer()), 'boq.xlsx').expect(200)).body;
    const bad = await send();
    expect(bad.errorCount).toBe(1);
    expect(bad.rows[0]).toMatchObject({ errors: [], amount: 82800, data: { costCodeId: code.id } });
    expect(bad.rows[2].errors.join()).toMatch(/Unit.*Quantity.*GST|Cost code.*Unit/);
    expect((await read(id)).items).toHaveLength(0);
    await w.admin.post(`${boqs}/${id}/import`, { rows: bad.rows.map((r: { data: object }) => r.data) }).expect(400);
    await w.made(`${boqs}/${id}/import`, { rows: bad.rows.slice(0, 2).map((r: { data: object }) => r.data) });
    const b = await read(id);
    expect(b.sections.map((s: { name: string }) => s.name)).toEqual(['Civil']);
    expect(b.totals.value).toBe(90800);
    await request(w.http).post(`${boqs}/${id}/import/preview`).set(auth(w.owner.token)).attach('file', Buffer.from('not excel'), 'boq.xlsx').expect(400);
  });

  it('sets the budget by cost code, and the project’s budget follows', async () => {
    const civil = await w.made(`${w.c}/masters/cost-codes`, { code: 'CIV', name: 'Civil' });
    const sub = await w.made(`${w.c}/masters/cost-codes`, { code: 'CIV-1', name: 'Masonry', groupId: civil.id });
    await w.admin.post(`${w.c}/masters/cost-codes`, { code: 'X', name: 'Too deep', groupId: sub.id }).expect(400);
    await w.admin.patch(`${w.c}/masters/cost-codes/${civil.id}`, { code: 'CIV', name: 'Civil', groupId: sub.id }).expect(400);
    await w.made(`${w.p}/transactions`, { type: 'purchase', date: day(), partyId: w.vendorId, costCodeId: sub.id, gstRate: 18, items: [{ description: 'Bricks', quantity: 100, rate: 10 }] });
    const res = (await w.admin.put(`${w.p}/budget`, { lines: [{ costCodeId: sub.id, amount: 5000 }, { costCodeId: null, amount: 1000 }] }).expect(200)).body;
    expect(res).toMatchObject({ budget: 6000, actual: 1000 });
    expect(res.lines.find((l: { code: string }) => l.code === 'CIV-1')).toMatchObject({ budget: 5000, actual: 1000, left: 4000, groupId: civil.id });
    const project = (await w.admin.get(w.p).expect(200)).body;
    expect(project.estimatedBudget).toBe(6000);
    await w.admin.patch(w.p, { name: project.name, estimatedBudget: 9 }).expect(400);
  });

  it('is closed to supervisors, other projects and other companies', async () => {
    const id = await newBoq();
    const [supervisor, manager, elsewhere, accountant] = [
      w.as((await w.invite(w.roles.site_engineer)).token),
      w.as((await w.invite(w.roles.project_manager)).token),
      w.as((await w.invite(w.roles.project_manager, [])).token),
      w.as((await w.invite(w.roles.accountant)).token),
    ];
    for (const url of [boqs, `${boqs}/${id}`, `${boqs}/${id}/invoices`, `${boqs}/${id}/export`, `${w.p}/budget`]) await supervisor.get(url).expect(403);
    expect((await supervisor.get(`${w.p}/dashboard`).expect(200)).body.commercial).toBeNull();
    await elsewhere.get(`${boqs}/${id}`).expect(404);
    await manager.post(`${boqs}/${id}/items`, item()).expect(201);
    await manager.del(`${boqs}/${id}`).expect(403);
    await accountant.get(`${boqs}/${id}`).expect(200);
    await accountant.post(`${boqs}/${id}/items`, item()).expect(403);
    const other = await createWorld('Boq other');
    await other.admin.get(`${other.p}/boqs/${id}`).expect(404);
    await other.admin.post(`${other.p}/boqs`, { title: 'Theirs', date: day(), clientId: w.clientId }).expect(400);
    await other.app.close();
  });

  it('refuses an edit made from an out-of-date screen', async () => {
    const id = await newBoq();
    const { id: itemId } = await w.made(`${boqs}/${id}/items`, item());
    const save = (version: number, quantity: number) => w.admin.patch(`${boqs}/${id}/items/${itemId}`, item({ quantity })).set('If-Match', `"${version}"`);
    await save(1, 110).expect(200);
    await save(1, 120).expect(409);
    expect((await read(id)).items[0].quantity).toBe(110);
  });
});
