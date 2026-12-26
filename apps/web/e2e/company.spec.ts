import { expect, test, type Page } from "@playwright/test";

const SHOTS = process.env.SCREENSHOT_DIR;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

/** Milestone 3: approvals, Finance, Team Schedule and Payroll, from a fresh company, as its admin. */
test("approval rule, payment request paid from an account, no self-service leave, and a paid payroll run", async ({ page }) => {
  test.setTimeout(180_000);
  const stamp = Date.now();
  await page.goto("/signup");
  await page.getByLabel("Company name").fill(`Money Works ${stamp}`);
  await page.getByLabel("Your name").fill("Money Owner");
  await page.getByLabel("Work email").fill(`owner.${stamp}@money.test`);
  await page.getByLabel("Password").fill("Password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("button", { name: "New project" }).first().click();
  await page.getByLabel("Project name").fill("Hilltop Villas");
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("heading", { name: "Hilltop Villas", exact: true })).toBeVisible();
  // Sidebar links; "Approvals" also carries its waiting count in its name.
  const go = (name: string) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: new RegExp(`^${name}`) }).click();

  // Settings › Multi-level approval: payment requests need an Admin.
  await go("Settings");
  await page.getByRole("link", { name: "Multi-level approval" }).click();
  await page.getByRole("button", { name: "Add rule" }).nth(1).click();
  await expect(page.getByText("Admins approve payment requests, and roles with Approve ticked for Finance (whole company).")).toBeVisible();
  await page.getByRole("button", { name: "Add rule", exact: true }).last().click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Finance › Accounts: an account to pay from.
  await go("Finance");
  await page.getByRole("link", { name: "Accounts", exact: true }).click();
  await page.getByRole("button", { name: "Add account" }).first().click();
  const accountForm = page.getByRole("dialog");
  await accountForm.getByLabel("Name").fill("ICICI Current");
  await accountForm.getByLabel("Opening balance (₹)").fill("500000");
  await accountForm.getByRole("button", { name: /Add account|Save/ }).click();
  await expect(page.getByText("₹5,00,000.00").first()).toBeVisible();

  // Payment request → waits for an Admin → admin approves from Approvals → paid.
  await page.getByRole("link", { name: "Payment requests", exact: true }).click();
  await page.getByRole("button", { name: "New request" }).first().click();
  const requestForm = page.getByRole("dialog", { name: "New payment request" });
  await requestForm.getByLabel("Project").selectOption({ label: "Hilltop Villas" });
  await requestForm.getByLabel("Amount (₹)").fill("25000");
  await requestForm.getByLabel("What is it for?").fill("Shuttering plywood advance");
  await requestForm.getByLabel("Due date").fill(new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10));
  await requestForm.getByRole("button", { name: /Send|Raise|Submit|Save/ }).click();
  await expect(page.getByText("Awaiting Admin").first()).toBeVisible();
  await page.keyboard.press("Escape"); // saving opens the request's detail drawer

  await go("Approvals");
  await expect(page.getByText(/Shuttering plywood advance/)).toBeVisible();
  await page.getByRole("button", { name: "Approve" }).first().click();
  await expect(page.getByText("Nothing waiting for you")).toBeVisible();

  await go("Finance");
  await page.getByRole("link", { name: "Payment requests", exact: true }).click();
  await page.getByText("Shuttering plywood advance").first().click();
  await page.getByRole("button", { name: /Mark as paid/ }).first().click();
  await page.getByLabel("Paid from").selectOption({ label: "ICICI Current" });
  await page.getByRole("button", { name: "Confirm payment" }).click();
  await expect(page.getByText("Paid").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Accounts", exact: true }).click();
  await expect(page.getByText("₹4,75,000.00").first()).toBeVisible();
  await shot(page, "m3-01-accounts");

  // My work and self-service leave were removed: no sidebar link, and the leave page only lists older requests.
  await expect(page.getByRole("link", { name: "My work" })).toHaveCount(0);
  await go("Team Schedule");
  await page.getByRole("link", { name: "Leave", exact: true }).click();
  await expect(page.getByText("Leave requests made earlier show here")).toBeVisible();

  // Payroll: pay setup, a run for last month, submit (no rule → approved) and pay.
  await go("Payroll");
  await page.getByRole("link", { name: "Salary setup" }).click();
  await page.getByRole("button", { name: /Edit pay for Money Owner/ }).click();
  await page.getByLabel("Monthly salary (gross, ₹)").fill("60000");
  await page.getByRole("dialog").getByRole("button", { name: /Save/ }).click();
  await expect(page.getByText("₹60,000").first()).toBeVisible();
  await page.getByRole("link", { name: "Payroll runs" }).click();
  await page.getByRole("button", { name: /New run|New payroll run/ }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: /Create|Start|Work out/ }).click();
  await expect(page.getByRole("heading", { name: /Payroll ·/ })).toBeVisible();
  await page.getByRole("button", { name: /Submit/ }).first().click();
  await page.getByRole("button", { name: /^Pay|Mark paid|Record payment/ }).first().click();
  const pay = page.getByRole("dialog", { name: /^Pay ₹/ });
  await pay.getByLabel("Paid from").selectOption({ label: "ICICI Current (Bank)" });
  await pay.getByRole("button", { name: "Mark as paid" }).click();
  await expect(page.getByText("Paid", { exact: true }).first()).toBeVisible();
  await shot(page, "m3-03-payroll");

  // The payslip opens from the run, inside Payroll.
  await page.getByRole("link", { name: "Payslip for Money Owner" }).click();
  await expect(page.getByRole("button", { name: "Print or save as PDF" })).toBeVisible();
  await page.getByRole("link", { name: "Back to payroll run" }).click();
  await expect(page.getByRole("heading", { name: /Payroll ·/ })).toBeVisible();
});
