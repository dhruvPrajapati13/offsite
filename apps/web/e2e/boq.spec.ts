import { expect, test, type Page } from "@playwright/test";

/** The client side of a project: BOQ, the client's agreement, work done, RA bill with retention, and the receipt. */
const SHOTS = process.env.SCREENSHOT_DIR;
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/${name}-phone.png`, fullPage: true });
  // Wide tables scroll in their own box; the page itself must not.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name}: page wider than the phone`).toBeLessThanOrEqual(1);
  await page.setViewportSize(size);
};

test("BOQ agreed, measured, billed with retention and received", async ({ page }) => {
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("Asha Verma");
  await page.getByLabel("Company name").fill("BOQ Walkthrough");
  await page.getByLabel("Work email").fill(`boq-${Date.now()}@offsite.test`);
  await page.getByLabel("Password").fill("Password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("button", { name: "New project" }).first().click();
  await page.getByLabel("Project name").fill("Demo Tower");
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("heading", { name: "Demo Tower", exact: true })).toBeVisible();

  await page.getByRole("link", { name: "BOQ", exact: true }).click();
  await expect(page.getByText("No BOQ yet")).toBeVisible();
  await page.getByRole("button", { name: "New BOQ" }).click();
  const form = page.getByRole("dialog", { name: "New BOQ" });
  await form.getByLabel("Title").fill("Civil works");
  await form.getByLabel("Retention %").fill("5");
  await form.getByRole("combobox", { name: "Client" }).click();
  await page.getByRole("option", { name: "+ Create party…" }).click();
  const party = page.getByRole("dialog", { name: "Add party" });
  await party.getByLabel("Party name").fill("Green Client");
  if (await party.getByLabel("Party type").isEnabled()) await party.getByLabel("Party type").selectOption("client");
  await party.getByRole("button", { name: "Save" }).click();
  await expect(form.getByRole("combobox", { name: "Client" })).toContainText("Green Client");
  await form.getByRole("button", { name: "Create BOQ" }).click();
  await expect(page.getByRole("heading", { name: /Civil works/ })).toBeVisible();

  // Onsite's own example: a cost of 10 with 20% markup sells at 12.
  await page.getByRole("button", { name: "Add section" }).click();
  await page.getByLabel("Section name").fill("Masonry");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Add item" }).click();
  const item = page.getByRole("dialog", { name: "Add item" });
  await item.getByLabel(/^Item/).fill("Brickwork");
  await item.getByLabel("Section").selectOption({ label: "Masonry" });
  await item.getByLabel("Nos").fill("2");
  await item.getByLabel("Length").fill("50");
  await item.getByLabel("Width").fill("10");
  await item.locator("input[list=boq-units]").fill("sqft");
  await item.getByLabel("Unit cost (₹)").fill("10");
  await item.getByLabel("Markup %").fill("20");
  await expect(item.getByText("₹12,000.00")).toBeVisible();
  await shot(page, "boq-1-item");
  await item.getByRole("button", { name: "Save item" }).click();
  await expect(item).toBeHidden();
  await expect(page.getByRole("cell", { name: /^Brickwork 18%/ })).toBeVisible();

  await page.getByRole("tab", { name: "Milestones" }).click();
  await page.getByRole("button", { name: "Add milestone" }).click();
  await page.getByRole("dialog").getByLabel("Milestone").fill("Roof cast");
  await page.getByRole("dialog").getByLabel("Percentage").fill("30");
  await expect(page.getByRole("dialog").getByText("₹3,600.00")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("30% of the BOQ")).toBeVisible();

  await page.getByRole("button", { name: "Mark as agreed" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Mark as agreed" }).click();
  await expect(page.getByRole("button", { name: "Revise" })).toBeVisible();

  // Work done: 400 of 1,000 sqft measured on site.
  await page.getByRole("tab", { name: "Items" }).click();
  await expect(page.getByRole("button", { name: "Add item" })).toHaveCount(0);
  await page.getByRole("button", { name: "Work done on Brickwork" }).click();
  const work = page.getByRole("dialog", { name: "Work done" });
  await work.getByRole("radio", { name: "Measure on site" }).check();
  await work.getByLabel(/Quantity done/).fill("400");
  await work.getByRole("button", { name: "Record" }).click();
  await expect(work.getByText("Work recorded").or(page.getByText(/400 sqft/).first())).toBeVisible();
  await shot(page, "boq-2-work");
  await page.keyboard.press("Escape");
  await expect(page.getByText("40.0% of the value")).toBeVisible();
  await shot(page, "boq-3-items");

  await page.getByRole("tab", { name: "Client bills" }).click();
  await page.getByRole("button", { name: "RA bill", exact: true }).click();
  const bill = page.getByRole("dialog", { name: /New RA bill/ });
  await expect(bill.getByLabel("Quantity of Brickwork")).toHaveValue("400");
  await bill.getByLabel("Quantity of Brickwork").fill("500");
  await bill.getByRole("button", { name: "Raise bill" }).click();
  await expect(bill.getByLabel("Quantity of Brickwork")).toHaveAttribute("aria-invalid", "true");
  await bill.getByLabel("Quantity of Brickwork").fill("400");
  await shot(page, "boq-4-bill-form");
  await bill.getByRole("button", { name: "Raise bill" }).click();

  // 400 × 12 = 4,800, 18% GST = 864, total 5,664; 5% of 4,800 or of the total is held.
  const doc = page.locator("#bill");
  await expect(doc.getByText("Tax invoice", { exact: true })).toBeVisible();
  await expect(doc.getByText("₹5,664.00")).toBeVisible();
  await shot(page, "boq-5-bill");

  await page.getByRole("button", { name: "Payment in" }).click();
  const receipt = page.getByRole("dialog", { name: "Payment in" });
  await expect(receipt.getByText("Settle invoices")).toBeVisible();
  await receipt.getByRole("radio", { name: "Cash", exact: true }).check();
  await receipt.getByLabel(/Amount/).first().fill("2000");
  await expect(receipt.getByText(/settles invoices/)).toBeVisible();
  await shot(page, "boq-6-receipt");
  await receipt.getByRole("button", { name: /Save/ }).click();
  await expect(receipt).toBeHidden();
  await expect(page.getByText("₹2,000.00").first()).toBeVisible();

  await page.getByRole("link", { name: "Overview", exact: true }).click();
  const cards = page.getByRole("region", { name: "BOQ and margin" });
  await expect(cards.getByText("From the client, with GST")).toBeVisible();
  await shot(page, "boq-7-dashboard");

  await page.getByRole("link", { name: "BOQ", exact: true }).click();
  await page.getByRole("tab", { name: "Budget" }).click();
  await page.getByRole("button", { name: "Set budget" }).click();
  await page.getByRole("button", { name: "Fill from BOQ" }).click();
  await page.getByRole("button", { name: "Save budget" }).click();
  await expect(page.getByRole("button", { name: "Edit budget" })).toBeVisible();
  await shot(page, "boq-8-budget");

  await page.getByRole("link", { name: "Transactions", exact: true }).click();
  await page.getByRole("row", { name: /Sales invoice.*INV-1/ }).click();
  await expect(page.getByRole("link", { name: "Open the bill" })).toBeVisible();
  await shot(page, "boq-9-transaction");
});
