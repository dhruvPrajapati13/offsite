import { expect, test, type Page } from "@playwright/test";

/** Lost connections, two people on one record, and the activity log. */
const SHOTS = process.env.SCREENSHOT_DIR;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
};

test("a dropped connection saves once, a stale edit is refused, and both show in the activity log", async ({ page, context }) => {
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("Asha Verma");
  await page.getByLabel("Company name").fill("Safety Walkthrough");
  await page.getByLabel("Work email").fill(`safety-${Date.now()}@offsite.test`);
  await page.getByLabel("Password").fill("Password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("button", { name: "New project" }).first().click();
  await page.getByLabel("Project name").fill("Once Only Tower");

  // The project is saved, but the answer never arrives; the app asks again.
  let lost = 0;
  await page.route("**/api/companies/*/projects", async (route) => {
    if (route.request().method() !== "POST" || lost) return route.fallback();
    lost++;
    await route.fetch();
    await route.abort("connectionreset");
  });
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("heading", { name: "Once Only Tower", exact: true })).toBeVisible();
  expect(lost).toBe(1);
  const company = /\/c\/([^/]+)/.exec(page.url())![1];
  await page.goto(`/c/${company}/projects`);
  await expect(page.getByText("Once Only Tower")).toHaveCount(1);

  // Two tabs on the same record.
  await page.goto(`/c/${company}/settings/company`);
  const other = await context.newPage();
  await other.goto(`/c/${company}/settings/company`);
  await other.getByLabel("Phone").fill("9000000001");
  await other.getByRole("button", { name: /Save/ }).click();
  await expect(other.getByText("Company details saved")).toBeVisible();
  await other.close();
  await page.getByLabel("Phone").fill("9000000002");
  await page.getByRole("button", { name: /Save/ }).click();
  await expect(page.getByText(/Someone else changed this/)).toBeVisible();
  await shot(page, "safety-1-stale");
  await page.getByRole("button", { name: "Reload" }).click();
  await expect(page.getByLabel("Phone")).toHaveValue("9000000001");

  await page.goto(`/c/${company}/settings/activity`);
  await expect(page.getByText("Changed company")).toHaveCount(1);
  await expect(page.getByText("9000000001")).toBeVisible();
  await expect(page.getByText("Added project")).toHaveCount(1);
  await shot(page, "safety-2-activity");
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await page.getByLabel("Kind of record").selectOption("project");
  await expect(page.getByText("Changed company")).toHaveCount(0);

  await page.goto("/reset-password");
  await expect(page.getByText("This link is incomplete")).toBeVisible();
  await page.goto("/reset-password#not-a-real-token-at-all");
  await page.reload();
  await page.getByLabel("New password", { exact: true }).fill("Password456");
  await page.getByLabel("New password again").fill("Password456");
  await page.getByRole("button", { name: "Save and sign in" }).click();
  await expect(page.getByText(/expired or was already used/)).toBeVisible();
  await shot(page, "safety-3-reset");
});
