import { expect, test } from "@playwright/test";

const SHOTS = process.env.SCREENSHOT_DIR;
const shot = async (page: import("@playwright/test").Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false });
};

test("the API serves health checks with Helmet headers through the web proxy", async ({ request }) => {
  const response = await request.get("/api/health");
  expect(response.ok()).toBe(true);
  expect(await response.json()).toEqual({ status: "ok" });
  expect(response.headers()["x-content-type-options"]).toBe("nosniff");
  expect(response.headers()["x-frame-options"]).toBe("SAMEORIGIN");
  expect(response.headers()["x-powered-by"]).toBeUndefined();
});

test("sign up, create a project, upload a file, add a limited member who sees only that project", async ({ page, browser }) => {
  const stamp = Date.now();
  const ownerEmail = `owner.${stamp}@smoke.test`;
  const memberEmail = `engineer.${stamp}@smoke.test`;

  // Sign up a new company
  await page.goto("/signup");
  await shot(page, "01-signup");
  await page.getByLabel("Company name").fill(`Smoke Builders ${stamp}`);
  await page.getByLabel("Your name").fill("Smoke Owner");
  await page.getByLabel("Work email").fill(ownerEmail);
  await page.getByLabel("Password").fill("Password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible();
  await expect(page.getByText("No projects yet")).toBeVisible();

  // Create a project
  await page.getByRole("button", { name: "New project" }).first().click();
  await page.getByLabel("Project name").fill("Riverside Apartments");
  await page.getByLabel("Project code").fill("RA-01");
  await page.getByLabel("City").fill("Indore");
  await page.getByLabel("Estimated budget (₹)").fill("25000000");
  await shot(page, "02-new-project");
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("heading", { name: "Riverside Apartments", exact: true })).toBeVisible();
  await expect(page.getByText("₹2,50,00,000")).toBeVisible();
  await expect(page.getByRole("link", { name: "BOQ", exact: true })).toBeVisible();
  await shot(page, "03-project-overview");

  // A second project the member must not see
  await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Projects" }).click();
  await page.getByRole("button", { name: "New project" }).first().click();
  await page.getByLabel("Project name").fill("Hidden Warehouse");
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("heading", { name: "Hidden Warehouse", exact: true })).toBeVisible();
  await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Projects" }).click();
  await expect(page.getByRole("link", { name: "Riverside Apartments" })).toBeVisible();
  await shot(page, "04-projects-list");

  // Upload a file to Riverside
  await page.getByRole("link", { name: "Riverside Apartments" }).click();
  await page.getByRole("link", { name: "Files", exact: true }).click();
  await expect(page.getByRole("link", { name: "Files", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("link", { name: "Overview", exact: true })).not.toHaveAttribute("aria-current", "page");
  await page.locator('input[type="file"]').setInputFiles({ name: "site-plan.txt", mimeType: "text/plain", buffer: Buffer.from("plan") });
  await expect(page.getByRole("button", { name: "site-plan.txt" })).toBeVisible();
  await shot(page, "05-files");

  // Add a Supervisor with access to Riverside only
  await page.getByRole("link", { name: "Settings" }).first().click();
  await page.getByRole("link", { name: "Team & access" }).click();
  await page.getByRole("button", { name: "Add member" }).click();
  await page.getByLabel("Full name").fill("Smoke Engineer");
  await page.getByLabel("Email").fill(memberEmail);
  await page.getByLabel("Role").selectOption({ label: "Supervisor" });
  await page.getByLabel("Riverside Apartments").check();
  await shot(page, "06-add-member");
  await page.getByRole("button", { name: "Add member" }).last().click();
  const details = await page.locator("pre").innerText();
  const tempPassword = /Temporary password: (\S+)/.exec(details)?.[1];
  expect(tempPassword).toBeTruthy();
  await shot(page, "07-invited");
  await page.getByRole("button", { name: "Done" }).click();

  await page.getByRole("link", { name: "Roles & permissions" }).click();
  await expect(page.getByText("Admins always have full access")).toBeVisible();
  await page.getByRole("button", { name: /^Supervisor/ }).click();
  await expect(page.getByRole("checkbox", { name: "Project: View" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Settings: View" })).not.toBeChecked();
  await shot(page, "08-roles");

  // The member signs in (fresh browser context), must change password, then sees only Riverside
  const ctx = await browser.newContext();
  const m = await ctx.newPage();
  await m.goto("/login");
  await m.getByLabel("Email").fill(memberEmail);
  await m.getByLabel("Password").fill(tempPassword!);
  await m.getByRole("button", { name: "Sign in" }).click();
  await expect(m.getByRole("heading", { name: "Change password", exact: true })).toBeVisible();
  await m.getByLabel("Temporary password").fill(tempPassword!);
  await m.getByLabel("New password", { exact: true }).fill("MemberPass123");
  await m.getByLabel("Confirm new password").fill("MemberPass123");
  await m.getByRole("button", { name: "Update password" }).click();
  await expect(m.getByText("Password changed")).toBeVisible();

  await m.getByRole("link", { name: "Projects", exact: true }).click();
  await expect(m.getByRole("link", { name: "Riverside Apartments" })).toBeVisible();
  await expect(m.getByText("Hidden Warehouse")).toHaveCount(0);
  await expect(m.getByRole("button", { name: "New project" })).toHaveCount(0);
  await expect(m.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings" })).toHaveCount(0);
  await shot(m, "09-member-projects");

  const url = new URL(m.url());
  const restricted = /^(Dashboard|Approvals|Finance)$/;
  await expect(m.getByRole("link", { name: restricted })).toHaveCount(0);
  await m.getByRole("button", { name: "Jump to a page or project" }).click();
  await expect(m.getByRole("dialog").getByText(restricted)).toHaveCount(0);
  await m.keyboard.press("Escape");

  await m.getByRole("link", { name: "Riverside Apartments" }).click();
  await expect(m.getByRole("link", { name: "Design", exact: true })).toBeVisible();
  await expect(m.getByRole("link", { name: "BOQ" })).toHaveCount(0);
  await m.setViewportSize({ width: 390, height: 844 });
  await m.getByRole("button", { name: /^Project section/ }).click();
  const sections = m.getByRole("navigation", { name: "Project sections" });
  await expect(sections.getByRole("link", { name: "Design", exact: true })).toBeVisible();
  await expect(sections.getByRole("link", { name: "BOQ" })).toHaveCount(0);
  await m.keyboard.press("Escape");
  await expect(sections).toBeHidden();
  await expect(m.getByRole("navigation", { name: "Shortcuts" }).getByRole("link", { name: restricted })).toHaveCount(0);
  await m.goto(m.url().replace(/\/dashboard$/, "/boq"));
await expect(m.getByText("You don't have access to this")).toBeVisible();
  for (const path of ["settings/team", "dashboard", "approvals", "finance", "finance/my-petty-cash", "finance/accounts"]) {
    await m.goto(url.pathname.replace("/projects", `/${path}`));
    await expect(m.getByText("You don't have access to this")).toBeVisible();
  }
  await ctx.close();
});
