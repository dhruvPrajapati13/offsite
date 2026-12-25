/**
 * Proves a backup can be restored: pnpm db:restore-check [file]   (default: the newest in BACKUP_DIR)
 * Restores it to a temporary database, compares the rows in every table with the live one, then drops the temporary
 * database. The live database is only read. Rows added since the backup are reported, not treated as a failure.
 */
import 'dotenv/config';
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import pg from 'pg';
import { runPg, withDatabase } from './pg-tools.js';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('Set DATABASE_URL');
const dir = resolve(process.env.BACKUP_DIR ?? './backups');
const db = new URL(url).pathname.slice(1);
const newest = () => {
  const f = existsSync(dir) ? readdirSync(dir).filter((x) => x.startsWith(`${db}-`) && x.endsWith('.dump')).sort().at(-1) : undefined;
  if (!f) throw new Error(`No backup of ${db} in ${dir}. Run pnpm db:backup first.`);
  return join(dir, f);
};
const file = process.argv[2] ? resolve(process.argv[2]) : newest();

async function counts(target: string) {
  const c = new pg.Client({ connectionString: target });
  await c.connect();
  try {
    const { rows } = await c.query<{ t: string }>(`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`);
    const out = new Map<string, number>();
    for (const { t } of rows) out.set(t, Number((await c.query(`SELECT COUNT(*) AS n FROM "${t}"`)).rows[0].n));
    return out;
  } finally {
    await c.end();
  }
}

const temp = `restore_check_${Date.now()}`;
const admin = new pg.Client({ connectionString: withDatabase(url, 'postgres') });
await admin.connect();
await admin.query(`CREATE DATABASE "${temp}"`);
try {
  runPg('pg_restore', withDatabase(url, temp), ['--no-owner', '--no-privileges', '--exit-on-error', file]);
  const [live, restored] = await Promise.all([counts(url), counts(withDatabase(url, temp))]);
  const differ = [...new Set([...live.keys(), ...restored.keys()])]
    .filter((t) => live.get(t) !== restored.get(t))
    .map((t) => ({ table: t, backup: restored.get(t) ?? 'missing', live: live.get(t) ?? 'missing' }));
  const rows = [...restored.values()].reduce((s, n) => s + n, 0);
  if (!restored.size || !rows) throw new Error('The restored database is empty');
  console.log(`✓ ${file}\n  restored ${restored.size} tables, ${rows} rows`);
  if (differ.length) {
    console.log('  Differs from the live database (changed since the backup, or tables were added):');
    console.table(differ);
  } else console.log('  Every table has the same number of rows as the live database.');
} finally {
  await admin.query(`DROP DATABASE "${temp}" WITH (FORCE)`);
  await admin.end();
}
