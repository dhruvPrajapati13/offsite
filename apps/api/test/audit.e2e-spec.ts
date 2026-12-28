import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import { config } from '../src/config.js';
import { todayIso } from '../src/common/today.js';
import { MailService } from '../src/mail/mail.service.js';
import { auth, registerCompany, uniqueEmail } from './helpers.js';
import { createWorld, day, type World } from './world.js';

interface Entry {
  action: string;
  entity: string;
  by: string | null;
  title: string | null;
  fields: { label: string; from: string | null; to: string | null }[];
}

describe('Hosting safety (e2e)', () => {
  let w: World;
  const mailbox = new InMemoryMailTransport();
  const expense = (amount: number, extra: object = {}) => ({ type: 'expense', date: day(), amount, reference: `E${amount}`, ...extra });
  const expenses = () => w.prisma.transaction.count({ where: { projectId: w.projectId, type: 'expense', deletedAt: null } });

  beforeAll(async () => {
    w = await createWorld('Audit Builders', (m) => m.overrideProvider(MailTransport).useValue(mailbox));
  });
  afterAll(() => w.app.close());

  describe('activity log', () => {
    it('keeps the old and new value of what changed, and only that', async () => {
      const id = (await w.made(`${w.c}/parties`, { type: 'vendor', name: 'Old Name', phone: '9000000001' })).id;
      await w.admin.patch(`${w.c}/parties/${id}`, { type: 'vendor', name: 'New Name', phone: '9000000001' }).expect(200);
      const log: Entry[] = (await w.admin.get(`${w.c}/audit/record/${id}`).expect(200)).body;
      expect(log.map((e) => e.action)).toEqual(['update', 'create']);
      expect(log[0]).toMatchObject({ entity: 'party', title: 'New Name', by: 'Owner Person', fields: [{ label: 'Name', from: 'Old Name', to: 'New Name' }] });
    });

    it('never keeps identity or bank numbers in full', async () => {
      const id = (await w.made(`${w.c}/parties`, { type: 'staff', name: 'Private Person', aadhaar: '234567890123', pan: 'ABCDE1234F' })).id;
      await w.admin.patch(`${w.c}/parties/${id}`, { type: 'staff', name: 'Private Person', aadhaar: '234567899999', pan: 'ABCDE9999F' }).expect(200);
      const bank = { name: 'Second bank', type: 'bank' };
      const account = (await w.made(`${w.c}/finance/accounts`, { ...bank, accountNumber: '123456789012' })).id;
      await w.admin.patch(`${w.c}/finance/accounts/${account}`, { ...bank, accountNumber: '999956789999' }).expect(200);
      const rows = await w.prisma.auditLog.findMany({ where: { entityId: { in: [id, account] } } });
      expect(rows.length).toBe(4);
      const kept = JSON.stringify(rows);
      for (const secret of ['234567890123', '234567899999', 'ABCDE1234F', 'ABCDE9999F', '123456789012', '999956789999']) expect(kept).not.toContain(secret);
      expect(kept).toContain('••••');
    });

    it('is saved with the change or not at all', async () => {
      const before = await expenses();
      await w.prisma.$executeRawUnsafe(`ALTER TABLE "AuditLog" ADD CONSTRAINT no_audit CHECK ("entity" <> 'transaction') NOT VALID`);
      try {
        await w.admin.post(`${w.p}/transactions`, expense(711)).expect(500);
      } finally {
        await w.prisma.$executeRawUnsafe(`ALTER TABLE "AuditLog" DROP CONSTRAINT no_audit`);
      }
      expect(await expenses()).toBe(before);
    });

    it('is for Admins of the company only', async () => {
      const pm = await w.invite(w.roles.project_manager);
      await w.as(pm.token).get(`${w.c}/audit`).expect(403);
      const other = await registerCompany(w.app, 'Other Builders');
      await w.as(other.token).get(`${w.c}/audit`).expect((r) => expect([403, 404]).toContain(r.status));
      const party = w.vendorId;
      const seen = await w.as(other.token).get(`/companies/${other.companyId}/audit/record/${party}`).expect(200);
      expect(seen.body).toEqual([]);
      expect((await w.admin.get(`${w.c}/audit?entity=party&limit=2`).expect(200)).body).toHaveLength(2);
    });
  });

  describe('two people editing the same record', () => {
    it('refuses the second save and keeps the first', async () => {
      const party = await w.made(`${w.c}/parties`, { type: 'vendor', name: 'Shared' });
      const save = (name: string) => w.admin.patch(`${w.c}/parties/${party.id}`, { type: 'vendor', name }).set('If-Match', String(party.version));
      await save('First').expect(200);
      const second = await save('Second').expect(409);
      expect(second.body.code).toBe('STALE');
      expect((await w.prisma.party.findUniqueOrThrow({ where: { id: party.id } })).name).toBe('First');
    });

    it('lets one of two saves at the same moment through', async () => {
      const t = await w.made(`${w.p}/transactions`, expense(500));
      const both = await Promise.all([501, 502].map((n) => w.admin.patch(`${w.p}/transactions/${t.id}`, expense(n)).set('If-Match', String(t.version))));
      expect(both.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 409]);
    });
  });

  describe('the same save sent twice', () => {
    it('saves once and answers the same, also when sent together', async () => {
      const before = await expenses();
      const key = randomUUID();
      const send = () => w.admin.post(`${w.p}/transactions`, expense(321)).set('Idempotency-Key', key);
      const results = [...(await Promise.all([send(), send(), send()])), await send()];
      expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201]);
      expect(new Set(results.map((r) => r.body.id)).size).toBe(1);
      expect(results.filter((r) => r.headers['idempotent-replayed']).length).toBe(3);
      expect(await expenses()).toBe(before + 1);
    });

    it('refuses the key for a different save, and frees it when the save fails', async () => {
      const key = randomUUID();
      await w.admin.post(`${w.p}/transactions`, expense(0)).set('Idempotency-Key', key).expect(400);
      await w.admin.post(`${w.p}/transactions`, expense(322)).set('Idempotency-Key', key).expect(201);
      await w.admin.post(`${w.p}/transactions`, expense(323)).set('Idempotency-Key', key).expect(422);
    });
  });

  describe('long lists', () => {
    it('pages through every transaction once, with totals over all of them', async () => {
      const project = (await w.made(`${w.c}/projects`, { name: 'Paged Site' })).id;
      const url = `${w.c}/projects/${project}/transactions`;
      for (let i = 1; i <= 7; i++) await w.made(url, expense(i * 10));
      const seen: string[] = [];
      let cursor: string | undefined;
      let pages = 0;
      do {
        const res = await w.admin.get(`${url}?limit=3${cursor ? `&cursor=${cursor}` : ''}`).expect(200);
        const items = res.body.items as { id: string }[];
        seen.push(...items.map((i) => i.id));
        cursor = res.headers['x-next-cursor'];
        pages++;
        expect(JSON.stringify(res.body.totals ?? res.body.summary)).toContain('280');
      } while (cursor);
      expect(pages).toBe(3);
      expect(new Set(seen).size).toBe(7);
      expect(seen).toHaveLength(7);
    });
  });

  describe('mail', () => {
    afterEach(() => {
      config.mail.transport = 'off';
      mailbox.clear();
    });
    const on = () => (config.mail.transport = 'file');
    const tokenIn = (email: string) => mailbox.mails.filter((m) => JSON.stringify(m.to).includes(email)).at(-1)!.links.find((l) => l.includes('#'))!.split('#')[1];
    const post = (url: string, body: object) => request(w.http).post(url).send(body);

    it('sends a link that sets a password once when an Admin resets it', async () => {
      const { email, memberId } = await w.invite(w.roles.project_manager);
      on();
      const res = await w.admin.post(`${w.c}/members/${memberId}/reset-password`).expect(200);
      expect(res.body).toMatchObject({ temporaryPassword: null, emailed: true });
      await vi.waitFor(() => expect(mailbox.mails.length).toBe(1));
      const token = tokenIn(email);
      expect(await w.prisma.passwordReset.count({ where: { tokenHash: token } })).toBe(0);
      const session = await post('/auth/reset-password', { token, newPassword: 'Chosen-Pass-1' }).expect(200);
      expect(session.body.mustChangePassword).toBe(false);
      await request(w.http).get(`${w.p}`).set(auth(session.body.accessToken)).expect(200);
      await post('/auth/reset-password', { token, newPassword: 'Chosen-Pass-2' }).expect(400);
      await post('/auth/login', { email, password: 'Chosen-Pass-1' }).expect(200);
    });

    it('resets a forgotten password and signs other devices out', async () => {
      const person = await w.invite(w.roles.project_manager);
      on();
      await post('/auth/forgot-password', { email: person.email }).expect(204);
      await vi.waitFor(() => expect(mailbox.mails.length).toBe(1));
      const first = tokenIn(person.email);
      await post('/auth/forgot-password', { email: person.email }).expect(204);
      await vi.waitFor(() => expect(mailbox.mails.length).toBe(2));
      await post('/auth/reset-password', { token: first, newPassword: 'Chosen-Pass-1' }).expect(400); // replaced by the second
      const token = tokenIn(person.email);
      const both = await Promise.all(['Chosen-Pass-1', 'Chosen-Pass-2'].map((newPassword) => post('/auth/reset-password', { token, newPassword })));
      expect(both.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 400]);
      await request(w.http).get('/auth/me').set(auth(person.token)).expect(401);
      await post('/auth/login', { email: person.email, password: person.password }).expect(401);
    });

    it('does not say whether an account exists, and an expired link does nothing', async () => {
      const person = await w.invite(w.roles.project_manager);
      on();
      await post('/auth/forgot-password', { email: uniqueEmail('nobody') }).expect(204);
      await post('/auth/forgot-password', { email: person.email }).expect(204);
      await vi.waitFor(() => expect(mailbox.mails.length).toBe(1));
      await w.prisma.passwordReset.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
      await post('/auth/reset-password', { token: tokenIn(person.email), newPassword: 'Chosen-Pass-1' }).expect(400);
    });

    it('sends approval mail after the save, and again later when the server refuses it', async () => {
      const ruleId = (await w.rule('payment_request')).id;
      const asker = w.as((await w.invite(w.roles.admin, [])).token); // the others with the role are told
      try {
        on();
        const send = vi.spyOn(mailbox, 'send').mockRejectedValue(new Error('mail server is down'));
        await asker.post(`${w.c}/finance/payment-requests`, { projectId: w.projectId, partyId: w.vendorId, amount: 900, purpose: 'Cement <b>advance</b>', neededBy: day(2) }).expect(201);
        await vi.waitFor(async () => expect(await w.prisma.mailQueue.findFirst({ where: { sentAt: null } })).toMatchObject({ attempts: 1, lastError: expect.stringContaining('mail server is down') as string }), { timeout: 15_000 });
        send.mockRestore();
        expect(mailbox.mails).toHaveLength(0);
        await w.app.get(MailService).flush();
        expect(mailbox.mails).toHaveLength(0); // not due yet
        await w.prisma.mailQueue.updateMany({ where: { sentAt: null }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
        await w.app.get(MailService).flush();
        expect(mailbox.mails).toHaveLength(1);
        expect(mailbox.mails[0].html).not.toContain('<b>advance');
      } finally {
        await w.admin.del(`${w.c}/approval-rules/${ruleId}`);
      }
    });

    it('gives a temporary password instead when mail is off, never for an Admin by a non-Admin', async () => {
      await request(w.http).get('/auth/options').expect(200, { email: false, google: false });
      await post('/auth/forgot-password', { email: w.owner.email }).expect(400);
      const person = await w.invite(w.roles.project_manager);
      const res = await w.admin.post(`${w.c}/members/${person.memberId}/reset-password`).expect(200);
      expect(res.body.emailed).toBe(false);
      await request(w.http).get('/auth/me').set(auth(person.token)).expect(401);
      const again = await post('/auth/login', { email: person.email, password: res.body.temporaryPassword }).expect(200);
      expect(again.body.mustChangePassword).toBe(true);
      const role = await w.made(`${w.c}/roles`, { name: 'Office', permissions: { settings: ['view', 'edit'], project: ['view'] } });
      const clerk = await w.invite(role.id);
      await w.as(clerk.token).post(`${w.c}/members/${w.owner.memberId}/reset-password`).expect(403);
    });
  });

  it('takes today from India, not from the server clock', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-31T20:00:00Z') });
    try {
      expect(todayIso()).toBe('2027-01-01');
    } finally {
      vi.useRealTimers();
    }
  });
});
