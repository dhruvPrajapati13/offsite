import { expect, test } from "@playwright/test";

test("Offsite home stays in the current company and returns to the top on desktop and mobile", async ({ page }) => {
  await page.goto("/signup");
  await page.getByLabel("Company name").fill("Navigation QA");
  await page.getByLabel("Your name").fill("Navigation Owner");
  await page.getByLabel("Work email").fill(`navigation-${Date.now()}@example.test`);
  await page.getByLabel("Password").fill("Password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/projects");
  const base = page.url().replace(/\/projects$/, "");
  const home = page.getByRole("link", { name: "Offsite home" });
  await home.click();
  await expect(page).toHaveURL(base + "/dashboard");
  await page.setViewportSize({ width: 1280, height: 500 });
  await expect.poll(() => page.evaluate(() => document.body.scrollHeight)).toBeGreaterThan(500);
  await page.evaluate(() => window.scrollTo(0, 300));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await home.press("Enter");
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await page.getByRole("button", { name: "Hide sidebar" }).click();
  await expect(home).toHaveAttribute("href", new URL(base).pathname + "/dashboard");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base + "/finance/payment-requests");
  await home.click();
  await expect(page).toHaveURL(base + "/dashboard");
  await page.getByRole("navigation", { name: "Shortcuts" }).getByRole("button", { name: "More" }).click();
  await page.locator("#workspace-navigation").getByRole("link", { name: "Offsite home" }).click();
  await expect(page.getByRole("button", { name: "Open menu" })).toHaveAttribute("aria-expanded", "false");
});

test("Offsite home uses the first permitted module for a custom role", async ({ page }) => {
  const company = { id: "second", name: "Second company", role: { name: "Custom", isAdmin: false, permissions: { finance: ["create"] } } };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth/refresh") return route.fulfill({ json: { accessToken: "test-session" } });
    if (path === "/api/auth/me") return route.fulfill({ json: {
      user: { id: "owner", name: "Test User", email: "test@example.test" },
      companies: [{ ...company, id: "first" }, company],
    } });
    return route.fulfill({ status: 403, json: { message: "Unavailable in this navigation test" } });
  });
  await page.goto("/c/second/account");
  const home = page.getByRole("link", { name: "Offsite home" });
  await expect(home).toHaveAttribute("href", "/c/second/finance");
  await home.click();
  await expect(page).toHaveURL(/\/c\/second\/finance\/payment-requests$/);
  company.role.permissions.finance = [];
  await page.goto("/c/second/account");
  await expect(home).toHaveAttribute("href", "/c/second/approvals");
});
