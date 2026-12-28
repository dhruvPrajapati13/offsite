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
  /** The list of endpoints at /docs. Off unless asked for, so a live site doesn't show it by accident. */
  apiDocs: process.env.API_DOCS === 'true',
  webOrigin: process.env.WEB_ORIGIN ?? 'http://localhost:3000',
  /** "Today" is worked out here, wherever the server runs. */
  timeZone: process.env.TIME_ZONE ?? 'Asia/Kolkata',
  storage: {
    /** local: UPLOAD_DIR on this server · s3: an S3-compatible bucket. */
    driver: process.env.STORAGE_DRIVER ?? 'local',
    s3: {
      bucket: process.env.S3_BUCKET,
      region: process.env.S3_REGION ?? 'auto',
      endpoint: process.env.S3_ENDPOINT,
      forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
    },
  },
  mail: {
    /** off: no mail, no code at sign-up, new members get a temporary password · file: written to MAIL_DIRECTORY · smtp: sent through SMTP_URL. */
    transport: process.env.MAIL_TRANSPORT ?? 'off',
    directory: process.env.MAIL_DIRECTORY ?? './var/mail',
    smtpUrl: process.env.SMTP_URL,
    from: process.env.MAIL_FROM ?? 'Offsite <no-reply@offsite.local>',
  },
  /** Sign in with Google. Off until both are set. */
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID ?? '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '',
    /** Only changed by tests, which stand in for Google. */
    authUrl: process.env.GOOGLE_AUTH_URL ?? 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: process.env.GOOGLE_TOKEN_URL ?? 'https://oauth2.googleapis.com/token',
  },
  uploadDir: process.env.UPLOAD_DIR ?? './uploads',
  maxUploadBytes: 25 * 1024 * 1024,
  isProd: process.env.NODE_ENV === 'production',
};
