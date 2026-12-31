import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, type World } from './world.js';

describe('Project sections', () => {
  let w: World;
  beforeAll(async () => { w = await createWorld('Sections'); });
  afterAll(() => w.app.close());

  it('restricts reads and writes on one project only, including for all-project members', async () => {
    const person = await w.invite(w.roles.project_manager);
    const user = w.as(person.token);
    const url = `${w.c}/members/${person.memberId}`;
    const another = await w.made(`${w.c}/projects`, { name: 'Another site' });
    const projectSections = { [w.projectId]: ['design', 'attendance'] };
    await user.patch(url, { projectSections }).expect(403);
    await w.admin.patch(url, { projectSections: { [w.projectId]: ['unknown'] } }).expect(400);
    await w.admin.patch(url, { projectSections: { [another.id]: ['files'] } }).expect(400);
    await w.admin.patch(url, { allProjects: true, projectSections: { [w.projectId.toUpperCase()]: projectSections[w.projectId] } }).expect(200);
    expect((await user.get('/auth/me')).body.companies[0].projectSections).toEqual(projectSections);
    await user.get(`${w.p}/drawings`).expect(200);
    await user.get(`${w.p}/workers`).expect(200);
    for (const path of ['dashboard', 'tasks', 'todos', 'boqs', 'parties', 'transactions', 'files', 'materials', 'purchase-orders', 'work-orders']) {
      await user.get(`${w.p}/${path}`).expect(403);
    }
    await user.patch(`${w.p}/status`, { status: 'completed' }).expect(403);
    await user.get(`${w.c}/equipment?projectId=${w.projectId}`).expect(403);
    await user.get(`${w.c}/projects/${another.id}/boqs`).expect(200);
    await user.get(`${w.c}/reports/task-report?projectId=${w.projectId}`).expect(400);
    await w.admin.patch(url, { projectSections: { [w.projectId]: ['dashboard'] } }).expect(200);
    const overview = (await user.get(`${w.p}/dashboard`).expect(200)).body;
    expect(overview).toMatchObject({ financial: null, commercial: null, operational: { photos: [], staffToday: null, labour: { workers: 0 } } });
    await w.admin.patch(url, { projectSections: {} }).expect(200);
    await user.get(`${w.p}/boqs`).expect(200);
  });

  it('grants view only to a person without general project access', async () => {
    const person = await w.invite(w.roles.hr, []);
    const user = w.as(person.token);
    const url = `${w.c}/members/${person.memberId}`;
    await user.get(w.p).expect(403);
    await w.admin.patch(url, { projectIds: [w.projectId], projectSections: { [w.projectId]: ['boq'] } }).expect(200);
    expect((await user.get(`${w.c}/projects`).expect(200)).body.total).toBe(1);
    await user.get(w.p).expect(200);
    await user.get(`${w.p}/boqs`).expect(200);
    await user.post(`${w.p}/boqs`).expect(403);
    await user.get(`${w.p}/workers`).expect(403);
    await w.admin.patch(url, { projectIds: [] }).expect(200);
    await user.get(w.p + '/boqs/import-template').expect(404);
    expect((await user.get(w.c + '/projects').expect(200)).body.total).toBe(0);
  });
});
