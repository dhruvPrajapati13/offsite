import 'dotenv/config';

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required environment variable ${name}`);
  return v;
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: required('DATABASE_URL'),
  jwtAccessSecret: required('JWT_ACCESS_SECRET'),
  jwtRefreshSecret: required('JWT_REFRESH_SECRET'),
  jwtAccessTtl: process.env.JWT_ACCESS_TTL ?? '15m',
  refreshTtlDays: Number(process.env.REFRESH_TTL_DAYS ?? 30),
  /** Proxies in front of the API whose X-Forwarded-For can be believed (the web app's /api proxy is one). */
  trustProxy: Number(process.env.TRUST_PROXY ?? 1),
  webOrigin: process.env.WEB_ORIGIN ?? 'http://localhost:3000',
  uploadDir: process.env.UPLOAD_DIR ?? './uploads',
  maxUploadBytes: 25 * 1024 * 1024,
  isProd: process.env.NODE_ENV === 'production',
};
