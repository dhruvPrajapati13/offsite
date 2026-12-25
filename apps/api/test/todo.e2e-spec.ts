import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, day, type Person, type World } from './world.js';

/** To-dos: who sees private ones, repeats, tasks and types. */
describe('To-dos (e2e)', () => {
  let w: World;
  let sup: Person;
  let other: Person;
  let url: string;
  beforeAll(async () => {
    w = await createWorld('Todo');
    [sup, other] = [await w.invite(w.roles.site_engineer), await w.invite(w.roles.site_engineer)];
    url = `${w.p}/todos`;
  });
  afterAll(() => w.app.close());
  const titles = async (token: string, query = '') => ((await w.as(token).get(`${url}${query}`).expect(200)).body as { title: string }[]).map((t) => t.title);

  it('assigns, notifies, comments, ticks off and deletes', async () => {
    const type = (await w.made(`${w.c}/todo-types`, { name: 'Snag' })).id;
    await w.admin.post(`${w.c}/todo-types`, { name: 'snag' }).expect(400);
    const task = (await w.made(`${w.p}/tasks`, { name: 'Columns', startDate: day(), endDate: day(3), plannedQty: 100 })).id;
    const t = await w.made(url, { title: 'Fix crack in C4', assigneeId: sup.memberId, taskId: task, typeId: type, dueDate: day(-1), dueTime: '17:30', priority: 'high' });
    expect(t).toMatchObject({ overdue: true, dueTime: '17:30', task: { name: 'Columns' }, type: { name: 'Snag' }, assignee: { id: sup.memberId } });
    const bell = (await w.as(sup.token).get(`${w.c}/notifications`).expect(200)).body;
    expect(JSON.stringify(bell)).toContain('Fix crack in C4');
    expect((await w.admin.get(`${w.p}/tasks`).expect(200)).body.tasks[0].openTodos).toBe(1);
    expect(await titles(w.owner.token, `?taskId=${task}`)).toEqual(['Fix crack in C4']);
    await w.as(other.token).post(`${url}/${t.id}/comments`, { body: 'Seen' }).expect(201);
    await w.as(sup.token).patch(`${url}/${t.id}/status`, { status: 'done' }).expect(200);
    expect(await titles(sup.token, '?status=done&mine=1')).toEqual(['Fix crack in C4']);
    await w.admin.patch(`${url}/${t.id}`, { title: 'Stale' }).set('If-Match', '9').expect(409);
    await w.as(other.token).del(`${url}/${t.id}`).expect(403);
    await w.admin.del(`${url}/${t.id}`).expect(204);
    await w.admin.post(url, { title: 'No date', dueTime: '10:00' }).expect(400);
  });

  it('shows a private one only to its creator and assignee, and keeps it out of the activity log', async () => {
    const t = (await w.as(sup.token).post(url, { title: 'Secret raise talk', isPrivate: true, assigneeId: other.memberId }).expect(201)).body;
    expect(await titles(sup.token)).toContain('Secret raise talk');
    expect(await titles(other.token)).toContain('Secret raise talk');
    expect(await titles(w.owner.token)).not.toContain('Secret raise talk');
    for (const call of [w.admin.get(`${url}/${t.id}`), w.admin.patch(`${url}/${t.id}`, { title: 'Mine now' }), w.admin.del(`${url}/${t.id}`), w.admin.post(`${url}/${t.id}/comments`, { body: 'Hi' })]) await call.expect(404);
    // The assignee can't open it up to everyone.
    await w.as(other.token).patch(`${url}/${t.id}`, { title: 'Secret raise talk', isPrivate: false }).expect(400);
    await w.as(sup.token).patch(`${url}/${t.id}`, { title: 'Secret raise talk 2', isPrivate: true }).expect(200);
    expect(JSON.stringify(await w.prisma.auditLog.findMany({ where: { companyId: w.owner.companyId } }))).not.toContain('Secret raise');
    expect(await titles(other.token)).not.toContain('Secret raise talk 2');
  });

  it('makes the latest repeat once, when its day has come and the list is opened', async () => {
    const t = await w.made(url, { title: 'Water the slab', assigneeId: sup.memberId, dueDate: day(-10), dueTime: '08:00', repeat: { kind: 'daily', days: [], until: day(30) } });
    // Two people open the list at the same moment.
    const [a] = await Promise.all([titles(w.owner.token), titles(sup.token), titles(other.token)]);
    expect((await titles(w.owner.token)).filter((x) => x === 'Water the slab')).toHaveLength(2);
    expect(a.length).toBeGreaterThan(0);
    const all = (await w.admin.get(url).expect(200)).body.filter((x: { title: string }) => x.title === 'Water the slab');
    expect(all.map((x: { dueDate: string }) => x.dueDate)).toEqual([day(-10), day()]);
    expect(all[1]).toMatchObject({ dueTime: '08:00', assignee: { id: sup.memberId }, repeat: { kind: 'daily' }, nextDue: day(1) });

    // Stopping it with the delete leaves the older one.
    await w.admin.del(`${url}/${all[1].id}?series=1`).expect(204);
    const left = (await w.admin.get(`${url}/${t.id}`).expect(200)).body;
    expect(left).toMatchObject({ repeat: null, nextDue: null });
  });

  it('follows weekdays, an end date and a changed rule', async () => {
    const weekday = new Date(`${day(-3)}T00:00:00Z`).getUTCDay();
    const base = { title: 'Weekly check', dueDate: day(-10) };
    await w.admin.post(url, { ...base, repeat: { kind: 'weekdays', days: [], until: day(5) } }).expect(400);
    await w.admin.post(url, { ...base, repeat: { kind: 'daily', until: day(-20) } }).expect(400);
    const t = await w.made(url, { ...base, repeat: { kind: 'weekdays', days: [weekday], until: day(5) } });
    const rows = async () => (await w.admin.get(url).expect(200)).body.filter((x: { title: string }) => x.title === 'Weekly check');
    expect((await rows()).map((x: { dueDate: string }) => x.dueDate)).toEqual([day(-10), day(-3)]);
    // No later one before the end date other than day 4.
    expect((await rows())[1].nextDue).toBe(day(4));
    await w.admin.patch(`${url}/${t.id}`, { ...base, dueDate: day(-3), repeat: null }).expect(400);
    await w.admin.patch(`${url}/${t.id}`, { ...base, repeat: null }).expect(200);
    expect((await rows()).every((x: { repeat: unknown }) => x.repeat === null)).toBe(true);
  });

  it('keeps projects apart and lets only editors add', async () => {
    const hidden = (await w.made(`${w.c}/projects`, { name: 'Elsewhere' })).id;
    await w.as(sup.token).get(`${w.c}/projects/${hidden}/todos`).expect(404);
    const far = (await w.made(`${w.c}/projects/${hidden}/tasks`, { name: 'Far', startDate: day(), endDate: day(), plannedQty: 1 })).id;
    await w.admin.post(url, { title: 'Wrong task', taskId: far }).expect(400);
    const noAccess = await w.invite(w.roles.site_engineer, [hidden]);
    await w.admin.post(url, { title: 'Wrong person', assigneeId: noAccess.memberId }).expect(400);
  });
});
