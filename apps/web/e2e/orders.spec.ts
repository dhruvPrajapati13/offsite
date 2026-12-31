import { expect, test, type Locator, type Page } from "@playwright/test";

/** The buying side of a project: request, purchase order, receipt, bill and payment; then a subcontract; then a machine. */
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

async function start(page: Page, company: string) {
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("Asha Verma");
  await page.getByLabel("Company name").fill(company);
  await page.getByLabel("Work email").fill(`${company.toLowerCase().replace(/\W/g, "")}-${Date.now()}@offsite.test`);
  await page.getByLabel("Password").fill("Password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("button", { name: "New project" }).first().click();
  await page.getByLabel("Project name").fill("Demo Tower");
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("heading", { name: "Demo Tower", exact: true })).toBeVisible();
  await page.waitForURL(/\/p\//);
}

async function newParty(page: Page, form: Locator, name: string, type?: string) {
  await form.getByRole("combobox", { name: "Party" }).click();
  await page.getByRole("option", { name: "+ Create party…" }).click();
  const party = page.getByRole("dialog", { name: "Add party" });
  await party.getByLabel("Party name").fill(name);
  if (type && (await party.getByLabel("Party type").isEnabled())) await party.getByLabel("Party type").selectOption(type);
  await party.getByRole("button", { name: "Save" }).click();
  await expect(form.getByRole("combobox", { name: "Party" })).toContainText(name);
}

async function newMaterial(page: Page, name: string, unit: string) {
  await page.getByRole("button", { name: "+ New material" }).click();
  const form = page.getByRole("dialog", { name: "New material" });
  await form.getByLabel("Material name").fill(name);
  await form.getByLabel("Unit").fill(unit);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toBeHidden();
  await page.getByRole("button", { name: /^Next/ }).click();
}

test("request, purchase order, receipt, bill at the ordered rate, debit note, payment and write-off", async ({ page }) => {
  await start(page, "Order Walkthrough");
  const project = page.url().replace(/\/dashboard.*$/, "");

  await page.getByRole("link", { name: "Material", exact: true }).click();
  await page.getByRole("button", { name: "Create" }).click();
  await page.getByRole("menuitem", { name: "+ Request" }).click();
  await page.getByRole("dialog", { name: "Request for material" }).getByRole("button", { name: "Add material", exact: true }).click();
  await newMaterial(page, "PPC Cement", "bags");
  await page.getByRole("textbox", { name: "Quantity" }).fill("100");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Material request MR-1 created")).toBeVisible();
  await page.getByRole("button", { name: /Material requests/ }).click();
  await page.getByRole("button", { name: "Approve/Reject" }).click();
  await page.getByRole("dialog", { name: "Approval" }).getByRole("button", { name: "Approve" }).click();
  await page.getByRole("tab", { name: "Approved" }).click();
  await page.getByRole("checkbox", { name: /Select PPC Cement/ }).check();
  await page.getByRole("button", { name: "Create PO" }).click();

  const form = page.getByRole("dialog", { name: "New purchase order" });
  await newParty(page, form, "Shree Cement Depot");
  await expect(form.getByLabel("Quantity (bags)")).toHaveValue("100");
  await form.getByLabel("Rate (₹)").fill("350");
  // 100 × 350 = 35,000 and 18% GST.
  await expect(form.getByText("₹41,300.00")).toBeVisible();
  await expect(form.getByText("₹35,000.00").first()).toBeVisible();
  await form.getByLabel("Terms").fill("Payment 30 days after delivery");
  await shot(page, "po-1-form");
  await form.getByRole("button", { name: "Raise order" }).click();

  const sheet = page.locator("#bill");
  await expect(sheet.getByText("Purchase order", { exact: true })).toBeVisible();
  await expect(sheet.getByText("PO-1")).toBeVisible();
  await page.getByRole("button", { name: "Receive goods" }).click();
  const grn = page.getByRole("dialog", { name: "Material received" });
  await expect(grn.getByText(/PO-1 · 100 bags to receive/)).toBeVisible();
  await grn.getByRole("textbox", { name: "Quantity" }).fill("60");
  await grn.getByRole("button", { name: "Save" }).click();
  await expect(grn).toBeHidden();
  await expect(page.getByRole("listitem").filter({ hasText: /^GRN-1\d+ \w+ / })).toBeVisible();
  await shot(page, "po-2-order");

  // What is left waits in the Material tab.
  await page.getByRole("link", { name: "Material", exact: true }).click();
  await page.getByRole("button", { name: /Pending to receive/ }).click();
  await expect(page.getByRole("button", { name: /Shree Cement Depot.*40 bags/ })).toBeVisible();
  await shot(page, "po-3-pending");
  await page.keyboard.press("Escape");

  await page.goto(`${project}/transaction`);
  await page.getByRole("button", { name: /Unbilled material items/ }).click();
  await page.getByRole("button", { name: /Shree Cement Depot/ }).click();
  await page.getByRole("checkbox", { name: /Select all/ }).check();
  await page.getByRole("button", { name: "Next" }).click();
  const bill = page.getByRole("dialog", { name: "Material purchase" });
  await expect(bill.getByLabel("Unit rate (₹)")).toHaveValue("350");
  await expect(bill.getByText(/GRN GRN-1 · PO-1/)).toBeVisible();
  await expect(bill.getByText("₹24,780.00").first()).toBeVisible();
  await bill.getByLabel("Purchase invoice no.").fill("SCD/88");
  await shot(page, "po-4-bill");
  await bill.getByRole("button", { name: "Save" }).click();
  await expect(bill).toBeHidden();

  // A debit note for 2 damaged bags: 2 × 350 + 18% = 826.
  await page.getByRole("button", { name: "Transaction", exact: true }).click();
  await page.getByRole("menuitem", { name: /Debit note/ }).click();
  const note = page.getByRole("dialog", { name: "New debit note" });
  await note.getByRole("combobox", { name: /Party/ }).click();
  await page.getByRole("option", { name: /Shree Cement Depot/ }).click();
  await note.getByLabel("Item 1 description").fill("Damaged bags");
  await note.getByLabel("Item 1 quantity").fill("2");
  await note.getByLabel("Item 1 rate").fill("350");
  await note.getByLabel("GST rate").selectOption("18");
  await note.getByRole("checkbox", { name: /SCD\/88/ }).check();
  await expect(note.getByText("due after this note")).toBeVisible();
  await shot(page, "po-5-note");
  await note.getByRole("button", { name: "Save" }).click();
  await expect(note).toBeHidden();
  await expect(page.getByText("DN-1")).toBeVisible();

  await page.getByRole("row", { name: /SCD\/88/ }).click();
  const detail = page.getByRole("dialog", { name: "Material purchase" });
  await expect(detail.getByText("₹23,954.00")).toBeVisible();
  await detail.getByRole("button", { name: "Payment out" }).click();
  const pay = page.getByRole("dialog", { name: "Payment out" });
  await pay.getByLabel(/Amount/).first().fill("23950");
  await pay.getByRole("radio", { name: "Cash", exact: true }).check();
  await pay.getByRole("button", { name: "Save" }).click();
  await expect(pay).toBeHidden();
  // The bill opens again once paid; the last ₹4 is written off.
  await expect(detail.getByText("₹4.00")).toBeVisible();
  await detail.getByRole("button", { name: "Write off the balance" }).click();
  await shot(page, "po-6-write-off");
  await page.getByRole("dialog", { name: "Write off from this bill" }).getByRole("button", { name: "Write off" }).click();
  await expect(detail.getByText("Paid", { exact: true })).toBeVisible();
  await expect(detail.getByText("Write-off (payable)")).toBeVisible();
  await shot(page, "po-7-settled");

  await page.goto(`${project}/purchase-orders`);
  await expect(page.getByText("Shree Cement Depot")).toBeVisible();
  await shot(page, "po-8-list");
});

test("work order measured, billed with retention, paid and released", async ({ page }) => {
  await start(page, "Subcontract Walkthrough");
  await page.getByRole("link", { name: "Subcontracts", exact: true }).click();
  await page.getByRole("button", { name: "New work order" }).click();
  const form = page.getByRole("dialog", { name: "New work order" });
  await form.getByLabel(/^Work/).first().fill("Brickwork, block A");
  await newParty(page, form, "Raju Masonry", "subcontractor");
  await form.getByLabel("Retention %").fill("10");
  await form.getByLabel("Item 1 work").fill("Brickwork 230 mm");
  await form.getByLabel("Quantity", { exact: true }).fill("1000");
  await form.getByLabel("Unit", { exact: true }).fill("sqft");
  await form.getByLabel("Rate (₹)").fill("20");
  await shot(page, "wo-1-form");
  await form.getByRole("button", { name: "Raise order" }).click();
  await expect(page.getByRole("heading", { name: /Brickwork, block A/ })).toBeVisible();

  await page.getByRole("button", { name: "Measure Brickwork 230 mm" }).click();
  const measure = page.getByRole("dialog", { name: /Measure/ });
  await measure.getByLabel(/Done since last time/).fill("300");
  await measure.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("+300 sqft")).toBeVisible();
  await shot(page, "wo-2-work");

  await page.getByRole("button", { name: "Record bill" }).click();
  const bill = page.getByRole("dialog", { name: "New subcontractor bill" });
  const quantity = bill.getByLabel("Quantity of Brickwork 230 mm");
  await expect(quantity).toHaveValue("300");
  await quantity.fill("400");
  await bill.getByRole("button", { name: "Save bill" }).click();
  await expect(quantity).toHaveAttribute("aria-invalid", "true");
  await expect(bill).toBeVisible();
  await quantity.fill("300");
  await bill.getByLabel("Their bill no.").fill("RM-1");
  // 300 × 20 = 6,000 and 18% GST.
  await expect(bill.getByText("₹7,080.00")).toBeVisible();
  await shot(page, "wo-3-bill");
  await bill.getByRole("button", { name: "Save bill" }).click();
  await expect(bill).toBeHidden();

  await page.getByRole("tab", { name: /Bills/ }).click();
  await expect(page.getByText("Bill RM-1")).toBeVisible();
  await page.getByRole("button", { name: "Payment out" }).click();
  const pay = page.getByRole("dialog", { name: "Payment out" });
  await pay.getByRole("radio", { name: "Cash", exact: true }).check();
  await pay.getByRole("button", { name: "Save" }).click();
  await expect(pay).toBeHidden();
  await expect(page.getByText("Paid", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: /Actions for bill RM-1/ }).click();
  await page.getByRole("menuitem", { name: "Release retention" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Release" }).click();
  await expect(page.getByText("Payment due")).toBeVisible();
  await shot(page, "wo-4-bills");
  await page.getByRole("link", { name: "All work orders" }).click();
  await expect(page.getByText("Work measured")).toBeVisible();
  await shot(page, "wo-5-list");

  await page.getByRole("link", { name: "Transactions", exact: true }).click();
  await page.getByRole("row", { name: /Subcontract bill.*RM-1/ }).first().click();
  await expect(page.getByRole("link", { name: "Open the work order" })).toBeVisible();
});

test("equipment sent to a project, read, serviced; workflow controls", async ({ page }) => {
  await start(page, "Equipment Walkthrough");
  await page.getByRole("link", { name: "Equipment", exact: true }).first().click();
  await expect(page).toHaveURL(/\/c\/[^/]+\/equipment/);
  await page.getByRole("button", { name: "New equipment" }).click();
  const form = page.getByRole("dialog", { name: "New equipment" });
  await form.getByLabel("Equipment name").fill("Concrete mixer");
  await form.getByLabel("Equipment number").fill("CM-01");
  await form.getByLabel("Or at (hours)").fill("120");
  await shot(page, "eq-1-form");
  await form.getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: /Concrete mixer/ }).click();
  const machine = page.getByRole("dialog", { name: "Concrete mixer", exact: true });
  await machine.getByRole("button", { name: "Send to a project" }).click();
  const move = page.getByRole("dialog", { name: "Move equipment" });
  await move.getByLabel("To").selectOption({ label: "Demo Tower" });
  await move.getByRole("button", { name: "Save" }).click();
  await expect(machine.getByText("At Demo Tower")).toBeVisible();

  await machine.getByRole("button", { name: "Add reading" }).click();
  const reading = page.getByRole("dialog", { name: "Add reading" });
  await reading.getByLabel(/Opening/).fill("112");
  await reading.getByLabel(/Closing/).fill("118");
  await shot(page, "eq-2-reading");
  await reading.getByRole("button", { name: "Save" }).click();
  await expect(machine.getByText("112 → 118")).toBeVisible();
  await expect(machine.getByText(/Service due at 120 hours/)).toBeVisible();
  await machine.getByRole("tab", { name: "Papers and service" }).click();
  await machine.getByRole("button", { name: "Add paper" }).click();
  const paper = page.getByRole("dialog", { name: "Add paper" });
  await paper.getByLabel(/^Paper/).fill("Insurance");
  await paper.getByLabel("Valid until").fill("2020-01-31");
  await paper.getByRole("button", { name: "Save" }).click();
  await expect(machine.getByText(/Insurance expired/)).toBeVisible();
  await shot(page, "eq-3-machine");
  await page.keyboard.press("Escape");
  await shot(page, "eq-4-register");

  await page.getByRole("link", { name: "Settings" }).first().click();
  await page.getByRole("link", { name: "Workflow controls" }).first().click();
  await page.getByLabel(/Bills above the purchase order/).selectOption("block");
  await page.getByLabel(/Delivery challan number/).check();
  await page.getByRole("button", { name: "Save controls" }).click();
  await expect(page.getByText("Workflow controls saved")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel(/Bills above the purchase order/)).toHaveValue("block");
  await expect(page.getByLabel(/Delivery challan number/)).toBeChecked();
  await shot(page, "eq-5-controls");
});
