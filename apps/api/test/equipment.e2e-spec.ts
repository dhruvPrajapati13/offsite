import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, day, type World } from './world.js';

/** Equipment: register, moves, readings, fuel, papers, service, cost and who sees what. */
describe('Equipment (e2e)', () => {
  let w: World;
  let eq: string;
  let n = 0;

  beforeAll(async () => {
    w = await createWorld('Equipment');
    eq = `${w.c}/equipment`;
  });
  afterAll(() => w.app.close());

  const machine = (more: object = {}) => ({ name: 'Excavator', code: `EX-${++n}`, measure: 'clock', unit: 'hours', ownership: 'rented', vendorId: w.vendorId, rentRate: 1200, rentPer: 'hour', ...more });
  async function onSite(more: object = {}) {
    const e = await w.made(eq, machine(more));
    await w.admin.post(`${eq}/${e.id}/moves`, { projectId: w.projectId, date: day(-30) }).expect(201);
    return { id: e.id as string, url: `${eq}/${e.id}`, read: async () => (await w.admin.get(`${eq}/${e.id}`).expect(200)).body };
  }

  it('registers machines with unique numbers and moves them between projects', async () => {
    const e = await w.made(eq, machine({ code: 'KA-01' }));
    await w.admin.post(eq, machine({ code: 'ka-01' })).expect(400);
    await w.admin.post(eq, machine({ vendorId: null })).expect(400);
    await w.admin.post(`${eq}/${e.id}/readings`, { date: day(), opening: 1, closing: 2 }).expect(400);
    await w.admin.post(`${eq}/${e.id}/moves`, { projectId: w.projectId, date: day(-1) }).expect(201);
    await w.admin.post(`${eq}/${e.id}/moves`, { projectId: w.projectId, date: day() }).expect(400);
    const seen = (await w.admin.get(`${eq}/${e.id}`).expect(200)).body;
    expect(seen).toMatchObject({ project: { id: w.projectId }, moves: [{ project: 'Equipment Site' }] });
    await w.admin.del(`${eq}/${e.id}`).expect(204);
  });

  it('carries the meter on from the last reading, and allows a replaced one', async () => {
    const s = await onSite();
    const add = (b: object) => w.admin.post(`${s.url}/readings`, { date: day(-3), ...b });
    await add({ closing: 110 }).expect(400);
    await add({ opening: 100, closing: 108, idleHours: 1 }).expect(201);
    const second = (await add({ date: day(-1), closing: 115 }).expect(201)).body;
    expect(second.readings[0]).toMatchObject({ opening: 108, closing: 115, quantity: 7 });
    await add({ date: day(), opening: 110, closing: 120 }).expect(400);
    await add({ date: day(), opening: 115, closing: 114 }).expect(400);
    // Entered late, between two others: it can't run past the later one.
    await add({ date: day(-2), opening: 108, closing: 116 }).expect(400);
    await add({ date: day(), opening: 0, closing: 5, meterReset: true }).expect(201);
    await add({ date: day(1), closing: 9 }).expect(400);
    expect(await s.read()).toMatchObject({ usage: { run: 20 }, lastReading: { closing: 5 } });
    await w.admin.del(s.url).expect(400);
  });

  it('issues fuel from stock and works out mileage and cost', async () => {
    const diesel = (await w.made(`${w.c}/materials`, { name: 'Diesel', unit: 'litres' })).id;
    const s = await onSite({ fuelMaterialId: diesel, expectedMileage: 0.2 });
    await w.made(`${w.p}/material-entries/received`, { date: day(-5), partyId: w.vendorId, lines: [{ materialId: diesel, quantity: 100 }] });
    const e = await w.made(`${w.p}/material-entries/usage`, { type: 'used', date: day(), equipmentId: s.id, lines: [{ materialId: diesel, quantity: 40 }] });
    expect(e).toMatchObject({ machine: { id: s.id }, counterpart: 'Excavator' });
    await w.made(`${s.url}/readings`, { date: day(), opening: 0, closing: 8 });
    await w.made(`${w.p}/transactions`, { type: 'expense', date: day(), accountId: w.accountId, amount: 1180, gstRate: 18, equipmentId: s.id, notes: 'Hydraulic hose' });
    const seen = await s.read();
    expect(seen.usage).toEqual({ run: 8, fuel: 40, mileage: 0.2 });
    expect(seen.cost).toBeGreaterThan(0);
    expect(seen.expenses[0].label).toContain('Hydraulic hose');
    const report = (await w.admin.get(`${w.c}/reports/equipment-usage`).expect(200)).body;
    expect(report.rows).toContainEqual(expect.objectContaining({ run: 8, fuel: 40, mileage: 0.2, expected: 0.2 }));
    const elsewhere = await w.made(eq, machine());
    const otherProject = (await w.made(`${w.c}/projects`, { name: 'Second site' })).id;
    await w.admin.post(`${eq}/${elsewhere.id}/moves`, { projectId: otherProject, date: day() }).expect(201);
    await w.admin.post(`${w.p}/material-entries/usage`, { type: 'used', date: day(), equipmentId: elsewhere.id, lines: [{ materialId: diesel, quantity: 1 }] }).expect(400);
  });

  it('warns before a service or a paper falls due', async () => {
    const s = await onSite({ serviceReading: 250 });
    await w.made(`${s.url}/readings`, { date: day(-1), opening: 200, closing: 240 });
    await w.made(`${s.url}/documents`, { name: 'Insurance', number: 'P-1', expiresOn: day(-1) });
    await w.made(`${s.url}/documents`, { name: 'Fitness', expiresOn: day(100) });
    const alerts = (await s.read()).alerts;
    expect(alerts).toHaveLength(2);
    expect(alerts).toMatchObject([{ kind: 'service', overdue: false }, { kind: 'document', overdue: true }]);
    await w.admin.post(`${s.url}/services`, { date: day(), reading: 240, details: 'Oil change', nextReading: 240 }).expect(400);
    const done = await w.made(`${s.url}/services`, { date: day(), reading: 240, details: 'Oil change', nextReading: 490 });
    expect(done).toMatchObject({ serviceReading: 490, services: [{ details: 'Oil change' }] });
    expect(done.alerts).toHaveLength(1);
  });

  it('measures output machines by what they produce', async () => {
    const s = await onSite({ name: 'Batching plant', measure: 'output', unit: 'cum' });
    await w.admin.post(`${s.url}/readings`, { date: day() }).expect(400);
    await w.made(`${s.url}/readings`, { date: day(), quantity: 32.5 });
    expect((await s.read()).usage.run).toBe(32.5);
  });

  it('shows money and machines only to those who may see them', async () => {
    const s = await onSite();
    const hidden = await w.made(eq, machine());
    const second = (await w.made(`${w.c}/projects`, { name: 'Closed site' })).id;
    await w.admin.post(`${eq}/${hidden.id}/moves`, { projectId: second, date: day() }).expect(201);
    const supervisor = w.as((await w.invite(w.roles.site_engineer)).token);
    const list = (await supervisor.get(eq).expect(200)).body.map((e: { id: string }) => e.id);
    expect(list).toContain(s.id);
    expect(list).not.toContain(hidden.id);
    await supervisor.get(`${eq}/${hidden.id}`).expect(404);
    expect((await supervisor.get(s.url).expect(200)).body).toMatchObject({ rentRate: null, cost: null, expenses: [] });
    await supervisor.post(`${s.url}/readings`, { date: day(), opening: 1, closing: 3 }).expect(201);
    await supervisor.post(eq, machine()).expect(403);
    await w.as((await w.invite(w.roles.hr)).token).get(eq).expect(403);
    const other = await createWorld('Other Hire');
    await other.admin.get(`${other.c}/equipment/${s.id}`).expect(404);
    await other.app.close();
  });
});
