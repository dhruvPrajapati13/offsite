import { expect, test, type Page } from "@playwright/test";

const SHOTS = process.env.SCREENSHOT_DIR;
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/${name}-phone.png`, fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name}: page wider than the phone`).toBeLessThanOrEqual(1);
  await page.setViewportSize(size);
};

/** A Supervisor asks for money on the project; the Admin approves and pays it there; the Supervisor sees it paid. */
test("payment requests on a project's Transactions page", async ({ page, browser }) => {
  test.setTimeout(180_000);
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("Asha Verma");
  await page.getByLabel("Company name").fill("Request Works");
  await page.getByLabel("Work email").fill(`requests-${Date.now()}@offsite.test`);
  await page.getByLabel("Password").fill("Password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("button", { name: "New project" }).first().click();
  await page.getByLabel("Project name").fill("Lake View");
  await page.getByRole("button", { name: "Create project" }).click();
  await page.waitForURL(/\/p\//);
  const project = page.url().replace(/\/dashboard.*$/, "");
  const home = page.url().replace(/\/p\/.*$/, "");

  await page.goto(`${home}/settings/approvals`);
  await page.getByRole("button", { name: "Add rule" }).nth(1).click();
  await page.getByRole("dialog").getByRole("button", { name: "Add rule", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goto(`${home}/finance/accounts`);
  await page.getByRole("button", { name: "Add account" }).first().click();
  await page.getByRole("dialog").getByLabel("Name").fill("ICICI Current");
  await page.getByRole("dialog").getByRole("button", { name: /Add account|Save/ }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.goto(`${home}/settings/team`);
  await page.getByRole("button", { name: "Add member" }).first().click();
  const invite = page.getByRole("dialog");
  const email = `req-sup-${Date.now()}@offsite.test`;
  await invite.getByLabel("Full name").fill("Dhruv");
  await invite.getByLabel("Email").fill(email);
  await invite.getByLabel("Role").selectOption({ label: "Supervisor" });
  await invite.getByLabel("Lake View").check();
  await invite.getByRole("button", { name: "Add member" }).click();
  const password = /Temporary password: (\S+)/.exec(await page.getByRole("dialog").locator("pre").innerText())![1];

  const context = await browser.newContext();
  const site = await context.newPage();
  await site.goto("/login");
  await site.getByLabel("Email").fill(email);
  await site.getByLabel("Password").fill(password);
  await site.getByRole("button", { name: "Sign in" }).click();
  await site.getByLabel("Temporary password").fill(password);
  await site.getByLabel("New password", { exact: true }).fill("MemberPass123");
  await site.getByLabel("Confirm new password").fill("MemberPass123");
  await site.getByRole("button", { name: "Update password" }).click();
  await expect(site.getByText("Password changed")).toBeVisible();

  // The Supervisor, without company Finance, raises two and takes one back.
  await site.goto(`${project}/transaction`);
  await site.getByRole("tab", { name: "Payment Requests" }).click();
  await expect(site.getByText("No payment requests yet")).toBeVisible();
  for (const [amount, purpose] of [["25000", "Shuttering plywood"], ["900", "Raised by mistake"]]) {
    await site.getByRole("button", { name: "Payment Request", exact: true }).click();
    const form = site.getByRole("dialog", { name: "New payment request" });
    await expect(form.getByLabel("Project")).toHaveCount(0);
    await form.getByLabel("Amount (₹)").fill(amount);
    await form.getByLabel("What is it for?").fill(purpose);
    await form.getByLabel("Due date").fill(new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10));
    await form.getByRole("button", { name: "Send request" }).click();
    const detail = site.getByRole("dialog", { name: "Payment request" });
    await expect(detail.getByText("Awaiting Admin")).toBeVisible();
    await expect(detail.getByText("Lake View")).toBeVisible();
    await expect(detail.getByRole("heading", { name: "Approval" })).toBeVisible();
    await expect(detail.getByRole("button", { name: "Approve" })).toHaveCount(0);
    if (amount === "900") {
      await detail.getByRole("button", { name: "Withdraw" }).click();
      await site.getByRole("dialog", { name: "Withdraw this request?" }).getByRole("button", { name: "Withdraw" }).click();
      await expect(site.getByText("Request withdrawn")).toBeVisible();
    } else {
      await site.keyboard.press("Escape");
    }
    await expect(site.getByRole("dialog")).toHaveCount(0);
  }
  await expect(site.getByRole("row", { name: /Shuttering plywood.*Awaiting Admin.*25,000/ })).toBeVisible();
  await expect(site.getByText("Raised by mistake")).toHaveCount(0);
  await shot(site, "req-1-supervisor");
  // On a phone the status and amount are on the screen, not scrolled off to the side.
  const wide = site.viewportSize()!;
  await site.setViewportSize({ width: 390, height: 844 });
  for (const text of ["Awaiting Admin", "₹25,000.00"]) {
    const box = (await site.getByRole("table").getByText(text).boundingBox())!;
    expect(box.x + box.width, text).toBeLessThanOrEqual(390);
    expect(box.x, text).toBeGreaterThan(150);
  }
  await site.setViewportSize(wide);

  // The Admin approves and pays it from the same place.
  await page.goto(`${project}/transaction?view=requests`);
  await page.getByRole("row", { name: /Shuttering plywood/ }).click();
  const theirs = page.getByRole("dialog", { name: "Payment request" });
  await theirs.getByRole("button", { name: "Approve" }).click();
  await theirs.getByRole("button", { name: "Mark as paid" }).click();
  await theirs.getByLabel("Paid from").selectOption({ label: "ICICI Current" });
  await theirs.getByRole("button", { name: "Confirm payment" }).click();
  await expect(theirs.getByText("Paid on")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tab", { name: "Payment Requests" })).toHaveAttribute("aria-selected", "true");
  await shot(page, "req-2-admin");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export" }).click();
  expect((await download).suggestedFilename()).toMatch(/^payment-requests.*\.xlsx$/);
  await page.getByRole("tab", { name: "Transactions" }).click();
  await expect(page.getByRole("row", { name: /Shuttering plywood.*25,000/ })).toBeVisible();

  // The bell takes the Supervisor to the paid request on the project; closing it stays on the list.
  await site.reload();
  await site.getByRole("button", { name: /Notifications/ }).click();
  await site.getByText(/^Paid: /).click();
  await expect(site.getByRole("dialog", { name: "Payment request" }).getByText("Paid on")).toBeVisible();
  await site.keyboard.press("Escape");
  await expect(site.getByRole("dialog")).toHaveCount(0);
  await expect(site.getByRole("row", { name: /Shuttering plywood.*Paid.*25,000/ })).toBeVisible();
  await expect(site).toHaveURL(/\/transaction\?view=requests$/);
  await context.close();
});
