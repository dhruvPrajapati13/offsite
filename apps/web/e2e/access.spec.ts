import { expect, test, type Page } from "@playwright/test";

const SHOTS = process.env.SCREENSHOT_DIR;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
};

/** An Admin ticks sections for Supervisors in Settings; the Supervisor then sees and opens them. */
test("sections ticked for a role show up for the people in it", async ({ page, browser }) => {
  test.setTimeout(180_000);
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("Asha Verma");
  await page.getByLabel("Company name").fill("Access Works");
  await page.getByLabel("Work email").fill(`access-${Date.now()}@offsite.test`);
  await page.getByLabel("Password").fill("Password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("button", { name: "New project" }).first().click();
  await page.getByLabel("Project name").fill("Lake View");
  await page.getByRole("button", { name: "Create project" }).click();
  await page.waitForURL(/\/p\//);
  const overview = page.url();
  const home = page.url().replace(/\/p\/.*$/, "");

  await page.goto(`${home}/settings/team`);
  await page.getByRole("button", { name: "Add member" }).first().click();
  const invite = page.getByRole("dialog");
  const email = `sup-${Date.now()}@offsite.test`;
  await invite.getByLabel("Full name").fill("Dhruv");
  await invite.getByLabel("Email").fill(email);
  await invite.getByLabel("Role").selectOption({ label: "Supervisor" });
  await invite.getByLabel("Lake View").check();
  await invite.getByRole("button", { name: "Add member" }).click();
  const password = /Temporary password: (\S+)/.exec(await page.getByRole("dialog").locator("pre").innerText())![1];

  const context = await browser.newContext();
  const theirs = await context.newPage();
  await theirs.goto("/login");
  await theirs.getByLabel("Email").fill(email);
  await theirs.getByLabel("Password").fill(password);
  await theirs.getByRole("button", { name: "Sign in" }).click();
  await theirs.getByLabel("Temporary password").fill(password);
  await theirs.getByLabel("New password", { exact: true }).fill("MemberPass123");
  await theirs.getByLabel("Confirm new password").fill("MemberPass123");
  await theirs.getByRole("button", { name: "Update password" }).click();
  await expect(theirs.getByText("Password changed")).toBeVisible();
  await theirs.goto(`${home}/projects`);
  const menu = theirs.getByRole("navigation", { name: "Main" });
  await expect(menu.getByRole("link", { name: "Projects" })).toBeVisible();
  for (const name of ["Dashboard", "Approvals", "Finance", "Payroll", "Reports", "Settings"]) await expect(menu.getByRole("link", { name })).toHaveCount(0);
  await theirs.goto(`${home}/finance/accounts`);
  await expect(theirs.getByText("You don't have access to this")).toBeVisible();

  // Settings › Roles & permissions: ticking an action of company Finance ticks what it needs.
  await page.goto(`${home}/settings/roles`);
  await page.getByRole("button", { name: /^Supervisor/ }).click();
  const box = (section: string, action: string) => page.getByRole("checkbox", { name: `${section}: ${action}`, exact: true });
  await box("Finance (whole company)", "Create").check();
  for (const section of ["Finance (whole company)", "Project finance"]) for (const action of ["View", "Create"]) await expect(box(section, action)).toBeChecked();
  await box("Project finance", "View").uncheck();
  await expect(box("Finance (whole company)", "Create")).not.toBeChecked();
  await box("Finance (whole company)", "Create").check();
  await expect(box("Dashboard", "Create")).toHaveCount(0);
  for (const section of ["Dashboard", "Approvals", "Payroll", "Reports", "Settings", "BOQ & client billing"]) await box(section, "View").check();
  await shot(page, "access-1-roles");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Supervisor permissions saved")).toBeVisible();

  // Every section is now in their menu, and opens.
  await theirs.goto(`${home}/projects`);
  for (const name of ["Dashboard", "Approvals", "Reports", "Projects", "Team Schedule", "Equipment", "Finance", "Payroll", "Settings"]) {
    await menu.getByRole("link", { name: new RegExp(`^${name}`) }).click();
    await expect(theirs.getByRole("heading", { level: 1, name: new RegExp(name, "i") })).toBeVisible();
    await expect(theirs.getByText(/^Loading/)).toHaveCount(0);
    if (name === "Dashboard") await expect(theirs.getByText("Net cash position")).toBeVisible();
    await expect(theirs.getByText("You don't have access to this")).toHaveCount(0);
    await expect(theirs.getByText(/doesn't allow/)).toHaveCount(0);
    await shot(theirs, `access-2-${name.toLowerCase().replace(" ", "-")}`);
  }
  await menu.getByRole("link", { name: "Finance" }).click();
  for (const tab of ["Transaction", "Payment requests", "Accounts", "Overview", "Party"]) {
    await theirs.getByRole("link", { name: tab, exact: true }).click();
    await expect(theirs.getByRole("link", { name: tab, exact: true })).toHaveAttribute("aria-current", "page");
    await expect(theirs.getByText(/^Loading/)).toHaveCount(0);
    await expect(theirs.getByText(/doesn't allow|don't have access/)).toHaveCount(0);
  }
  await theirs.getByRole("link", { name: "Accounts", exact: true }).click();
  await expect(theirs.getByRole("button", { name: "Add account" }).first()).toBeVisible();
  await shot(theirs, "access-3-accounts");
  await page.getByRole("button", { name: /Project access/ }).click();
  await page.getByLabel("Team member").click();
  await page.getByRole("option", { name: /Dhruv/ }).click();
  await page.getByLabel("Project", { exact: true }).click();
  await page.getByRole("option", { name: /Lake View/ }).click();
  await page.getByRole("button", { name: "Clear all" }).click();
  await page.getByLabel("Design", { exact: true }).check();
  await page.getByLabel("Attendance", { exact: true }).check();
  await page.getByRole("button", { name: "Save project access" }).click();
  await expect(page.getByText("Project access saved")).toBeVisible();
  await shot(page, "access-4-sections");
  await theirs.goto(overview);
  await expect(theirs).toHaveURL(/\/design$/);
  const tabs = theirs.getByRole("navigation", { name: "Project sections" });
  await expect(tabs.getByRole("link")).toHaveText(["Design", "Attendance"]);
  await context.close();
});
