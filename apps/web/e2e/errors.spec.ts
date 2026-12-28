import { expect, test } from "@playwright/test";

test("an unknown address says so and leads home", async ({ page }) => {
  const res = await page.goto("/no-such-page");
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await page.getByRole("link", { name: "Go to home" }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test("a page that crashes keeps the menu and recovers with Try again", async ({ page }) => {
  const stamp = Date.now();
  await page.goto("/signup");
  await page.getByLabel("Company name").fill(`Crash Builders ${stamp}`);
  await page.getByLabel("Your name").fill("Crash Owner");
  await page.getByLabel("Work email").fill(`crash.${stamp}@smoke.test`);
  await page.getByLabel("Password").fill("Password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("No projects yet")).toBeVisible();

  // An answer the page can't draw.
  const list = /\/api\/companies\/[^/]+\/projects\?/;
  await page.route(list, (route) => route.fulfill({ json: { total: 1 } }));
  await page.reload();
  await expect(page.getByText("Something went wrong")).toBeVisible();
  await expect(page.getByText(/undefined|TypeError/)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Settings" }).first()).toBeVisible();

  await page.unroute(list);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("No projects yet")).toBeVisible();
});
