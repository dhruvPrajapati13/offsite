/** Serves the API built by apps/web/e2e/build.mjs on port 4100 with an empty test database, for the browser tests. */
import 'dotenv/config';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { testDatabaseUrl } from '../test/db-url.js';
import setup from '../test/global-setup.js';

process.env.E2E_DB_SUFFIX = 'browser';
await setup();
const out = join(import.meta.dirname, '..', 'dist-e2e');
// A plain Node process, as in production: under tsx, CommonJS packages would load a second copy of Nest.
const api = spawn(process.execPath, [join(out, 'main.js')], {
  env: { ...process.env, NODE_OPTIONS: '', DATABASE_URL: testDatabaseUrl(), PORT: '4100', UPLOAD_DIR: join(out, 'uploads'), MAIL_TRANSPORT: 'off', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', OBSERVE_APP_KEY: '' },
  stdio: 'inherit',
});
api.on('exit', (code) => process.exit(code ?? 0));
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => api.kill());
