/**
 * Runs next to `next dev`, which builds a page the first time it is opened (2 to 3 seconds). This opens the main pages
 * once in the background, so they are ready before anyone clicks. It signs nobody in and changes no data: the ids are
 * made up, because the page is built whatever they are.
 */
const site = "http://localhost:3000";
const company = "/c/00000000-0000-0000-0000-000000000000";
const project = `${company}/p/00000000-0000-0000-0000-000000000000`;
const pages = [
  "/login",
  `${company}/dashboard`,
  `${company}/projects`,
  ...["dashboard", "transaction", "task", "material", "party", "attendance", "todo", "boq", "design", "files"].map((s) => `${project}/${s}`),
  ...["finance/transactions", "finance/parties", "finance/overview", "finance/accounts", "team-schedule", "payroll", "approvals", "reports", "settings/team"].map((s) => `${company}/${s}`),
];

const open = (path) => fetch(site + path, { signal: AbortSignal.timeout(60_000) }).then((r) => r.text());
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  for (let tries = 0; ; tries++) {
    try {
      await open("/login");
      break;
    } catch (err) {
      if (tries === 60) throw err;
      await wait(2000);
    }
  }
  const start = Date.now();
  // One at a time, so a page you open yourself is never far back in the queue.
  for (const path of pages) await open(path);
  console.log(`${pages.length} main pages are ready to open (${Math.round((Date.now() - start) / 1000)} s)`);
} catch (err) {
  // Only a head start: without it pages are built when opened, as usual. Failing here would stop `pnpm dev`.
  console.log(`Main pages were not prepared: ${err.message}`);
}
