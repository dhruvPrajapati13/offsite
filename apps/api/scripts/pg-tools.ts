import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const WIN = 'C:/Program Files/PostgreSQL';

/** pg_dump / pg_restore: from PG_BIN, else the newest PostgreSQL installed on Windows, else the PATH. */
function tool(name: string) {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  if (process.env.PG_BIN) return join(process.env.PG_BIN, exe);
  if (process.platform === 'win32' && existsSync(WIN)) {
    const found = readdirSync(WIN).sort((a, b) => Number(b) - Number(a)).map((v) => join(WIN, v, 'bin', exe)).find((p) => existsSync(p));
    if (found) return found;
  }
  return exe;
}

/** Runs a PostgreSQL tool on the database in `url`. The password goes through the environment, never the command line. */
export function runPg(name: 'pg_dump' | 'pg_restore', url: string, args: string[]) {
  const u = new URL(url);
  const ssl = u.searchParams.get('sslmode');
  const r = spawnSync(
    tool(name),
    ['-h', u.hostname, '-p', u.port || '5432', '-U', decodeURIComponent(u.username), '-d', decodeURIComponent(u.pathname.slice(1)), '--no-password', ...args],
    { env: { ...process.env, PGPASSWORD: decodeURIComponent(u.password), ...(ssl ? { PGSSLMODE: ssl } : {}) }, encoding: 'utf8' },
  );
  if (r.error) throw new Error(`${name} could not be started (${r.error.message}). Install the PostgreSQL client tools, or set PG_BIN to their folder.`);
  if (r.status !== 0) throw new Error(`${name} failed: ${r.stderr.trim()}`);
}

export const withDatabase = (url: string, name: string) => {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
};
