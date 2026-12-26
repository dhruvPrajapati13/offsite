import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import request from 'supertest';
import { config } from '../src/config.js';
import { deliverable } from '../src/mail/mail.service.js';
import { NEW_PASSWORD, uniqueEmail } from './helpers.js';
import { createWorld, type World } from './world.js';

const PASSWORD = 'Chosen-Pass-1';

describe('Sign-up codes and invitations (e2e)', () => {
  let w: World;
  let other: string; // another company's owner
  const mailbox = new InMemoryMailTransport();
  const post = (url: string, body: object) => request(w.http).post(url).send(body);
  const mailsTo = (email: string) => mailbox.mails.filter((m) => JSON.stringify(m.to).includes(email));

  beforeAll(async () => {
    w = await createWorld('Invite Builders', (m) => m.overrideProvider(MailTransport).useValue(mailbox));
    const res = await post('/auth/register', { name: 'Other Owner', email: uniqueEmail('other'), password: PASSWORD, companyName: 'Other Builders' }).expect(201);
    other = res.body.accessToken;
  });
  beforeEach(() => {
    config.mail.transport = 'file';
    mailbox.clear();
  });
  afterEach(() => (config.mail.transport = 'off'));
  afterAll(() => w.app.close());

  describe('sign-up', () => {
    const form = (email: string, extra: object = {}) => ({ name: 'New Owner', email, password: PASSWORD, companyName: 'New Builders', ...extra });
    const codeTo = (email: string) => /font-size:32px[^>]*>(\d{6})</.exec(mailsTo(email).at(-1)!.html!)![1];
    const wrong = (code: string) => (code === '111111' ? '222222' : '111111');
    const start = async (extra?: object) => {
      const email = uniqueEmail('signup');
      const res = await post('/auth/register', form(email, extra)).expect(201);
      return { email, id: res.body.verification.id as string, res };
    };

    it('makes the account and company only once the mailed code is entered', async () => {
      const { email, id, res } = await start();
      expect(res.body).toEqual({ verification: { id, email } });
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(await w.prisma.user.count({ where: { email } })).toBe(0);
      await post('/auth/login', { email, password: PASSWORD }).expect(401);
      const code = codeTo(email);
      expect(JSON.stringify(await w.prisma.pendingSignup.findUnique({ where: { id } }))).not.toContain(code);

      const bad = await post('/auth/register/verify', { id, code: wrong(code) }).expect(400);
      expect(bad.body.errors[0].path).toBe('code');
      const done = await post('/auth/register/verify', { id, code }).expect(200);
      expect(done.body.companies[0]).toMatchObject({ name: 'New Builders', role: { isAdmin: true } });
      expect(done.headers['set-cookie']).toBeDefined();
      await post('/auth/register/verify', { id, code }).expect(400);
      await post('/auth/login', { email, password: PASSWORD }).expect(200);
      await post('/auth/register', form(email)).expect(409);
    });

    it('refuses an expired code, and one replaced by a newer mail', async () => {
      const { email, id } = await start();
      const first = codeTo(email);
      await w.prisma.pendingSignup.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await post('/auth/register/verify', { id, code: first }).expect(400)).body.message).toContain('expired');
      await post('/auth/register/resend', { id }).expect(204);
      const second = codeTo(email);
      if (second !== first) await post('/auth/register/verify', { id, code: first }).expect(400);
      await post('/auth/register/verify', { id, code: second }).expect(200);
    });

    it('does not let one sign-up be finished with the code of another for the same address', async () => {
      const email = uniqueEmail('shared');
      const mine = (await post('/auth/register', form(email)).expect(201)).body.verification.id;
      const myCode = codeTo(email);
      const theirs = (await post('/auth/register', form(email, { password: 'Someone-Elses-1' })).expect(201)).body.verification.id;
      const theirCode = codeTo(email);
      if (myCode !== theirCode) {
        await post('/auth/register/verify', { id: mine, code: theirCode }).expect(400);
        await post('/auth/register/verify', { id: theirs, code: myCode }).expect(400);
      }
      await post('/auth/register/verify', { id: mine, code: myCode }).expect(200);
      await post('/auth/login', { email, password: 'Someone-Elses-1' }).expect(401);
      await post('/auth/register/verify', { id: theirs, code: theirCode }).expect(400);
    });

    it('limits guesses, even when the right code follows, and codes asked for', async () => {
      const { email, id } = await start();
      const code = codeTo(email);
      const statuses: number[] = [];
      for (let i = 0; i < 11; i++) statuses.push((await post('/auth/register/verify', { id, code: wrong(code) })).status);
      expect(statuses.at(-1)).toBe(429);
      await post('/auth/register/verify', { id, code }).expect(429);
      expect(await w.prisma.user.count({ where: { email } })).toBe(0);

      const again = await start();
      const sent: number[] = [];
      for (let i = 0; i < 10; i++) sent.push((await post('/auth/register/resend', { id: again.id })).status);
      expect(sent.at(-1)).toBe(429);
      expect(mailsTo(again.email)).toHaveLength(10);
    });

    it('says so when the mail can’t be sent', async () => {
      const send = vi.spyOn(mailbox, 'send').mockRejectedValue(new Error('mail server is down'));
      try {
        await post('/auth/register', form(uniqueEmail('nomail'))).expect(503);
      } finally {
        send.mockRestore();
      }
    }, 60_000);
  });

  describe('invitations', () => {
    const invite = (email: string, extra: object = {}) =>
      w.admin.post(`${w.c}/members`, { name: 'Invited Person', email, phone: '9000012345', roleId: w.roles.site_engineer, projectIds: [w.projectId], ...extra });
    const pending = async () => (await w.admin.get(`${w.c}/members/invitations`).expect(200)).body as { id: string; email: string; expired: boolean }[];
    const idOf = async (email: string) => (await pending()).find((i) => i.email === email)!.id;
    const members = async () => (await w.admin.get(`${w.c}/members`).expect(200)).body as { email: string; role: { id: string }; projectIds: string[]; phone: string | null }[];
    const tokenTo = async (email: string, nth = 1) => {
      await vi.waitFor(() => expect(mailsTo(email).length).toBeGreaterThanOrEqual(nth));
      return mailsTo(email).at(-1)!.links.find((l) => l.includes('/join#'))!.split('#')[1];
    };
    const accept = (token: string, password = PASSWORD) => post('/auth/invitation/accept', { token, password });

    it('keeps someone pending until they accept, then gives them the role and projects', async () => {
      const email = uniqueEmail('new');
      const res = await invite(email).expect(201);
      expect(res.body).toMatchObject({ temporaryPassword: null, emailed: true });
      expect(await pending()).toContainEqual(expect.objectContaining({ email, expired: false, invitedBy: 'Owner Person', projectIds: [w.projectId] }));
      expect((await members()).some((m) => m.email === email)).toBe(false);
      expect(await w.prisma.user.count({ where: { email } })).toBe(0);

      const token = await tokenTo(email);
      expect(await w.prisma.invitation.count({ where: { tokenHash: token } })).toBe(0);
      const view = await post('/auth/invitation', { token }).expect(200);
      expect(view.body).toEqual({ companyName: 'Invite Builders', roleName: 'Supervisor', invitedBy: 'Owner Person', name: 'Invited Person', email, hasAccount: false });
      expect((await accept(token, 'short').expect(400)).body.errors[0].path).toBe('password');

      const joined = await accept(token).expect(200);
      expect(joined.body).toMatchObject({ companyId: w.owner.companyId, mustChangePassword: false, user: { email } });
      await w.as(joined.body.accessToken).get(w.p).expect(200);
      await w.as(joined.body.accessToken).get(`${w.c}/finance/overview`).expect(403);
      expect((await members()).find((m) => m.email === email)).toMatchObject({ role: { id: w.roles.site_engineer }, projectIds: [w.projectId], phone: '9000012345' });
      expect((await pending()).some((i) => i.email === email)).toBe(false);
      await accept(token).expect(400);
      await post('/auth/login', { email, password: PASSWORD }).expect(200);
      expect((await invite(email).expect(409)).body.message).toContain('already a member');
    });

    it('asks someone with an account for that account’s password', async () => {
      const email = uniqueEmail('has');
      config.mail.transport = 'off';
      await post('/auth/register', { name: 'Has Account', email, password: 'Their-Own-Pass-1', companyName: 'Their Builders' }).expect(201);
      config.mail.transport = 'file';
      await invite(email).expect(201);
      const token = await tokenTo(email);
      expect((await post('/auth/invitation', { token }).expect(200)).body.hasAccount).toBe(true);
      // The account exists, but it is not in the company until its password is given with the link.
      const session = await post('/auth/login', { email, password: 'Their-Own-Pass-1' }).expect(200);
      await w.as(session.body.accessToken).get(w.p).expect(404);
      expect((await accept(token).expect(400)).body.errors[0].path).toBe('password');
      const joined = await accept(token, 'Their-Own-Pass-1').expect(200);
      expect(joined.body.companies.map((c: { name: string }) => c.name)).toEqual(['Their Builders', 'Invite Builders']);
      expect(joined.body.user.name).toBe('Has Account');
    });

    it('lets a link be used once, even twice at the same time', async () => {
      const email = uniqueEmail('twice');
      await invite(email).expect(201);
      const token = await tokenTo(email);
      const both = await Promise.all([accept(token), accept(token, 'Chosen-Pass-2')]);
      const statuses = both.map((r) => r.status);
      expect(statuses.filter((s) => s === 200)).toHaveLength(1);
      expect(statuses.every((s) => s === 200 || s === 400)).toBe(true);
      expect((await members()).filter((m) => m.email === email)).toHaveLength(1);
    });

    it('stops a link that was resent, cancelled or has expired', async () => {
      const email = uniqueEmail('stopped');
      await invite(email).expect(201);
      const first = await tokenTo(email);
      expect((await invite(email).expect(409)).body.errors[0].path).toBe('email');
      const id = await idOf(email);
      await w.admin.post(`${w.c}/members/invitations/${id}/resend`).expect(204);
      const second = await tokenTo(email, 2);
      await accept(first).expect(400);
      await w.prisma.invitation.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await accept(second).expect(400)).body).toMatchObject({ code: 'INVITE_ENDED', message: expect.stringContaining('expired') as string });
      expect((await pending()).find((i) => i.email === email)?.expired).toBe(true);
      await w.admin.post(`${w.c}/members/invitations/${id}/resend`).expect(204);
      const third = await tokenTo(email, 3);
      await post('/auth/invitation', { token: third }).expect(200);
      await w.admin.del(`${w.c}/members/invitations/${id}`).expect(204);
      await accept(third).expect(400);
      expect(await w.prisma.user.count({ where: { email } })).toBe(0);
      await w.admin.del(`${w.c}/members/invitations/${id}`).expect(404);
    });

    it('brings back someone who was removed, with the new access', async () => {
      const person = await w.invite(w.roles.accountant).catch(() => null);
      expect(person).toBeNull(); // mail is on: no temporary password to sign in with
      config.mail.transport = 'off';
      const old = await w.invite(w.roles.accountant);
      await w.admin.del(`${w.c}/members/${old.memberId}`).expect(204);
      config.mail.transport = 'file';
      await invite(old.email).expect(201);
      const joined = await accept(await tokenTo(old.email), NEW_PASSWORD).expect(200);
      expect(joined.body.companies).toEqual([expect.objectContaining({ memberId: old.memberId, role: expect.objectContaining({ key: 'site_engineer' }) as object })]);
    });

    it('counts pending invites as seats', async () => {
      const before = (await w.prisma.company.findUniqueOrThrow({ where: { id: w.owner.companyId } })).seatLimit;
      const used = (await members()).length + (await pending()).filter((i) => !i.expired).length;
      const seats = (seatLimit: number) => w.prisma.company.update({ where: { id: w.owner.companyId }, data: { seatLimit } });
      try {
        await seats(used + 1);
        const email = uniqueEmail('last');
        await invite(email).expect(201);
        expect((await invite(uniqueEmail('over')).expect(400)).body.message).toContain('pending invites');
        await w.admin.post(`${w.c}/members/invitations/${await idOf(email)}/resend`).expect(204); // it already holds its seat
        const token = await tokenTo(email, 2);
        await seats((await members()).length);
        expect((await accept(token).expect(400)).body.message).toContain('no free seat');
        await seats(used + 1);
        await accept(token).expect(200); // the refused try left the link usable
      } finally {
        await seats(before);
      }
    });

    it('keeps invites to people who may manage that role, in that company', async () => {
      const adminEmail = uniqueEmail('boss');
      await invite(adminEmail, { roleId: w.roles.admin }).expect(201);
      const id = await idOf(adminEmail);
      config.mail.transport = 'off';
      const office = await w.made(`${w.c}/roles`, { name: 'Office desk', permissions: { settings: ['view', 'edit'], project: ['view'] } });
      const clerk = w.as((await w.invite(office.id)).token);
      const supervisor = w.as((await w.invite(w.roles.site_engineer)).token);
      config.mail.transport = 'file';
      await clerk.post(`${w.c}/members`, { name: 'My Friend', email: uniqueEmail('friend'), roleId: w.roles.admin }).expect(403);
      await clerk.post(`${w.c}/members/invitations/${id}/resend`).expect(403);
      await clerk.del(`${w.c}/members/invitations/${id}`).expect(403);
      await supervisor.get(`${w.c}/members/invitations`).expect(403);
      await w.as(other).get(`${w.c}/members/invitations`).expect(404);
      const otherCompany = (await w.as(other).get('/auth/me').expect(200)).body.companies[0].id;
      await w.as(other).del(`/companies/${otherCompany}/members/invitations/${id}`).expect(404);
      await w.as(other).post(`/companies/${otherCompany}/members/invitations/${id}/resend`).expect(404);
      expect((await w.as(other).get(`/companies/${otherCompany}/members/invitations`).expect(200)).body).toEqual([]);

      // A role someone is invited with stays until the invite is cancelled.
      const temp = await w.made(`${w.c}/roles`, { name: 'Short lived', permissions: { project: ['view'] } });
      const email = uniqueEmail('role');
      await invite(email, { roleId: temp.id }).expect(201);
      await w.admin.del(`${w.c}/roles/${temp.id}`).expect(400);
      await w.admin.del(`${w.c}/members/invitations/${await idOf(email)}`).expect(204);
      await w.admin.del(`${w.c}/roles/${temp.id}`).expect(204);
    });

    it('is written to the activity log', async () => {
      const email = uniqueEmail('logged');
      await invite(email).expect(201);
      const id = await idOf(email);
      await accept(await tokenTo(email)).expect(200);
      const log = (await w.admin.get(`${w.c}/audit/record/${id}`).expect(200)).body as { action: string; title: string }[];
      expect(log).toEqual([expect.objectContaining({ action: 'invite', entity: 'invitation', title: 'Invited Person' })]);
      const recent = (await w.admin.get(`${w.c}/audit?entity=member`).expect(200)).body as { action: string; title: string; by: string }[];
      expect(recent[0]).toMatchObject({ action: 'join', title: email, by: 'Invited Person' });
    });
  });

  it('never sends real mail to addresses that can’t receive any', () => {
    config.mail.transport = 'smtp';
    expect(['admin@offsite.test', 'a@example.com', 'a@mail.example.org', 'A@SITE.TEST'].map(deliverable)).toEqual([false, false, false, false]);
    expect(['a@gmail.com', 'a@testbuilders.com', 'a@myexample.com', 'a@latest.in'].map(deliverable)).toEqual([true, true, true, true]);
    config.mail.transport = 'file';
    expect(deliverable('admin@offsite.test')).toBe(true);
  });
});
