import 'dotenv/config';
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { testDatabaseUrl } from './db-url.js';

const MIGRATIONS = join(import.meta.dirname, '..', 'prisma', 'migrations');

// The reset truncates every public table. Different users or schema parameters don't isolate databases.
const host = (name: string) => ['127.0.0.1', '::1', 'localhost'].includes(name) ? 'localhost' : name;

export function assertSeparateDatabase(testUrl: string, appUrl: string | undefined) {
  if (!appUrl) return;
  const test = new pg.Client({ connectionString: testUrl });
  const app = new pg.Client({ connectionString: appUrl });
  if (host(test.host) === host(app.host) && test.port === app.port && test.database === app.database) {
    throw new Error('Refusing to reset DATABASE_URL. Set DATABASE_URL_TEST to a separate disposable database.');
  }
}

/** True when the database has exactly the migrations in the folder, unchanged: Prisma's CLI (slow to start) can be skipped. */
async function upToDate(client: pg.Client) {
  const table = await client.query(`SELECT to_regclass('public._prisma_migrations') AS t`);
  if (!table.rows[0].t) return false;
  const { rows } = await client.query<{ migration_name: string; checksum: string }>(
    'SELECT migration_name, checksum FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL',
  );
  const applied = new Map(rows.map((r) => [r.migration_name, r.checksum]));
  const wanted = readdirSync(MIGRATIONS, { withFileTypes: true }).filter((d) => d.isDirectory());
  return (
    applied.size === wanted.length &&
    wanted.every((d) => applied.get(d.name) === createHash('sha256').update(readFileSync(join(MIGRATIONS, d.name, 'migration.sql'))).digest('hex'))
  );
}

/** Creates/migrates the test database and empties it before the e2e run. */
export default async function setup() {
  const url = testDatabaseUrl();
  assertSeparateDatabase(url, process.env.DATABASE_URL);
  // Create the database if it doesn't exist yet (separate databases per E2E_DB_SUFFIX).
  const admin = new URL(url);
  const dbName = admin.pathname.slice(1);
  admin.pathname = '/postgres';
  const adminClient = new pg.Client({ connectionString: admin.toString() });
  await adminClient.connect();
  const exists = await adminClient.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (!exists.rowCount) await adminClient.query(`CREATE DATABASE "${dbName.replace(/"/g, '')}"`);
  await adminClient.end();
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  if (!(await upToDate(client))) {
    execSync('pnpm exec prisma migrate deploy', {
      env: { ...process.env, DATABASE_URL: url },
      stdio: 'pipe',
    });
  }
  const { rows } = await client.query<{ tablename: string }>(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'",
  );
  if (rows.length) {
    await client.query(`TRUNCATE ${rows.map((r) => `"${r.tablename}"`).join(', ')} CASCADE`);
  }
  await client.end();
}
