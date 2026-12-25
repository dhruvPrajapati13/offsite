import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';

export async function createTestApp(adjust: (m: TestingModuleBuilder) => TestingModuleBuilder = (m) => m): Promise<INestApplication> {
  const moduleRef = await adjust(Test.createTestingModule({ imports: [AppModule] })).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  app.use(cookieParser());
  await app.init();
  return app;
}

let counter = 0;
export function uniqueEmail(prefix = 'user') {
  counter += 1;
  return `${prefix}.${Date.now()}.${counter}@e2e.test`;
}

export interface Session {
  token: string;
  companyId: string;
  memberId: string;
  cookie: string;
  email: string;
}

export async function registerCompany(app: INestApplication, companyName = 'E2E Builders'): Promise<Session> {
  const email = uniqueEmail('owner');
  const res = await request(app.getHttpServer())
    .post('/auth/register')
    .send({ name: 'Owner Person', email, password: 'Password123', companyName })
    .expect(201);
  return {
    token: res.body.accessToken,
    companyId: res.body.companies[0].id,
    memberId: res.body.companies[0].memberId,
    cookie: String(res.headers['set-cookie']?.[0] ?? '').split(';')[0],
    email,
  };
}

interface LoginBody {
  accessToken: string;
  mustChangePassword: boolean;
  companies: { id: string; memberId: string }[];
}
export const NEW_PASSWORD = 'Changed-Pass-123';

/** Signs in. A temporary password is changed first, as the app makes people do. */
export async function login(app: INestApplication, email: string, password: string): Promise<LoginBody & { password: string }> {
  const res = await request(app.getHttpServer()).post('/auth/login').send({ email, password }).expect(200);
  const body = res.body as LoginBody;
  if (!body.mustChangePassword) return { ...body, password };
  const changed = await request(app.getHttpServer())
    .post('/auth/change-password')
    .set(auth(body.accessToken))
    .send({ currentPassword: password, newPassword: NEW_PASSWORD })
    .expect(200);
  return { ...(changed.body as LoginBody), password: NEW_PASSWORD };
}

export const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
