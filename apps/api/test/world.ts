import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { auth, createTestApp, login, registerCompany, uniqueEmail, type Session } from './helpers.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

export const day = (offset = 0) => new Date(Date.now() + 5.5 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);

export interface Person {
  token: string;
  memberId: string;
  email: string;
  password: string;
}

/** A company with one project, a vendor, a client, a bank account and helpers to call the API as someone. */
export async function createWorld(name: string, adjust?: Parameters<typeof createTestApp>[0]) {
  const app: INestApplication = await createTestApp(adjust);
  const http = app.getHttpServer();
  const prisma = app.get(PrismaService);
  const owner: Session = await registerCompany(app, name);
  const c = `/companies/${owner.companyId}`;

  const as = (token: string) => ({
    get: (url: string) => request(http).get(url).set(auth(token)),
    post: (url: string, body: object = {}) => request(http).post(url).set(auth(token)).send(body),
    patch: (url: string, body: object = {}) => request(http).patch(url).set(auth(token)).send(body),
    put: (url: string, body: object = {}) => request(http).put(url).set(auth(token)).send(body),
    del: (url: string) => request(http).delete(url).set(auth(token)),
  });
  const admin = as(owner.token);
  const made = async (url: string, body: object) => (await admin.post(url, body).expect(201)).body;

  const roles: Record<string, string> = {};
  for (const r of (await admin.get(`${c}/roles`).expect(200)).body) roles[r.key] = r.id;
  const projectId: string = (await made(`${c}/projects`, { name: `${name} Site` })).id;
  const vendorId: string = (await made(`${c}/parties`, { type: 'vendor', name: 'Shree Traders' })).id;
  const clientId: string = (await made(`${c}/parties`, { type: 'client', name: 'Green Homes' })).id;
  const accountId: string = (await made(`${c}/finance/accounts`, { name: 'Main bank', type: 'bank', openingBalance: 1_000_000 })).id;

  async function invite(roleId: string, projectIds: string[] = [projectId]): Promise<Person> {
    const email = uniqueEmail('person');
    const res = await admin.post(`${c}/members`, { name: 'Test Person', email, roleId, projectIds }).expect(201);
    const s = await login(app, email, res.body.temporaryPassword);
    return { token: s.accessToken, memberId: res.body.memberId, email, password: s.password };
  }

  /** Approval rule with one Admin level, for amounts from `minAmount`. */
  const rule = (docType: string, minAmount: number | null = null) =>
    made(`${c}/approval-rules`, { docType, name: `${docType} rule`, minAmount, levels: [{ roleId: roles.admin }] });
  const decide = async (docType: string, docId: string, decision: 'approve' | 'reject', token = owner.token): Promise<request.Response> => {
    const view = (await as(token).get(`${c}/approvals/for/${docType}/${docId}`).expect(200)).body;
    return as(token).post(`${c}/approvals/${view.id}/decision`, { decision });
  };

  return { app, http, prisma, owner, admin, as, made, c, p: `${c}/projects/${projectId}`, projectId, vendorId, clientId, accountId, roles, invite, rule, decide };
}
export type World = Awaited<ReturnType<typeof createWorld>>;
