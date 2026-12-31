import { expect, test, type Page } from "@playwright/test";

const SHOTS = process.env.SCREENSHOT_DIR;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

/**
 * Material section, following the demo video: library → request → approve → receive at site (part) → used →
 * transfer to another project → transfer in → bill from unbilled items → return to vendor → reports.
 */
test("material request, receive, use, transfer, bill and return", async ({ page }) => {
  const stamp = Date.now();
  await page.goto("/signup");
  await page.getByLabel("Company name").fill(`Arya Buildcon ${stamp}`);
  await page.getByLabel("Your name").fill("Sumit Garg");
  await page.getByLabel("Work email").fill(`sumit.${stamp}@material.test`);
  await page.getByLabel("Password").fill("Password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("button", { name: "New project" }).first().click();
  await page.getByLabel("Project name").fill("Arya Heights Tower A");
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("heading", { name: "Arya Heights Tower A", exact: true })).toBeVisible();
  const companyId = page.url().match(/\/c\/([^/]+)/)![1];
  await page.waitForURL(/\/p\//);
  const towerA = page.url().match(/\/p\/([^/]+)/)![1];

  await page.goto(`/c/${companyId}/projects`);
  await page.getByRole("button", { name: "New project" }).first().click();
  await page.getByLabel("Project name").fill("Arya Heights Tower B");
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("heading", { name: "Arya Heights Tower B", exact: true })).toBeVisible();
  await page.waitForURL(/\/p\//);
  const towerB = page.url().match(/\/p\/([^/]+)/)![1];

  // Library: a category and a material.
  await page.getByRole("link", { name: "Library" }).click();
  await page.getByRole("button", { name: "New material" }).click();
  const materialForm = page.getByRole("dialog", { name: "New material" });
  await materialForm.getByLabel("Material name").fill("PPC Cement");
  await materialForm.getByLabel("Unit").fill("bags");
  await materialForm.getByRole("button", { name: "+ New" }).click();
  await page.getByRole("dialog", { name: "New category" }).getByLabel("Category name").fill("Cement & Concrete");
  await page.getByRole("dialog", { name: "New category" }).getByRole("button", { name: "Save" }).click();
  await materialForm.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("cell", { name: "PPC Cement", exact: true })).toBeVisible();
  await shot(page, "mat-01-library");

  // Material request MR-1 for 500 bags.
  await page.goto(`/c/${companyId}/p/${towerA}/material`);
  await page.getByRole("button", { name: "Create" }).click();
  await page.getByRole("menuitem", { name: "+ Request" }).click();
  await page.getByRole("dialog", { name: "Request for material" }).getByRole("button", { name: "Add material", exact: true }).click();
  await page.getByRole("checkbox", { name: /PPC Cement/ }).check();
  await page.getByRole("button", { name: /^Next/ }).click();
  await page.getByRole("textbox", { name: "Quantity" }).fill("500");
  await shot(page, "mat-02-request");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Material request MR-1 created")).toBeVisible();

  // Approve it from the Material requests drawer.
  await page.getByRole("button", { name: /Material requests/ }).click();
  await page.getByRole("button", { name: "Approve/Reject" }).click();
  const approval = page.getByRole("dialog", { name: "Approval" });
  await approval.getByLabel("Comment").fill("OK, order Ultratech");
  await shot(page, "mat-03-approval");
  await approval.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText("Request approved")).toBeVisible();
  await page.getByRole("tab", { name: "Approved" }).click();
  await expect(page.getByText("MR-1, Arya Heights Tower A")).toBeVisible();
  await page.keyboard.press("Escape");

  // Receive 400 of 500 against the request (GRN-1), from a new vendor.
  await page.getByRole("button", { name: /Pending to receive/ }).click();
  await page.getByRole("tab", { name: /Request items/ }).click();
  await page.getByRole("checkbox", { name: /Vendor not set/ }).check();
  await page.getByRole("button", { name: /^Next/ }).click();
  const grn = page.getByRole("dialog", { name: "Material received" });
  await grn.getByLabel("Party").click();
  await page.getByRole("option", { name: "+ Create party…" }).click();
  const party = page.getByRole("dialog", { name: "Add party" });
  await party.getByLabel("Party name").fill("Shree Ganesh Hardware");
  await party.getByRole("button", { name: "Save" }).click();
  await grn.getByRole("textbox", { name: "Quantity" }).fill("400");
  await grn.getByRole("button", { name: "Add delivery challan" }).click();
  await grn.getByLabel("Delivery challan", { exact: true }).fill("DC-7781");
  await grn.getByRole("button", { name: "Add vehicle number" }).click();
  await grn.getByLabel("Vehicle number", { exact: true }).fill("UP16 BT 4412");
  await shot(page, "mat-04-grn");
  await grn.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("GRN-1 saved: material received")).toBeVisible();
  const ppcRow = page.getByRole("row", { name: /PPC Cement/ });
  await expect(ppcRow.getByRole("cell").nth(3)).toHaveText("400");
  await expect(ppcRow.getByRole("cell").nth(4)).toHaveText("400");

  // Use 300 bags (quick − button); more than in stock is refused.
  await page.getByRole("button", { name: "Used PPC Cement" }).click();
  const used = page.getByRole("dialog", { name: "Used entry" });
  await used.getByRole("textbox", { name: "Quantity" }).fill("450");
  await used.getByRole("button", { name: "Save" }).click();
  await expect(used.getByText("Only 400 bags in stock")).toBeVisible();
  await used.getByRole("textbox", { name: "Quantity" }).fill("300");
  await used.getByRole("button", { name: "Save" }).click();
  await expect(ppcRow.getByRole("cell").nth(4)).toHaveText("100");

  // Transfer 50 bags at ₹335 + 18% to Tower B.
  await page.getByRole("button", { name: "Create" }).click();
  await page.getByRole("menuitem", { name: "+ Material transfer" }).click();
  const transfer = page.getByRole("dialog", { name: "Material transfer" });
  await transfer.getByLabel("To").selectOption({ label: "Arya Heights Tower B" });
  await transfer.getByRole("button", { name: "Add material", exact: true }).click();
  await page.getByRole("checkbox", { name: /PPC Cement/ }).check();
  await page.getByRole("button", { name: /^Next/ }).click();
  await transfer.getByRole("textbox", { name: "Quantity" }).fill("50");
  await transfer.getByLabel("Unit rate (₹)").fill("335");
  await transfer.getByLabel("Tax %").selectOption("18");
  await expect(transfer.getByText("₹19,765.00").first()).toBeVisible();
  await shot(page, "mat-05-transfer");
  await transfer.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(/Material transferred/)).toBeVisible();
  await expect(ppcRow.getByRole("cell").nth(4)).toHaveText("50");

  // Tower B receives the transfer.
  await page.goto(`/c/${companyId}/p/${towerB}/material`);
  await page.getByRole("button", { name: /Pending to receive/ }).click();
  await page.getByRole("button", { name: /Transfer from Arya Heights Tower A/ }).click();
  await page.getByRole("dialog", { name: "Transfer in" }).getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Transfer received")).toBeVisible();
  await expect(page.getByRole("row", { name: /PPC Cement/ }).getByRole("cell").nth(4)).toHaveText("50");

  // Tower A Transactions: bill the received items, then return 10 bags.
  await page.goto(`/c/${companyId}/p/${towerA}/transaction`);
  // A new material purchase counts the party's received items waiting to be billed.
  await expect(async () => {
    await page.getByRole("button", { name: "Transaction", exact: true }).click();
    await expect(page.getByRole("menuitem", { name: /Material purchase/ })).toBeVisible({ timeout: 2000 });
  }).toPass();
  await page.getByRole("menuitem", { name: /Material purchase/ }).click();
  const fresh = page.getByRole("dialog", { name: "Material purchase" });
  await expect(fresh.getByRole("button", { name: "Select received items (0)" })).toBeDisabled();
  await fresh.getByLabel("Party").click();
  await page.getByRole("option", { name: "Shree Ganesh Hardware" }).click();
  await expect(fresh.getByRole("button", { name: "Select received items (1)" })).toBeEnabled();
  await expect(fresh.getByRole("button", { name: "+ Add material" })).toHaveCount(0);
  await fresh.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: /Unbilled material items/ }).click();
  await page.getByRole("button", { name: /Shree Ganesh Hardware/ }).click();
  await page.getByRole("checkbox", { name: /Select all/ }).check();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  const bill = page.getByRole("dialog", { name: "Material purchase" });
  await bill.getByLabel("Unit rate (₹)").fill("335");
  await bill.getByLabel("Tax %").selectOption("18");
  await bill.getByLabel("Purchase invoice no.").fill("SGH/1187");
  await expect(bill.getByText("₹1,58,120.00").first()).toBeVisible();
  await shot(page, "mat-06-bill");
  await bill.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Material purchase added")).toBeVisible();
  await expect(page.getByRole("cell", { name: /^₹1,58,120/ })).toBeVisible();

  // Pay the bill: it shows Unpaid with its balance due, "+ Payment out" in cash settles it, and it reads Paid.
  await page.getByRole("row", { name: /Material purchase.*Unpaid/ }).click();
  const billView = page.getByRole("dialog", { name: "Material purchase" });
  await expect(billView.getByText("Unpaid")).toBeVisible();
  await expect(billView.getByText("Balance due")).toBeVisible();
  await billView.getByRole("button", { name: "Payment out" }).click();
  const payout = page.getByRole("dialog", { name: "Payment out" });
  await expect(payout.getByLabel(/Amount/)).toHaveValue("158120");
  await expect(payout.getByText("₹1,58,120.00 settles bills")).toBeVisible();
  // A part payment shows the bill's due cut down.
  await payout.getByLabel(/Amount/).fill("100000");
  await expect(payout.getByText("₹58,120.00")).toBeVisible();
  await expect(payout.getByText("due after this payment")).toBeVisible();
  await payout.getByLabel(/Amount/).fill("158120");
  await payout.getByRole("radio", { name: "Cash" }).check();
  await shot(page, "mat-06b-payment-out");
  await payout.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Payment out saved")).toBeVisible();
  const paidView = page.getByRole("dialog", { name: "Material purchase" });
  await expect(paidView.getByText("Paid", { exact: true })).toBeVisible();
  await expect(paidView.getByText("Payments and adjustments (hisab)")).toBeVisible();
  await shot(page, "mat-06c-bill-paid");
  await page.keyboard.press("Escape");

  // Petty cash to a staff member: picking a Staff party shows Petty cash / Salary, and no bills to settle.
  await expect(async () => {
    await page.getByRole("button", { name: "Transaction", exact: true }).click();
    await expect(page.getByRole("menuitem", { name: /Payment out/ })).toBeVisible({ timeout: 2000 });
  }).toPass();
  await page.getByRole("menuitem", { name: /Payment out/ }).click();
  const staffPay = page.getByRole("dialog", { name: "Payment out" });
  await staffPay.getByRole("button", { name: "New party" }).click();
  const newParty = page.getByRole("dialog", { name: "Add party" });
  await newParty.getByLabel("Party type").selectOption("staff");
  await newParty.getByLabel("Party name").fill("Sumit");
  await newParty.getByRole("button", { name: "Save" }).click();
  await expect(staffPay.getByRole("radio", { name: "Petty cash" })).toBeChecked();
  await expect(staffPay.getByRole("radio", { name: "Salary" })).toBeVisible();
  await expect(staffPay.getByText("Settle bills")).toHaveCount(0);
  await staffPay.getByLabel(/Amount/).fill("500");
  await staffPay.getByRole("radio", { name: "Cash", exact: true }).check();
  await shot(page, "mat-06d-petty-cash");
  await staffPay.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Payment out saved")).toBeVisible();
  await expect(page.getByRole("row", { name: /Payment out · Petty cash.*₹500.*Cash/ })).toBeVisible();

  await expect(async () => {
    await page.getByRole("button", { name: "Transaction", exact: true }).click();
    await expect(page.getByRole("menuitem", { name: /Material return/ })).toBeVisible({ timeout: 2000 });
  }).toPass();
  await page.getByRole("menuitem", { name: /Material return/ }).click();
  const ret = page.getByRole("dialog", { name: "Material return" });
  await ret.getByLabel("Party").click();
  await page.getByRole("option", { name: "Shree Ganesh Hardware" }).click();
  await ret.getByRole("button", { name: "Add materials" }).click();
  await page.getByRole("checkbox", { name: /PPC Cement/ }).check();
  await page.getByRole("button", { name: /^Next/ }).click();
  await ret.getByLabel("Quantity (bags)").fill("10");
  await ret.getByLabel("Unit rate (₹)").fill("335");
  await ret.getByLabel("Note").fill("10 bags hard and torn on arrival");
  await ret.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Material return saved")).toBeVisible();
  await expect(page.getByRole("row", { name: /Material return.*₹3,350/ })).toBeVisible();

  // Material history and reports.
  await page.goto(`/c/${companyId}/p/${towerA}/material`);
  await expect(ppcRow.getByRole("cell").nth(4)).toHaveText("40");
  await page.getByRole("button", { name: "PPC Cement", exact: true }).click();
  await expect(page.getByText("40 bags").first()).toBeVisible();
  await shot(page, "mat-07-history");
  await page.keyboard.press("Escape");
  await page.goto(`/c/${companyId}/reports`);
  await expect(page.getByText("Materials & inventory")).toBeVisible();
  await expect(page.getByText("Material order planner")).toBeVisible();
});
