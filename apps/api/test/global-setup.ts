import 'dotenv/config';
import { execSync } from 'node:child_process';
import pg from 'pg';
import { testDatabaseUrl } from './db-url.js';

/** Creates/migrates the test database and empties it before the e2e run. */
export default async function setup() {
  const url = testDatabaseUrl();
  // Create the database if it doesn't exist yet (separate databases per E2E_DB_SUFFIX).
  const admin = new URL(url);
  const dbName = admin.pathname.slice(1);
  admin.pathname = '/postgres';
  const adminClient = new pg.Client({ connectionString: admin.toString() });
  await adminClient.connect();
  const exists = await adminClient.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (!exists.rowCount) await adminClient.query(`CREATE DATABASE "${dbName.replace(/"/g, '')}"`);
  await adminClient.end();
  execSync('pnpm exec prisma migrate deploy', {
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'pipe',
  });
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const { rows } = await client.query<{ tablename: string }>(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'",
  );
  if (rows.length) {
    await client.query(`TRUNCATE ${rows.map((r) => `"${r.tablename}"`).join(', ')} CASCADE`);
  }
  await client.end();
}
