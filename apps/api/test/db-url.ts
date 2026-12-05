/**
 * The e2e database URL. Set E2E_DB_SUFFIX (e.g. "finance") to use a separate database such as
 * offsite_test_finance, so several suites can run at the same time without emptying each other's data.
 */
export function testDatabaseUrl() {
  const base = process.env.DATABASE_URL_TEST;
  if (!base) throw new Error('Set DATABASE_URL_TEST in apps/api/.env to run e2e tests');
  const suffix = process.env.E2E_DB_SUFFIX?.replace(/\W/g, '');
  if (!suffix) return base;
  const url = new URL(base);
  url.pathname = `${url.pathname}_${suffix}`;
  return url.toString();
}
