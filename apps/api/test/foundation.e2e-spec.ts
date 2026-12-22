import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { auth, createTestApp, login, registerCompany, uniqueEmail, type Session } from './helpers.js';

describe('Milestone 1 foundation (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let owner: Session;

  beforeAll(async () => {
    app = await createTestApp();
    http = app.getHttpServer();
    owner = await registerCompany(app, 'Alpha Constructions');
  });

  afterAll(async () => {
    await app.close();
  });

  const roleId = async (s: Session, key: string) => {
    const res = await request(http).get(`/companies/${s.companyId}/roles`).set(auth(s.token)).expect(200);
    return res.body.find((r: { key: string }) => r.key === key).id as string;
  };

  const createProject = (s: Session, name: string) =>
    request(http).post(`/companies/${s.companyId}/projects`).set(auth(s.token)).send({ name, city: 'Indore' });

  describe('form validation', () => {
    const base = () => `/companies/${owner.companyId}`;

    it('rejects all-space passwords when registering and changing passwords', async () => {
      const password = ' '.repeat(8);
      await request(http).post('/auth/register')
        .send({ name: 'Owner', companyName: 'Test Company', email: uniqueEmail(), password }).expect(400);
      await request(http).post('/auth/change-password').set(auth(owner.token))
        .send({ currentPassword: 'Password123', newPassword: password }).expect(400);
    });

    it('reports all invalid company identifiers and rejects malformed worker and party contacts', async () => {
      const res = await request(http).patch(base()).set(auth(owner.token))
        .send({ name: 'Company', phone: 'abc', pan: 'xyz', gstin: 'abc' }).expect(400);
      expect(res.body.errors.map((e: { path: string }) => e.path).sort()).toEqual(['gstin', 'pan', 'phone']);
      await request(http).post(base() + '/workers').set(auth(owner.token))
        .send({ name: 'Worker', dailyWage: 100, phone: 'abc' }).expect(400);
      await request(http).post(base() + '/parties').set(auth(owner.token))
        .send({ type: 'vendor', name: 'Supplier', phone: '+91 123', gstin: 'XXXXXXXXXXXXXXX' }).expect(400);
    });

    it('returns budget, date and name errors together and saves blank budgets as null', async () => {
      const url = base() + '/projects';
      const res = await request(http).post(url).set(auth(owner.token))
        .send({ name: ' ', estimatedBudget: -1, startDate: '2026-03-02', endDate: '2026-03-01' }).expect(400);
      expect(res.body.errors.map((e: { path: string }) => e.path).sort()).toEqual(['endDate', 'estimatedBudget', 'name']);
      const saved = await request(http).post(url).set(auth(owner.token)).send({ name: 'No budget', estimatedBudget: '   ' }).expect(201);
      expect(saved.body.estimatedBudget).toBeNull();
    });

    it('rejects malformed payments and bank accounts before saving', async () => {
      const url = base() + '/finance';
      for (const amount of ['1,,2', '0x10', '100.9999', '1e10']) {
        const res = await request(http).post(url + '/payment-requests').set(auth(owner.token))
          .send({ purpose: 'Site materials', amount }).expect(400);
        expect(res.body.errors[0].path).toBe('amount');
      }
      const bank = await request(http).post(url + '/accounts').set(auth(owner.token))
        .send({ type: 'bank', name: 'Bank', accountNumber: '!!!', openingBalance: '1,,2' }).expect(400);
      expect(bank.body.errors.map((e: { path: string }) => e.path).sort()).toEqual(['accountNumber', 'openingBalance']);
    });
  });

  describe('auth', () => {
    it('registers a company with the five built-in roles and starter masters', async () => {
      const roles = await request(http).get(`/companies/${owner.companyId}/roles`).set(auth(owner.token)).expect(200);
      expect(roles.body.map((r: { name: string }) => r.name)).toEqual(
        expect.arrayContaining(['Admin', 'Project Manager', 'Site Engineer', 'Accountant', 'HR']),
      );
      const units = await request(http).get(`/companies/${owner.companyId}/masters/units`).set(auth(owner.token)).expect(200);
      expect(units.body.length).toBeGreaterThan(0);
    });

    it('rejects a duplicate email and a wrong password', async () => {
      await request(http)
        .post('/auth/register')
        .send({ name: 'Again', email: owner.email, password: 'Password123', companyName: 'Dup Co' })
        .expect(409);
      await request(http).post('/auth/login').send({ email: owner.email, password: 'wrong-password' }).expect(401);
    });

    it('requires a token on protected routes', async () => {
      await request(http).get('/auth/me').expect(401);
      await request(http).get('/auth/me').set(auth('not-a-token')).expect(401);
    });

    it('rotates refresh tokens and rejects a reused one', async () => {
      const first = await request(http).post('/auth/refresh').set('Cookie', owner.cookie).expect(200);
      expect(first.body.accessToken).toBeTruthy();
      // The old cookie was revoked by the rotation above; reusing it must fail.
      await request(http).post('/auth/refresh').set('Cookie', owner.cookie).expect(401);
    });
  });

  describe('tenant isolation', () => {
    it("hides another company's data behind 404", async () => {
      const other = await registerCompany(app, 'Beta Infra');
      const project = await createProject(other, 'Beta Secret Tower').expect(201);

      await request(http).get(`/companies/${other.companyId}/projects`).set(auth(owner.token)).expect(404);
      await request(http)
        .get(`/companies/${other.companyId}/projects/${project.body.id}`)
        .set(auth(owner.token))
        .expect(404);
      // Using one's own company id with another company's project id also finds nothing.
      await request(http)
        .get(`/companies/${owner.companyId}/projects/${project.body.id}`)
        .set(auth(owner.token))
        .expect(404);
    });
  });

  describe('roles, members and project access', () => {
    let engineer: { token: string };
    let engineerMemberId: string;
    let visibleProjectId: string;

    beforeAll(async () => {
      const visible = await createProject(owner, 'Visible Site').expect(201);
      await createProject(owner, 'Hidden Site').expect(201);
      visibleProjectId = visible.body.id;

      const email = uniqueEmail('engineer');
      const invite = await request(http)
        .post(`/companies/${owner.companyId}/members`)
        .set(auth(owner.token))
        .send({ name: 'Site Engineer', email, roleId: await roleId(owner, 'site_engineer'), projectIds: [visibleProjectId] })
        .expect(201);
      expect(invite.body.temporaryPassword).toMatch(/^\w{10}$/);
      engineerMemberId = invite.body.memberId;

      const session = await login(app, email, invite.body.temporaryPassword);
      expect(session.mustChangePassword).toBe(true);
      engineer = { token: session.accessToken };
    });

    it('shows a limited member only the projects they are assigned to', async () => {
      const res = await request(http).get(`/companies/${owner.companyId}/projects`).set(auth(engineer.token)).expect(200);
      expect(res.body.items.map((p: { name: string }) => p.name)).toEqual(['Visible Site']);
    });

    it("blocks actions the member's role doesn't allow", async () => {
      await createProject({ ...owner, token: engineer.token }, 'Not allowed').expect(403);
      await request(http).get(`/companies/${owner.companyId}/members`).set(auth(engineer.token)).expect(403);
      await request(http)
        .patch(`/companies/${owner.companyId}`)
        .set(auth(engineer.token))
        .send({ name: 'Hijacked' })
        .expect(403);
    });

    it('applies permission changes to a role immediately', async () => {
      const seRole = await roleId(owner, 'site_engineer');
      await request(http)
        .patch(`/companies/${owner.companyId}/roles/${seRole}`)
        .set(auth(owner.token))
        .send({ name: 'Site Engineer', permissions: { project: ['view', 'create'] } })
        .expect(200);
      await createProject({ ...owner, token: engineer.token }, 'Engineer project').expect(201);
    });

    it("changes a member's name and sign-in email", async () => {
      const email = uniqueEmail('renamed');
      await request(http)
        .patch(`/companies/${owner.companyId}/members/${engineerMemberId}`)
        .set(auth(owner.token))
        .send({ name: 'Renamed Engineer', email: email.toUpperCase() })
        .expect(200);
      const list = await request(http).get(`/companies/${owner.companyId}/members`).set(auth(owner.token)).expect(200);
      expect(list.body.find((m: { id: string }) => m.id === engineerMemberId)).toMatchObject({ name: 'Renamed Engineer', email });

      // Another login's email is refused.
      const taken = await request(http)
        .patch(`/companies/${owner.companyId}/members/${engineerMemberId}`)
        .set(auth(owner.token))
        .send({ email: owner.email })
        .expect(409);
      expect(taken.body.errors[0].path).toBe('email');
    });

    it("refuses to change the email of a login that belongs to another company too", async () => {
      const other = await registerCompany(app, 'Gamma Builders');
      const invite = await request(http)
        .post(`/companies/${owner.companyId}/members`)
        .set(auth(owner.token))
        .send({ name: 'Shared Person', email: other.email, roleId: await roleId(owner, 'site_engineer') })
        .expect(201);
      await request(http)
        .patch(`/companies/${owner.companyId}/members/${invite.body.memberId}`)
        .set(auth(owner.token))
        .send({ email: uniqueEmail('hijack') })
        .expect(400);
      // Saving with the same email (as the form does) still works.
      await request(http)
        .patch(`/companies/${owner.companyId}/members/${invite.body.memberId}`)
        .set(auth(owner.token))
        .send({ email: other.email, roleId: await roleId(owner, 'site_engineer') })
        .expect(200);
    });

    it('keeps at least one Admin', async () => {
      await request(http)
        .patch(`/companies/${owner.companyId}/members/${owner.memberId}`)
        .set(auth(owner.token))
        .send({ roleId: await roleId(owner, 'accountant') })
        .expect(400);
      await request(http).delete(`/companies/${owner.companyId}/members/${owner.memberId}`).set(auth(owner.token)).expect(400);
    });

    it('cuts off a removed member', async () => {
      await request(http)
        .delete(`/companies/${owner.companyId}/members/${engineerMemberId}`)
        .set(auth(owner.token))
        .expect(204);
      await request(http).get(`/companies/${owner.companyId}/projects`).set(auth(engineer.token)).expect(404);
    });

    it('refuses to edit the Admin role', async () => {
      await request(http)
        .patch(`/companies/${owner.companyId}/roles/${await roleId(owner, 'admin')}`)
        .set(auth(owner.token))
        .send({ name: 'Admin', permissions: {} })
        .expect(400);
    });
  });

  describe('projects', () => {
    it('validates input with field errors', async () => {
      const res = await request(http)
        .post(`/companies/${owner.companyId}/projects`)
        .set(auth(owner.token))
        .send({ name: 'Bad dates', startDate: '2027-05-01', endDate: '2027-01-01' })
        .expect(400);
      expect(res.body.errors[0].path).toBe('endDate');
    });

    it('pins a project to the top of the list', async () => {
      const p = await createProject(owner, 'Zeta pinned').expect(201);
      await request(http).post(`/companies/${owner.companyId}/projects/${p.body.id}/pin`).set(auth(owner.token)).expect(204);
      const list = await request(http).get(`/companies/${owner.companyId}/projects`).set(auth(owner.token)).expect(200);
      expect(list.body.items[0]).toMatchObject({ id: p.body.id, pinned: true });
    });

    it('archives a project out of the default list', async () => {
      const p = await createProject(owner, 'To archive').expect(201);
      await request(http)
        .patch(`/companies/${owner.companyId}/projects/${p.body.id}/status`)
        .set(auth(owner.token))
        .send({ status: 'archived' })
        .expect(200);
      const list = await request(http).get(`/companies/${owner.companyId}/projects?pageSize=200`).set(auth(owner.token)).expect(200);
      expect(list.body.items.find((i: { id: string }) => i.id === p.body.id)).toBeUndefined();
    });

    it('exports projects as Excel', async () => {
      const res = await request(http).get(`/companies/${owner.companyId}/projects/export`).set(auth(owner.token)).expect(200);
      expect(res.headers['content-type']).toContain('spreadsheetml');
    });
  });

  describe('files', () => {
    it('uploads a file and serves it only through a valid signed link', async () => {
      const p = await createProject(owner, 'Files project').expect(201);
      const base = `/companies/${owner.companyId}/projects/${p.body.id}`;
      const folder = await request(http).post(`${base}/folders`).set(auth(owner.token)).send({ name: 'Drawings' }).expect(201);
      await request(http).post(`${base}/files`).set(auth(owner.token))
        .field('folderId', folder.body.id).attach('file', Buffer.alloc(0), 'empty.txt').expect(400);
      const up = await request(http)
        .post(`${base}/files`)
        .set(auth(owner.token))
        .field('folderId', folder.body.id)
        .attach('file', Buffer.from('hello offsite'), { filename: 'note.txt', contentType: 'text/plain' })
        .expect(201);

      const listing = await request(http).get(`${base}/files?folderId=${folder.body.id}`).set(auth(owner.token)).expect(200);
      expect(listing.body.files).toHaveLength(1);
      expect(listing.body.breadcrumb).toEqual([{ id: folder.body.id, name: 'Drawings' }]);

      const url = (up.body.url as string).replace(/^\/api/, '');
      const ok = await request(http).get(url).expect(200);
      expect(ok.text).toBe('hello offsite');
      await request(http).get(url.replace(/sig=[^&]+/, 'sig=forged')).expect(403);

      await request(http).post(`${base}/files`).set(auth(owner.token))
        .attach('file', Buffer.from('x'), { filename: 'evil.exe', contentType: 'application/octet-stream' })
        .expect(400);
      await request(http).delete(`${base}/folders/${folder.body.id}`).set(auth(owner.token)).expect(400);
    });
  });
});
