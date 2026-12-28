import request from 'supertest';
import { NEW_PASSWORD, uniqueEmail } from './helpers.js';
import { createWorld, type Person, type World } from './world.js';

describe('Access and sign-in protection (e2e)', () => {
  let w: World;
  let editorRole: string;
  let editor: Person;

  beforeAll(async () => {
    w = await createWorld('Secure Builders');
    editorRole = (await w.made(`${w.c}/roles`, { name: 'Office manager', permissions: { settings: ['view', 'create', 'edit'], project: ['view'] } })).id;
    editor = await w.invite(editorRole);
  });
  afterAll(() => w.app.close());

  describe('roles', () => {
    it('stops a settings editor making themselves, or anyone, Admin', async () => {
      const me = w.as(editor.token);
      await me.patch(`${w.c}/members/${editor.memberId}`, { roleId: w.roles.admin }).expect(403);
      const other = await w.invite(w.roles.hr);
      await me.patch(`${w.c}/members/${other.memberId}`, { roleId: w.roles.admin }).expect(403);
      await me.post(`${w.c}/members`, { name: 'New Boss', email: uniqueEmail('boss'), roleId: w.roles.admin }).expect(403);
      await me.get(`${w.c}/finance/overview`).expect(403);
    });

    it('stops anyone widening their own access', async () => {
      const me = w.as(editor.token);
      await me.patch(`${w.c}/members/${editor.memberId}`, { allProjects: true }).expect(403);
      await me.patch(`${w.c}/members/${editor.memberId}`, { projectIds: [] }).expect(403);
      await me.patch(`${w.c}/roles/${editorRole}`, { name: 'Office manager', permissions: { settings: ['view', 'edit'], finance: ['view', 'edit'] } }).expect(403);
    });

    it('stops an editor granting permissions they do not have', async () => {
      const me = w.as(editor.token);
      await me.post(`${w.c}/roles`, { name: 'Sneaky', permissions: { finance: ['view'] } }).expect(403);
      await me.post(`${w.c}/members`, { name: 'Friend', email: uniqueEmail('friend'), roleId: w.roles.accountant }).expect(403);
      const ok = await me.post(`${w.c}/roles`, { name: 'Reader', permissions: { project: ['view'] } });
      expect(ok.status).toBe(201);
      await me.post(`${w.c}/members`, { name: 'Reader One', email: uniqueEmail('reader'), roleId: ok.body.id, projectIds: [w.projectId] }).expect(201);
    });

    it('keeps an Admin’s account out of reach', async () => {
      const me = w.as(editor.token);
      await me.patch(`${w.c}/members/${w.owner.memberId}`, { email: uniqueEmail('taken') }).expect(403);
      const second = await w.invite(w.roles.admin);
      await me.del(`${w.c}/members/${second.memberId}`).expect(403);
    });

    it('still lets an Admin do all of this', async () => {
      const p = await w.invite(w.roles.hr);
      await w.admin.patch(`${w.c}/members/${p.memberId}`, { roleId: w.roles.admin, allProjects: true }).expect(200);
    });
  });

  describe('sign-in', () => {
    const signIn = (email: string, password: string) => request(w.http).post('/auth/login').send({ email, password });

    it('limits requests by IP before validation and keeps separate budgets per action', async () => {
      const send = (action: string) => request(w.http).post('/auth/' + action).send({});
      for (let i = 0; i < 20; i++) await send('register/resend').expect(400);
      const blocked = await send('register/resend').expect(429);
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
      expect(blocked.body.statusCode).toBe(429);
      await send('register/verify').expect(400);
      await send('login').expect(400);

      for (let i = 0; i < 30; i++) await request(w.http).get('/auth/google').expect(404);
      await request(w.http).get('/auth/google').expect(429);
      await request(w.http).get('/auth/google/callback').expect(404).expect('x-ratelimit-limit', '30');
      await send('google/finish').expect('x-ratelimit-limit', '30');
    });

    it('slows down repeated wrong passwords, even when the right one follows', async () => {
      const p = await w.invite(w.roles.hr);
      const codes: number[] = [];
      for (let i = 0; i < 12; i++) codes.push((await signIn(p.email, `wrong-${i}`)).status);
      expect(codes.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
      expect(codes.at(-1)).toBe(429);
      await signIn(p.email, p.password).expect(429);
      // Someone else is not affected.
      await signIn(w.owner.email, 'Password123').expect(200);
    });

    it('ends other sessions when the password changes, and keeps this one', async () => {
      const p = await w.invite(w.roles.hr);
      const other = await signIn(p.email, p.password).expect(200);
      const cookie = String(other.headers['set-cookie']?.[0]).split(';')[0];
      const changed = await w.as(p.token).post('/auth/change-password', { currentPassword: NEW_PASSWORD, newPassword: 'Another-Pass-9' });
      expect(changed.status).toBe(200);
      await w.as(other.body.accessToken).get('/auth/me').expect(401);
      await request(w.http).post('/auth/refresh').set('Cookie', cookie).expect(401);
      await w.as(changed.body.accessToken).get('/auth/me').expect(200);
    });

    it('lets a temporary password do nothing but set a new one', async () => {
      const email = uniqueEmail('temp');
      const res = await w.made(`${w.c}/members`, { name: 'Temp Person', email, roleId: w.roles.project_manager, projectIds: [w.projectId] });
      const s = await signIn(email, res.temporaryPassword).expect(200);
      const me = w.as(s.body.accessToken);
      await me.get('/auth/me').expect(200);
      expect((await me.get(`${w.c}/projects`)).status).toBe(403);
      const next = await me.post('/auth/change-password', { currentPassword: res.temporaryPassword, newPassword: NEW_PASSWORD });
      await w.as(next.body.accessToken).get(`${w.c}/projects`).expect(200);
    });
  });
});
