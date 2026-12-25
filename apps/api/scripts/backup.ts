/**
 * Backs up the database in DATABASE_URL to BACKUP_DIR (default ./backups): pnpm db:backup
 * Files older than BACKUP_KEEP_DAYS (default 30) are deleted, always keeping the newest 5. Uploaded files are not in it:
 * back up UPLOAD_DIR, or turn on versioning in the S3 bucket.
 */
import 'dotenv/config';
import { mkdirSync, readdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runPg } from './pg-tools.js';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('Set DATABASE_URL');
const dir = resolve(process.env.BACKUP_DIR ?? './backups');
const keepDays = Number(process.env.BACKUP_KEEP_DAYS ?? 30);
mkdirSync(dir, { recursive: true });

const db = new URL(url).pathname.slice(1);
const file = join(dir, `${db}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.dump`);
// Written under another name first, so a half-finished file is never taken for a backup.
runPg('pg_dump', url, ['--format=custom', '--no-owner', '--no-privileges', '--file', `${file}.part`]);
renameSync(`${file}.part`, file);
console.log(`Backed up ${db} to ${file} (${(statSync(file).size / 1024).toFixed(0)} KB)`);

const old = readdirSync(dir)
  .filter((f) => f.startsWith(`${db}-`) && f.endsWith('.dump'))
  .sort()
  .reverse()
  .slice(5)
  .filter((f) => statSync(join(dir, f)).mtimeMs < Date.now() - keepDays * 86_400_000);
for (const f of old) {
  unlinkSync(join(dir, f));
  console.log(`Deleted old backup ${f}`);
}
