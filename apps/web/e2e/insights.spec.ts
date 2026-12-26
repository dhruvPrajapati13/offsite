import { expect, test } from "@playwright/test";

/** Milestone 4: dashboards and reports, from a fresh company with one expense. */
test("dashboard, project overview tabs, and a report with Excel download", async ({ page }) => {
  test.setTimeout(120_000);
  const stamp = Date.now();
  await page.goto("/signup");
  await page.getByLabel("Company name").fill(`Insight Builders ${stamp}`);
  await page.getByLabel("Your name").fill("Insight Owner");
  await page.getByLabel("Work email").fill(`owner.${stamp}@insight.test`);
  await page.getByLabel("Password").fill("Password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("button", { name: "New project" }).first().click();
  await page.getByLabel("Project name").fill("Riverfront Plaza");
  await page.getByLabel("Estimated budget (₹)").fill("1000000");
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("heading", { name: "Riverfront Plaza", exact: true })).toBeVisible();

  // One site expense of ₹25,000 on cost code CC-07.
  await page.getByRole("link", { name: "Transactions", exact: true }).click();
  await expect(async () => {
    await page.getByRole("button", { name: "Transaction", exact: true }).click();
    await expect(page.getByRole("menuitem", { name: /I paid/ })).toBeVisible({ timeout: 2000 });
  }).toPass();
  await page.getByRole("menuitem", { name: /I paid/ }).click();
  await page.getByLabel(/^Amount before GST/).fill("25000");
  await page.getByLabel("Cost code").selectOption({ label: "CC-07 · Site overheads" });
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("₹25,000.00").first()).toBeVisible();

  // Project overview: financial and operational views.
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await expect(page.getByText("2.5% of the estimated budget")).toBeVisible();
  await page.getByRole("tab", { name: "Operational" }).click();
  await expect(page.getByText("Progress over time")).toBeVisible();

  // Company dashboard.
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^Dashboard/ }).click();
  await expect(page.getByText("Active projects").first()).toBeVisible();
  await expect(page.getByRole("link", { name: /Riverfront Plaza/ }).first()).toBeVisible();
  await page.getByRole("tab", { name: "Table" }).first().click();
  await expect(page.getByRole("table").first()).toBeVisible();

  // Reports: expense by cost code, on screen and as Excel.
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^Reports/ }).click();
  await page.getByRole("link", { name: /Expense by cost code/ }).first().click();
  await expect(page.getByRole("cell", { name: /Site overheads/ })).toBeVisible();
  await expect(page.getByRole("cell", { name: "₹25,000.00" }).first()).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download Excel" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.xlsx$/);
  await expect(page.getByRole("button", { name: /Print/ })).toBeVisible();
});
