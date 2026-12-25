import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests (`pnpm test:e2e` builds first). They run on their own ports and an empty test database, so a dev server
 * on 3000/4000 and its data are left alone. Each file signs up its own company, so files run side by side.
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 3,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:3100",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
  webServer: [
    {
      command: "node node_modules/tsx/dist/cli.mjs scripts/serve-test.ts",
      cwd: "../api",
      url: "http://localhost:4100/health",
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: "node node_modules/next/dist/bin/next start -p 3100",
      url: "http://localhost:3100/login",
      env: { NEXT_DIST_DIR: ".next-e2e", API_URL: "http://localhost:4100" },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
