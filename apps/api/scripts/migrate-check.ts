/**
 * Rehearses pending migrations on a copy of the database: pnpm db:migrate-check
 * Restores the newest backup to a temporary database, migrates it, checks it has everything schema.prisma needs and that no
 * table lost rows, then drops it. Run it, after pnpm db:backup, before pnpm db:deploy.
 */
import 'dotenv/config';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import pg from 'pg';
import { runPg, withDatabase } from './pg-tools.js';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('Set DATABASE_URL');
const dir = resolve(process.env.BACKUP_DIR ?? './backups');
const db = new URL(url).pathname.slice(1);
const newest = readdirSync(dir).filter((x) => x.startsWith(`${db}-`) && x.endsWith('.dump')).sort().at(-1);
if (!newest) throw new Error(`No backup of ${db} in ${dir}. Run pnpm db:backup first.`);

const temp = `migrate_check_${Date.now()}`;
const copy = withDatabase(url, temp);
const prisma = (args: string[], allowed = [0]) => {
  const r = spawnSync(process.execPath, [join('node_modules', 'prisma', 'build', 'index.js'), ...args], { env: { ...process.env, DATABASE_URL: copy }, encoding: 'utf8' });
  if (!allowed.includes(r.status ?? -1)) throw new Error(`prisma ${args.join(' ')} failed:\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
};
async function counts() {
  const c = new pg.Client({ connectionString: copy });
  await c.connect();
  const { rows } = await c.query<{ t: string }>(`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`);
  const out = new Map<string, number>();
  for (const { t } of rows) out.set(t, Number((await c.query(`SELECT COUNT(*) AS n FROM "${t}"`)).rows[0].n));
  await c.end();
  return out;
}

const admin = new pg.Client({ connectionString: withDatabase(url, 'postgres') });
await admin.connect();
await admin.query(`CREATE DATABASE "${temp}"`);
try {
  runPg('pg_restore', copy, ['--no-owner', '--no-privileges', '--exit-on-error', join(dir, newest)]);
  const before = await counts();
  console.log(prisma(['migrate', 'deploy']).trim().split('\n').slice(-6).join('\n'));
  // Things only in the database (left by columns since removed from the schema) are harmless; things missing from it are not.
  const diff = prisma(['migrate', 'diff', '--from-config-datasource', '--to-schema', 'prisma/schema.prisma', '--exit-code'], [0, 2]);
  const missing = diff.split('\n').filter((l) => /^\s*\[\+\] Added (tables|column|enum)|^\s*\[\*\] (Altered column|Changed the .* enum)/.test(l));
  if (missing.length) throw new Error(`The migrated database lacks what schema.prisma needs:\n${diff}`);
  const after = await counts();
  const lost = [...before].filter(([t, n]) => (after.get(t) ?? 0) < n);
  if (lost.length) throw new Error(`Rows were lost in: ${lost.map(([t]) => t).join(', ')}`);
  const added = [...after].filter(([t, n]) => n > (before.get(t) ?? 0)).map(([t, n]) => `${t} +${n - (before.get(t) ?? 0)}`);
  console.log(`✓ Migrations apply to ${newest}, give the schema everything it needs and lose no rows${added.length ? `. Rows added: ${added.join(', ')}` : ''}`);
} finally {
  await admin.query(`DROP DATABASE "${temp}" WITH (FORCE)`);
  await admin.end();
}
