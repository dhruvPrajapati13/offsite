import { expect, test, type Page } from "@playwright/test";

/** Finance as people use it: open Party, add one, pay them from their ledger after picking a project. */
const SHOTS = process.env.SCREENSHOT_DIR;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

test("party with full details, then payment out and in from its ledger", async ({ page }) => {
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("Asha Verma");
  await page.getByLabel("Company name").fill("Finance Walkthrough");
  await page.getByLabel("Work email").fill(`finance-${Date.now()}@offsite.test`);
  await page.getByLabel("Password").fill("Password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("button", { name: "New project" }).first().click();
  await page.getByLabel("Project name").fill("Demo Tower");
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("heading", { name: "Demo Tower", exact: true })).toBeVisible();

  // Finance opens on Party.
  await page.getByRole("link", { name: "Finance", exact: true }).click();
  await expect(page).toHaveURL(/finance\/parties$/);
  await page.getByRole("button", { name: "New party" }).click();
  const form = page.getByRole("dialog", { name: "Add party" });
  await expect(form.getByLabel(/Party ID|Department/)).toHaveCount(0);
  await expect(form.getByLabel("Party type").getByRole("option", { name: "Other", exact: true })).toBeAttached();
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form.getByText("Pick a party type")).toBeVisible();
  await form.getByLabel("Party name").fill("Sumit");
  await form.getByLabel("Phone", { exact: true }).fill("98765 43210");
  await form.getByLabel("Party type").selectOption("staff");
  await form.getByRole("button", { name: "Add address" }).click();
  await form.getByLabel("Address", { exact: true }).fill("Station Road, Anand");
  await form.getByLabel("Date of joining").fill("2026-11-03");
  await form.getByLabel("Aadhaar", { exact: true }).fill("1234 5678 9012");
  await form.getByLabel("PAN", { exact: true }).fill("abcde1234f");
  const chooser = page.waitForEvent("filechooser");
  await form.getByRole("button", { name: "Upload Aadhaar" }).click();
  await (await chooser).setFiles({ name: "aadhaar.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 test") });
  await expect(form.getByTitle("aadhaar.pdf")).toBeVisible();
  await shot(page, "fin-1-add-party");
  await form.getByRole("button", { name: "Save" }).click();

  // Saving opens the party's ledger, which has its own address.
  await expect(page).toHaveURL(/party_id=/);
  await expect(page.getByRole("heading", { name: "Sumit" })).toBeVisible();

  // Payment out: pick the project first, then the form.
  await page.getByRole("button", { name: "− Payment out" }).click();
  const picker = page.getByRole("dialog", { name: "Select project" });
  await shot(page, "fin-2-select-project");
  await picker.getByLabel("Project name").fill("demo");
  await picker.getByRole("button", { name: /Demo Tower/ }).click();
  const pay = page.getByRole("dialog", { name: "Payment out" });
  await expect(pay.getByText("Demo Tower")).toBeVisible();
  await expect(pay.getByLabel("Payment number", { exact: false }).first()).toHaveValue("PAY-1");
  // A list to pick from until the parties load, then the party's name.
  await expect(pay.getByRole("textbox", { name: "Party name" })).toHaveValue("Sumit");
  await expect(pay.getByRole("radio", { name: "Petty cash" })).toBeChecked();
  await expect(pay.getByRole("radio", { name: "Cash", exact: true })).not.toBeChecked();
  await pay.getByLabel(/Amount/).fill("1200");
  await pay.getByRole("radio", { name: "Cash", exact: true }).check();
  await expect(pay.getByText("Payment method: Cash")).toBeVisible();
  await shot(page, "fin-3-payment-out");
  await pay.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Payment out saved")).toBeVisible();
  await expect(pay).toBeHidden();
  await expect(page.getByRole("tab", { name: /Party received/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText(/PAY-1/)).toBeVisible();

  // Payment in, skipping the project: an office entry with the next number, typed over.
  await page.getByRole("button", { name: "+ Payment in" }).click();
  await picker.getByRole("button", { name: "Skip" }).click();
  const receive = page.getByRole("dialog", { name: "Payment in" });
  await expect(receive.getByText("Company (office)")).toBeVisible();
  await receive.getByRole("button", { name: "Change Payment number" }).click();
  await receive.getByRole("textbox", { name: /Payment number/ }).fill("PAY-1");
  await receive.getByLabel(/Amount/).fill("200");
  await receive.getByRole("button", { name: "Save" }).click();
  await expect(receive.getByText("Payment number PAY-1 is already used")).toBeVisible();
  await receive.getByRole("textbox", { name: /Payment number/ }).fill("R-7");
  await receive.getByRole("button", { name: "Save" }).click();
  await expect(receive).toBeHidden();

  // A site expense out of the petty cash with them, more than is left: partly paid.
  await page.getByRole("button", { name: "+ Site expense" }).click();
  await picker.getByRole("button", { name: /Demo Tower/ }).click();
  const expense = page.getByRole("dialog", { name: "Site expense" });
  await expense.getByLabel(/Amount/).fill("1500");
  await expense.getByRole("button", { name: "Save" }).click();
  await expect(expense).toBeHidden();
  await page.getByRole("tab", { name: /Site expense/ }).click();
  await expect(page.getByText("Partly paid")).toBeVisible();
  await shot(page, "fin-4-ledger");

  // Editing shows everything that was saved.
  await page.getByRole("button", { name: "Edit party" }).click();
  const edit = page.getByRole("dialog", { name: "Edit party" });
  await expect(edit.getByLabel("Aadhaar", { exact: true })).toHaveValue("1234 5678 9012");
  await expect(edit.getByLabel("Phone", { exact: true })).toHaveValue("98765 43210");
  await expect(edit.getByTitle("aadhaar.pdf")).toBeVisible();
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Party updated")).toBeVisible();

  // Back returns to the list; an inactive party leaves it.
  await page.getByRole("button", { name: "Back to all parties" }).click();
  const row = page.getByRole("row", { name: /Sumit/ });
  await expect(row).toBeVisible();
  await shot(page, "fin-5-party-list");
  await row.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Mark inactive" }).click();
  await expect(row).toHaveCount(0);
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await page.getByLabel("Active or inactive").selectOption("inactive");
  await expect(row).toBeVisible();
});

test("money given to a project member: payment out for the Admin, payment in for them", async ({ page, browser }) => {
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("TR Prajapati");
  await page.getByLabel("Company name").fill("Two Sides");
  await page.getByLabel("Work email").fill(`two-sides-${Date.now()}@offsite.test`);
  await page.getByLabel("Password").fill("Password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("button", { name: "New project" }).first().click();
  await page.getByLabel("Project name").fill("Navi Site");
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("heading", { name: "Navi Site", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/p\/[^/]+\/dashboard$/);
  const projectUrl = page.url().replace(/\/(p\/[^/]+).*/, "/$1");
  const home = page.url().replace(/\/p\/.*/, "");

  await page.goto(`${home}/settings/team`);
  await page.getByRole("button", { name: "Add member" }).first().click();
  const invite = page.getByRole("dialog");
  const email = `dhruv-${Date.now()}@offsite.test`;
  await invite.getByLabel("Full name").fill("Dhruv");
  await invite.getByLabel("Email").fill(email);
  await invite.getByLabel("Role").selectOption({ label: "Supervisor" });
  await invite.getByLabel("Navi Site").check();
  await invite.getByRole("button", { name: "Add member" }).click();
  const details = page.getByRole("dialog").locator("pre");
  await expect(details).toContainText("Temporary password");
  const password = /Temporary password: (\S+)/.exec(await details.innerText())![1];

  // Dhruv was never added as a party, but is offered because they're on the project.
  await page.goto(`${projectUrl}/transaction`);
  await page.getByRole("button", { name: "Transaction", exact: true }).click();
  await page.getByRole("menuitem", { name: "Payment out" }).click();
  const pay = page.getByRole("dialog", { name: "Payment out" });
  await pay.getByLabel("Party name").click();
  await page.getByRole("option", { name: "Dhruv (Supervisor)" }).click();
  await expect(pay.getByRole("radio", { name: "Petty cash" })).toBeChecked();
  await pay.getByLabel(/Amount/).fill("2500");
  await shot(page, "two-1-form");
  await pay.getByRole("button", { name: "Save" }).click();
  await expect(pay).toBeHidden();
  await expect(page.getByRole("row", { name: /Dhruv.*Payment out.*2,500/ })).toBeVisible();
  await shot(page, "two-2-admin");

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
  await theirs.goto(`${projectUrl}/transaction`);
  const row = theirs.getByRole("row", { name: /TR Prajapati.*Payment in.*2,500/ });
  await expect(row).toBeVisible();
  await row.click();
  const detail = theirs.getByRole("dialog", { name: "Payment in" });
  await expect(detail.getByText("Received from")).toBeVisible();
  await shot(theirs, "two-3-engineer");
  await context.close();
});
