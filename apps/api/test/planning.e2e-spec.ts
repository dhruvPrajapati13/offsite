import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, day, type Person, type World } from './world.js';

/** Tasks: links, levels, statuses with actual dates, baselines, replanning, resources and delays. */
describe('Planning (e2e)', () => {
  let w: World;
  let supervisor: Person;
  beforeAll(async () => {
    w = await createWorld('Planning');
    // Every day is a working day, so dates below don't depend on the weekday the tests run.
    await w.prisma.company.update({ where: { id: w.owner.companyId }, data: { weekOffDays: [] } });
    supervisor = await w.invite(w.roles.site_engineer);
  });
  afterAll(() => w.app.close());

  /** Each test gets its own project. */
  async function site() {
    const p = `${w.c}/projects/${(await w.made(`${w.c}/projects`, { name: `Site ${Math.random()}` })).id}`;
    const body = (name: string, from: number, to: number, more: object = {}) => ({ name, startDate: day(from), endDate: day(to), unit: '%', plannedQty: 100, ...more });
    const add = async (name: string, from: number, to: number, more: object = {}) => (await w.made(`${p}/tasks`, body(name, from, to, more))).id as string;
    const list = async () => {
      const res = (await w.admin.get(`${p}/tasks`).expect(200)).body;
      return { ...res, of: (id: string) => res.tasks.find((t: { id: string }) => t.id === id) };
    };
    const progress = (id: string, quantity: number, date = day()) => w.admin.post(`${p}/tasks/${id}/progress`, { date, quantity });
    const status = (id: string, s: string, date?: string) => w.admin.post(`${p}/tasks/${id}/status`, { status: s, date });
    return { p, body, add, list, progress, status };
  }

  it('takes several links, shows conflicts and refuses loops, also through groups', async () => {
    const s = await site();
    const a = await s.add('Excavation', 0, 4);
    const b = await s.add('PCC', 0, 1);
    const c = await s.add('Footing', 3, 6, { dependencies: [{ taskId: a }, { taskId: b, type: 'ss', offsetDays: 8 }] });
    expect((await s.list()).of(c)).toMatchObject({ earliestStart: day(8), dependencyConflict: true, dependencies: [{ taskId: a, type: 'fs' }, { taskId: b, type: 'ss', offsetDays: 8 }] });
    const g = await s.add('Group', 0, 1);
    const inside = await s.add('Inside', 0, 1, { parentId: g, dependencies: [{ taskId: c }] });
    const bad = await w.admin.patch(`${s.p}/tasks/${a}`, s.body('Excavation', 0, 4, { dependencies: [{ taskId: g }] })).expect(400);
    expect(bad.body.errors[0].path).toBe('dependencies');
    await w.admin.patch(`${s.p}/tasks/${inside}`, s.body('Inside', 0, 1, { parentId: g, dependencies: [{ taskId: g }] })).expect(400);
    // Deleting a task drops its links.
    await w.admin.del(`${s.p}/tasks/${a}`).expect(204);
    expect((await s.list()).of(c).dependencies).toHaveLength(1);
  });

  it('refuses one of two links saved together that would make a loop', async () => {
    const s = await site();
    const a = await s.add('Task A', 0, 1);
    const b = await s.add('Task B', 0, 1);
    const res = await Promise.all([
      w.admin.patch(`${s.p}/tasks/${a}`, s.body('Task A', 0, 1, { dependencies: [{ taskId: b }] })),
      w.admin.patch(`${s.p}/tasks/${b}`, s.body('Task B', 0, 1, { dependencies: [{ taskId: a }] })),
    ]);
    expect(res.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 400]);
  });

  it('nests five levels, deletes a whole branch, and rolls progress up', async () => {
    const s = await site();
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push(await s.add(`Level ${i + 1}`, 0, 3, { parentId: ids.at(-1) ?? null }));
    await w.admin.post(`${s.p}/tasks`, s.body('Too deep', 0, 1, { parentId: ids[4] })).expect(400);
    // A branch that would go too deep can't be moved, nor a task into itself.
    const other = await s.add('Other', 0, 1);
    const sub = await s.add('Other sub', 0, 1, { parentId: other });
    await w.admin.patch(`${s.p}/tasks/${other}`, s.body('Other', 0, 1, { parentId: ids[3] })).expect(400);
    await w.admin.patch(`${s.p}/tasks/${other}`, s.body('Other', 0, 1, { parentId: sub })).expect(400);
    await s.progress(ids[4], 40).expect(201);
    expect((await s.list()).of(ids[0])).toMatchObject({ isGroup: true, progress: 40, status: 'ongoing', level: 1 });
    await s.status(ids[0], 'completed', day()).expect(400);
    await w.admin.del(`${s.p}/tasks/${ids[1]}`).expect(204);
    expect((await s.list()).tasks.map((t: { name: string }) => t.name)).toEqual(['Level 1', 'Other', 'Other sub']);
  });

  it('starts with the first entry and completes only when someone says so', async () => {
    const s = await site();
    const a = await s.add('Slab', -5, -1);
    await s.status(a, 'ongoing').expect(400);
    await s.status(a, 'ongoing', day(1)).expect(400);
    expect((await s.progress(a, 60, day(-3)).expect(201)).body.readyToComplete).toBe(false);
    expect((await s.list()).of(a)).toMatchObject({ status: 'ongoing', actualStart: day(-3), delayDays: 1 });
    await s.progress(a, 10, day(-4)).expect(201);
    expect((await s.list()).of(a).actualStart).toBe(day(-4));
    // Work is left, so it can't be completed.
    const early = await s.status(a, 'completed', day()).expect(400);
    expect(early.body.message).toContain('30 % of the plan is left');
    expect((await s.progress(a, 30, day(-1)).expect(201)).body.readyToComplete).toBe(true);
    expect((await s.list()).of(a)).toMatchObject({ status: 'ongoing', progress: 100, readyToComplete: true, delayDays: 0 });
    await s.status(a, 'completed', day(-2)).expect(400); // before the last entry
    await s.status(a, 'completed', day(-1)).expect(200);
    expect((await s.list()).of(a)).toMatchObject({ status: 'completed', actualEnd: day(-1), readyToComplete: false });
    await s.progress(a, 1).expect(400);
    await s.status(a, 'not_started').expect(400);
    // Raising the plan, or taking an entry away, leaves work to do again.
    await w.admin.patch(`${s.p}/tasks/${a}`, s.body('Slab', -5, -1, { plannedQty: 120 })).expect(200);
    expect((await s.list()).of(a)).toMatchObject({ status: 'ongoing', actualEnd: null });
    await w.admin.patch(`${s.p}/tasks/${a}`, s.body('Slab', -5, -1)).expect(200);
    await s.status(a, 'completed', day()).expect(200);
    const entries = (await w.admin.get(`${s.p}/tasks/${a}/progress`).expect(200)).body;
    await w.admin.del(`${s.p}/tasks/${a}/progress/${entries[0].id}`).expect(204);
    expect((await s.list()).of(a)).toMatchObject({ status: 'ongoing', actualEnd: null });
  });

  it('pauses, cancels and leaves cancelled work out of the progress', async () => {
    const s = await site();
    const a = await s.add('Wall', 0, 9);
    const b = await s.add('Cladding', 0, 9);
    await s.progress(a, 50).expect(201);
    expect((await w.admin.get(s.p).expect(200)).body.progress).toBe(25);
    await s.status(b, 'cancelled').expect(200);
    expect((await w.admin.get(s.p).expect(200)).body.progress).toBe(50);
    expect((await s.list()).summary).toMatchObject({ total: 1, cancelled: 1, ongoing: 1 });
    await s.progress(b, 5).expect(400);
    await s.status(a, 'on_hold').expect(200);
    await s.progress(a, 5).expect(400);
    await s.status(a, 'needs_revision').expect(200);
    await s.progress(a, 5).expect(201);
    expect((await s.list()).of(a)).toMatchObject({ status: 'needs_revision', actualStart: day() });
    await s.status(b, 'not_started').expect(200);
    expect((await w.admin.get(s.p).expect(200)).body.progress).toBe(27.5);
  });

  it('previews a replan, applies exactly that, and measures the slip from the baseline', async () => {
    const s = await site();
    const a = await s.add('Task A', -6, -3);
    const b = await s.add('Task B', -2, 1, { dependencies: [{ taskId: a }] });
    const c = await s.add('Task C', 2, 3, { dependencies: [{ taskId: b }] });
    await s.progress(a, 100, day(-4)).expect(201);
    await s.progress(a, 1, day()).expect(201);
    await s.status(a, 'completed', day()).expect(200);
    const steps = { saveBaseline: true, pushActuals: true, byDependencies: true };
    await w.admin.post(`${s.p}/tasks/replan`, {}).expect(400);
    const seen = (await w.admin.post(`${s.p}/tasks/replan/preview`, steps).expect(200)).body;
    expect(seen.changes.map((x: { id: string; to: object }) => [x.id, x.to])).toEqual([
      [a, { startDate: day(-4), endDate: day() }],
      [b, { startDate: day(1), endDate: day(4) }],
      [c, { startDate: day(5), endDate: day(6) }],
    ]);
    expect(seen.projectEnd).toEqual({ from: day(3), to: day(6) });
    // A preview changes nothing.
    expect((await s.list()).of(b).startDate).toBe(day(-2));
    const expected = seen.changes.map((x: { id: string; to: object }) => ({ id: x.id, ...x.to }));
    await w.admin.post(`${s.p}/tasks/replan`, { ...steps, expected: expected.slice(1) }).expect(409);
    expect((await w.admin.get(`${s.p}/tasks/baselines`).expect(200)).body).toHaveLength(0);
    await w.admin.post(`${s.p}/tasks/replan`, { ...steps, expected }).expect(201);
    const after = await s.list();
    expect(after.of(c)).toMatchObject({ startDate: day(5), endDate: day(6), version: 2, baseline: { startDate: day(2), endDate: day(3), slipDays: 3 }, dependencyConflict: false });
    expect(after.baseline.name).toContain('Replan');

    // A newer baseline becomes the one compared with; an older one can be picked again.
    const newer = (await w.made(`${s.p}/tasks/baselines`, { name: 'Agreed' })).id;
    expect((await s.list()).of(c).baseline.slipDays).toBe(0);
    const all = (await w.admin.get(`${s.p}/tasks/baselines`).expect(200)).body;
    expect(all.map((x: { isPrimary: boolean }) => x.isPrimary)).toEqual([true, false]);
    await w.admin.post(`${s.p}/tasks/baselines/${all[1].id}/primary`).expect(201);
    expect((await s.list()).of(c).baseline.slipDays).toBe(3);
    await w.admin.del(`${s.p}/tasks/baselines/${newer}`).expect(204);
  });

  it('skips weekly offs and holidays', async () => {
    const s = await site();
    const holiday = day(3);
    await w.prisma.holiday.create({ data: { companyId: w.owner.companyId, date: new Date(holiday), name: 'Festival' } });
    const a = await s.add('Task A', 0, 2);
    const b = await s.add('Task B', 1, 2, { dependencies: [{ taskId: a }] });
    const seen = (await w.admin.post(`${s.p}/tasks/replan/preview`, { byDependencies: true }).expect(200)).body;
    expect(seen.changes).toMatchObject([{ id: b, to: { startDate: day(4), endDate: day(5) } }]);
    await w.prisma.holiday.deleteMany({ where: { companyId: w.owner.companyId } });
  });

  it('compares planned material and labour with what was used on the task', async () => {
    const task = (await w.made(`${w.p}/tasks`, { name: 'Plaster', startDate: day(-3), endDate: day(3), unit: '%', plannedQty: 100 })).id;
    const cement = (await w.made(`${w.c}/materials`, { name: 'Cement', unit: 'bags' })).id;
    const sand = (await w.made(`${w.c}/materials`, { name: 'Sand', unit: 'cft' })).id;
    const url = `${w.p}/tasks/${task}`;
    await w.admin.put(`${url}/resources`, { resources: [{ kind: 'material', materialId: cement, quantity: 10 }, { kind: 'material', materialId: cement, quantity: 5 }] }).expect(400);
    await w.admin.put(`${url}/resources`, { resources: [{ kind: 'material', materialId: cement, quantity: 10 }, { kind: 'labour', trade: 'Mason', quantity: 8 }] }).expect(200);
    await w.admin.post(`${url}/progress`, { date: day(), quantity: 25 }).expect(201);
    await w.made(`${w.p}/material-entries/received`, { date: day(-1), partyId: w.vendorId, lines: [{ materialId: cement, quantity: 100 }, { materialId: sand, quantity: 50 }] });
    await w.made(`${w.p}/material-entries/usage`, { type: 'used', date: day(), taskId: task, lines: [{ materialId: cement, quantity: 1 }, { materialId: sand, quantity: 4 }] });
    const worker = async (name: string, trade: string) => (await w.made(`${w.c}/workers`, { name, trade, dailyWage: 800, overtimeRate: 100 })).id as string;
    const mason = await worker('Ram', 'mason');
    const helper = await worker('Shyam', 'Helper');
    await w.admin.post(`${w.p}/workers`, { workerIds: [mason, helper] });
    const mark = (entries: object[]) => w.admin.put(`${w.p}/attendance`, { date: day(), entries });
    const marked = (await mark([{ workerId: mason, status: 'half_day', taskId: task }, { workerId: helper, status: 'present', taskId: task }]).expect(200)).body;
    expect(marked.rows.find((r: { worker: { id: string } }) => r.worker.id === mason).task).toEqual({ id: task, name: 'Plaster' });
    // Saving without the task keeps it.
    await mark([{ workerId: mason, status: 'present' }]).expect(200);
    const seen = (await w.admin.get(url).expect(200)).body;
    expect(seen.resources).toMatchObject([
      { name: 'Cement', planned: 10, expected: 2.5, actual: 1, variance: 1.5 },
      { name: 'Mason', planned: 8, expected: 2, actual: 1, variance: 1 },
      { name: 'Sand', planned: 0, actual: 4, variance: -4 },
      { name: 'Other labour', planned: 0, actual: 1 },
    ]);
    const group = (await w.made(`${w.p}/tasks`, { name: 'Group', startDate: day(), endDate: day(), plannedQty: 1 })).id;
    await w.made(`${w.p}/tasks`, { name: 'Sub', parentId: group, startDate: day(), endDate: day(), plannedQty: 1 });
    await mark([{ workerId: mason, status: 'present', taskId: group }]).expect(400);
  });

  it('logs delays with a cause, and reports them', async () => {
    const task = (await w.made(`${w.p}/tasks`, { name: 'Roof', startDate: day(-3), endDate: day(3), plannedQty: 100 })).id;
    const url = `${w.p}/tasks/${task}/delays`;
    const sup = w.as(supervisor.token);
    const seen = (await sup.post(url, { category: 'weather', date: day(-1), days: 2, reason: 'Heavy rain' }).expect(201)).body;
    expect(seen.delays).toMatchObject([{ kind: 'delay', category: 'weather', days: 2, isMine: true }]);
    await w.admin.post(url, { kind: 'at_risk', category: 'material', date: day(), days: 3, reason: 'Steel not ordered' }).expect(201);
    await w.admin.post(url, { category: 'weather', date: day(2), days: 1, reason: 'Later' }).expect(400);
    const list = (await w.admin.get(`${w.p}/tasks`).expect(200)).body;
    expect(list.tasks.find((t: { id: string }) => t.id === task).loggedDelayDays).toBe(2);
    const report = (await w.admin.get(`${w.c}/reports/delay-log?from=${day(-5)}&to=${day()}&projectId=${w.projectId}`).expect(200)).body;
    expect(report.rows).toMatchObject([{ task: 'Roof', kind: 'Delay', category: 'Weather', days: 2 }, { kind: 'At risk', days: 3 }]);
    const mine = seen.delays[0].id;
    const others = (await sup.get(`${w.p}/tasks/${task}`).expect(200)).body.delays.find((d: { isMine: boolean }) => !d.isMine).id;
    await sup.del(`${url}/${others}`).expect(403);
    await sup.del(`${url}/${mine}`).expect(204);
  });

  it('keeps projects and companies apart, and refuses a stale edit', async () => {
    const s = await site();
    const a = await s.add('Mine', 0, 1);
    const outside = w.as(supervisor.token);
    await outside.get(`${s.p}/tasks`).expect(404);
    await outside.post(`${s.p}/tasks/replan`, { byDependencies: true }).expect(404);
    const elsewhere = (await w.made(`${w.p}/tasks`, { name: 'Elsewhere', startDate: day(), endDate: day(), plannedQty: 1 })).id;
    await w.admin.post(`${s.p}/tasks`, s.body('Task X', 0, 1, { dependencies: [{ taskId: elsewhere }] })).expect(400);
    await w.admin.post(`${s.p}/tasks/${elsewhere}/status`, { status: 'cancelled' }).expect(404);
    await w.admin.patch(`${s.p}/tasks/${a}`, s.body('Mine 2', 0, 1)).set('If-Match', '1').expect(200);
    await w.admin.patch(`${s.p}/tasks/${a}`, s.body('Mine 3', 0, 1)).set('If-Match', '1').expect(409);
  });
});
