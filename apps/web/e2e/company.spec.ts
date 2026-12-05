import { expect, test, type Page } from "@playwright/test";

const SHOTS = process.env.SCREENSHOT_DIR;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

/** Milestone 3: approvals, Finance, Team Schedule (punch and leave) and Payroll, from a fresh company, as its admin. */
test("approval rule, payment request paid from an account, punch in/out, leave approval, and a paid payroll run", async ({ page }) => {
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

  // Settings › Multi-level approval: payment requests need the Project Manager role.
  await go("Settings");
  await page.getByRole("link", { name: "Multi-level approval" }).click();
  await page.getByRole("button", { name: "Add rule" }).nth(1).click();
  await page.getByLabel("Level 1 approver").selectOption({ label: "Project Manager" });
  await page.getByRole("button", { name: "Add rule", exact: true }).last().click();
  await expect(page.getByText("L1 Project Manager")).toBeVisible();

  // Finance › Bank & cash: an account to pay from.
  await go("Finance");
  await page.getByRole("link", { name: "Bank & cash", exact: true }).click();
  await page.getByRole("button", { name: "Add account" }).first().click();
  const accountForm = page.getByRole("dialog");
  await accountForm.getByLabel("Name").fill("ICICI Current");
  await accountForm.getByLabel("Opening balance (₹)").fill("500000");
  await accountForm.getByRole("button", { name: /Add account|Save/ }).click();
  await expect(page.getByText("₹5,00,000.00").first()).toBeVisible();

  // Payment request → waits for the Project Manager level → admin approves from Approvals → paid.
  await page.getByRole("link", { name: "Payment requests", exact: true }).click();
  await page.getByRole("button", { name: "New request" }).first().click();
  const requestForm = page.getByRole("dialog", { name: "New payment request" });
  await requestForm.getByLabel("Project").selectOption({ label: "Hilltop Villas" });
  await requestForm.getByLabel("Amount (₹)").fill("25000");
  await requestForm.getByLabel("What is it for?").fill("Shuttering plywood advance");
  await requestForm.getByRole("button", { name: /Send|Raise|Submit|Save/ }).click();
  await expect(page.getByText("Awaiting Project Manager").first()).toBeVisible();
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
  await page.getByRole("link", { name: "Bank & cash", exact: true }).click();
  await expect(page.getByText("₹4,75,000.00").first()).toBeVisible();
  await shot(page, "m3-01-accounts");

  // My work: punch in and out.
  await go("My work");
  await page.getByRole("button", { name: "Punch in" }).click();
  await expect(page.getByRole("button", { name: "Punch out" })).toBeVisible();
  await page.getByRole("button", { name: "Punch out" }).click();
  await expect(page.getByText(/Punched out/).first()).toBeVisible();
  await shot(page, "m3-02-my-work");

  // Leave: apply for a working day; the default rule waits for HR, and the admin approves from Approvals.
  const day = new Date();
  do day.setDate(day.getDate() + 1);
  while (day.getDay() === 0); // Sunday is the default week-off
  const iso = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
  await page.getByRole("button", { name: "Apply for leave" }).click();
  const leave = page.getByRole("dialog", { name: "Apply for leave" });
  await leave.getByLabel("Leave type").selectOption({ label: "Casual leave (12 left)" });
  await leave.getByLabel("From").fill(iso);
  await leave.getByLabel("To").fill(iso);
  await leave.getByLabel("Reason").fill("Family function");
  await leave.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText(/Awaiting HR/).first()).toBeVisible();
  await go("Approvals");
  await page.getByRole("button", { name: "Approve" }).first().click();
  await expect(page.getByText("Nothing waiting for you")).toBeVisible();
  await go("My work");
  await expect(page.getByText(/11 left|left of 12/).first()).toBeVisible();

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

  await go("My work");
  await expect(page.getByText("Paid").first()).toBeVisible(); // the payslip in My payslips
});
