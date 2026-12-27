import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createHash } from 'node:crypto';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import request from 'supertest';
import { config } from '../src/config.js';
import { uniqueEmail } from './helpers.js';
import { createWorld, type World } from './world.js';

const PASSWORD = 'Their-Own-Pass-1';

/** A stand-in for Google's token endpoint, which checks what we send as Google would. */
describe('Sign in with Google (e2e)', () => {
  let w: World;
  let google: Server;
  /** The claims it answers with, and the PKCE challenge it was given. */
  let claims: Record<string, unknown> = {};
  let challenge = '';
  const mailbox = new InMemoryMailTransport();
  const original = { ...config.google };

  beforeAll(async () => {
    w = await createWorld('Google Builders', (m) => m.overrideProvider(MailTransport).useValue(mailbox));
    google = createServer((req, res) => {
      let raw = '';
      req.on('data', (d) => (raw += d));
      req.on('end', () => {
        const f = new URLSearchParams(raw);
        const ok =
          f.get('client_secret') === 'secret-1' &&
          f.get('code') === 'good-code' &&
          f.get('redirect_uri') === `${config.webOrigin}/api/auth/google/callback` &&
          createHash('sha256').update(f.get('code_verifier') ?? '').digest('base64url') === challenge;
        const part = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
        res.writeHead(ok ? 200 : 400, { 'content-type': 'application/json' });
        res.end(JSON.stringify(ok ? { id_token: `${part({ alg: 'RS256' })}.${part(claims)}.c2ln` } : { error: 'invalid_grant' }));
      });
    });
    await new Promise<void>((r) => google.listen(0, '127.0.0.1', r));
    Object.assign(config.google, { clientId: 'client-1', clientSecret: 'secret-1', tokenUrl: `http://127.0.0.1:${(google.address() as AddressInfo).port}/token` });
  });
  afterAll(async () => {
    Object.assign(config.google, original);
    google.close();
    await w.app.close();
  });

  const cookiesOf = (res: request.Response) => ((res.headers['set-cookie'] as unknown as string[] | undefined) ?? []).map((c) => c.split(';')[0]).filter((c) => !c.endsWith('='));
  const start = async () => {
    const res = await request(w.http).get('/auth/google').expect(302);
    const url = new URL(res.headers.location);
    challenge = url.searchParams.get('code_challenge')!;
    return { url, cookie: cookiesOf(res).join('; '), state: url.searchParams.get('state')!, nonce: url.searchParams.get('nonce')! };
  };
  const person = (email: string, sub = `sub-${email}`) => ({ sub, email, email_verified: true, name: 'Asha Rao' });
  const back = (cookie: string, query: object) => request(w.http).get('/auth/google/callback').set('Cookie', cookie).query(query).expect(302);
  /** All the way through Google as this person. */
  const through = async (who: object, extra: object = {}) => {
    const s = await start();
    claims = { iss: 'https://accounts.google.com', aud: 'client-1', exp: Date.now() / 1000 + 600, nonce: s.nonce, ...who, ...extra };
    const res = await back(s.cookie, { state: s.state, code: 'good-code' });
    return { to: res.headers.location.replace(config.webOrigin, ''), cookie: cookiesOf(res).join('; ') };
  };
  const finish = (cookie: string, body: object) => request(w.http).post('/auth/google/finish').set('Cookie', cookie).send(body);
  const pending = (cookie: string) => request(w.http).get('/auth/google/pending').set('Cookie', cookie);
  const register = async (email: string) => (await request(w.http).post('/auth/register').send({ name: 'Has Account', email, password: PASSWORD, companyName: 'Has Builders' }).expect(201)).body;

  it('is offered only when set up', async () => {
    expect((await request(w.http).get('/auth/options').expect(200)).body).toEqual({ email: false, google: true });
    config.google.clientSecret = '';
    try {
      expect((await request(w.http).get('/auth/options').expect(200)).body.google).toBe(false);
      await request(w.http).get('/auth/google').expect(404);
      await request(w.http).get('/auth/google/callback').expect(404);
    } finally {
      config.google.clientSecret = 'secret-1';
    }
  });

  it('makes a new owner’s company from its name alone, then signs them in directly', async () => {
    const email = uniqueEmail('gowner');
    const { url } = await start();
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ client_id: 'client-1', scope: 'openid email profile', code_challenge_method: 'S256', response_type: 'code' });

    const first = await through(person(email.toUpperCase(), 'sub-owner'));
    expect(first.to).toBe('/google');
    expect(first.cookie).not.toContain('offsite_rt');
    expect((await pending(first.cookie).expect(200)).body).toEqual({ name: 'Asha Rao', email, step: 'company', invitedTo: [] });
    expect(await w.prisma.user.count({ where: { email } })).toBe(0);
    expect((await finish(first.cookie, {}).expect(400)).body.errors[0].path).toBe('companyName');
    const done = await finish(first.cookie, { companyName: 'Asha Homes' }).expect(200);
    expect(done.body).toMatchObject({ mustChangePassword: false, hasPassword: false, user: { email, name: 'Asha Rao' }, companies: [{ name: 'Asha Homes', role: { isAdmin: true } }] });
    expect(cookiesOf(done).join()).toContain('offsite_rt');
    expect((await finish(first.cookie, { companyName: 'Asha Homes' }).expect(200)).body.companies).toHaveLength(1); // sent twice

    // Google's id is what counts: the email there may change.
    const again = await through(person(uniqueEmail('renamed'), 'sub-owner'));
    expect(again.to).toBe('/');
    expect((await request(w.http).post('/auth/refresh').set('Cookie', again.cookie).expect(200)).body.user.email).toBe(email);

    await request(w.http).post('/auth/login').send({ email, password: 'anything-1' }).expect(401);
    expect((await w.as(done.body.accessToken).post('/auth/change-password', { currentPassword: 'x', newPassword: PASSWORD }).expect(400)).body.message).toContain('Google');
  });

  it('connects an existing Admin only with their password', async () => {
    const email = uniqueEmail('gadmin');
    await register(email);
    const g = await through(person(email));
    expect(g.to).toBe('/google');
    expect((await pending(g.cookie).expect(200)).body.step).toBe('password');
    expect((await finish(g.cookie, { companyName: 'Sneaky' }).expect(400)).body.errors[0].path).toBe('password');
    await finish(g.cookie, { password: 'wrong-guess' }).expect(400);
    expect((await w.prisma.user.findUniqueOrThrow({ where: { email } })).googleSub).toBeNull();
    expect((await finish(g.cookie, { password: PASSWORD }).expect(200)).body.companies).toHaveLength(1);
    expect((await through(person(email))).to).toBe('/');
    await request(w.http).post('/auth/login').send({ email, password: PASSWORD }).expect(200);
  });

  it('sends everyone who isn’t an Admin to email and password', async () => {
    const supervisor = await w.invite(w.roles.site_engineer);
    expect((await through(person(supervisor.email))).to).toBe('/login?google=team');

    // Connected while an Admin, not one any more.
    const email = uniqueEmail('was');
    await register(email);
    await finish((await through(person(email))).cookie, { password: PASSWORD }).expect(200);
    const member = await w.prisma.companyMember.findFirstOrThrow({ where: { user: { email } } });
    await w.prisma.companyMember.update({ where: { id: member.id }, data: { status: 'removed' } });
    expect((await through(person(email))).to).toBe('/login?google=team');
  });

  it('disconnects Google when an Admin changes the person’s email', async () => {
    config.mail.transport = 'off';
    const boss = await w.invite(w.roles.admin);
    await w.prisma.user.update({ where: { email: boss.email }, data: { googleSub: 'sub-boss' } });
    await w.admin.patch(`${w.c}/members/${boss.memberId}`, { name: 'Renamed Boss' }).expect(200);
    expect((await through(person(boss.email, 'sub-boss'))).to).toBe('/');
    await w.admin.patch(`${w.c}/members/${boss.memberId}`, { email: uniqueEmail('moved') }).expect(200);
    expect((await through(person(boss.email, 'sub-boss'))).to).toBe('/google');
  });

  it('tells someone invited that a company is waiting, and to add a password if they only use Google', async () => {
    config.mail.transport = 'file';
    try {
      const email = uniqueEmail('ginvited');
      await w.admin.post(`${w.c}/members`, { name: 'Invited', email, roleId: w.roles.accountant }).expect(201);
      const g = await through(person(email));
      expect((await pending(g.cookie).expect(200)).body).toMatchObject({ step: 'company', invitedTo: ['Google Builders'] });
      await finish(g.cookie, { companyName: 'Own Company' }).expect(200);
      const token = mailbox.mails.filter((m) => JSON.stringify(m.to).includes(email)).at(-1)!.links.find((l) => l.includes('/join#'))!.split('#')[1];
      expect((await request(w.http).post('/auth/invitation').send({ token }).expect(200)).body).toMatchObject({ hasAccount: true, needsPassword: true });
      await request(w.http).post('/auth/invitation/accept').send({ token, password: 'anything' }).expect(400);
    } finally {
      config.mail.transport = 'off';
    }
  });

  it('refuses anything that isn’t this sign-in', async () => {
    const who = person(uniqueEmail('forged'));
    const failed = '/login?google=failed';
    for (const extra of [{ aud: 'another-app' }, { iss: 'https://evil.example' }, { nonce: 'another' }, { exp: Date.now() / 1000 - 10 }, { sub: undefined }]) {
      const r = await through(who, extra);
      expect([JSON.stringify(extra), r.to, r.cookie]).toEqual([JSON.stringify(extra), failed, '']);
    }
    expect((await through(who, { email_verified: false })).to).toBe('/login?google=unverified');

    const s = await start();
    const to = async (cookie: string, query: object) => (await back(cookie, query)).headers.location.replace(config.webOrigin, '');
    expect(await to(s.cookie, { state: 'wrong', code: 'good-code' })).toBe(failed);
    expect(await to('', { state: s.state, code: 'good-code' })).toBe(failed);
    expect(await to(s.cookie, { state: s.state, code: 'bad-code' })).toBe(failed);
    expect(await to(s.cookie, { state: s.state })).toBe(failed);
    expect(await to(s.cookie, { state: s.state, error: 'access_denied' })).toBe('/login?google=cancelled');

    // Neither cookie passes for the other, or for a sign-in.
    const asPerson = s.cookie.replace('offsite_google=', 'offsite_google_person=');
    expect((await pending(asPerson).expect(400)).body.code).toBe('GOOGLE_ENDED');
    await finish('', { companyName: 'Nobody' }).expect(400);
    const real = await through(who);
    await w.as(real.cookie.split('=')[1]).get('/auth/me').expect(401);
    expect(await w.prisma.user.count({ where: { email: who.email } })).toBe(0);
  });
});
