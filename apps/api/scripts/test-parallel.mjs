/**
 * Runs the API end-to-end suites side by side, each against its own database (offsite_test_<suite>).
 * Usage: node scripts/test-parallel.mjs [suite ...]   E2E_JOBS sets how many run at once (default 7).
 */
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const wanted = process.argv.slice(2);
const suites = readdirSync(join(root, 'test'))
  .filter((f) => f.endsWith('.e2e-spec.ts'))
  .map((f) => f.replace('.e2e-spec.ts', ''))
  .filter((s) => !wanted.length || wanted.includes(s));
const missing = wanted.filter((w) => !suites.includes(w));
if (missing.length) {
  console.error(`No such suite: ${missing.join(', ')}`);
  process.exit(2);
}

const run = (suite) =>
  new Promise((done) => {
    const started = Date.now();
    const vitest = join(root, 'node_modules', 'vitest', 'vitest.mjs');
    const child = spawn(process.execPath, [vitest, 'run', '--config', './vitest.config.e2e.ts', `test/${suite}.e2e-spec.ts`], {
      cwd: root,
      env: { ...process.env, E2E_DB_SUFFIX: suite.replace(/\W/g, '_'), NO_COLOR: '1' },
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => done({ suite, code, out, seconds: Math.round((Date.now() - started) / 1000) }));
  });

const queue = [...suites];
const results = [];
await Promise.all(
  Array.from({ length: Math.min(Number(process.env.E2E_JOBS ?? 7), queue.length) }, async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      const r = await run(s);
      results.push(r);
      const line = r.out.split('\n').find((l) => /^\s*Tests\s/.test(l))?.trim() ?? 'did not run';
      console.log(`${r.code === 0 ? 'PASS' : 'FAIL'}  ${r.suite}  ${line}  (${r.seconds}s)`);
    }
  }),
);
for (const r of results.filter((x) => x.code !== 0)) console.log(`\n===== ${r.suite} =====\n${r.out.slice(-6000)}`);
process.exit(results.some((r) => r.code !== 0) ? 1 : 0);
