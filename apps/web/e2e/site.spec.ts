import { expect, test, type Page } from "@playwright/test";

const SHOTS = process.env.SCREENSHOT_DIR;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

/** Milestone 2: the project tabs from a fresh company, as an admin. */
test("party, purchase bill with GST, task progress, labour attendance and drawing approval", async ({ page }) => {
  const stamp = Date.now();
  await page.goto("/signup");
  await page.getByLabel("Company name").fill(`Site Works ${stamp}`);
  await page.getByLabel("Your name").fill("Site Owner");
  await page.getByLabel("Work email").fill(`owner.${stamp}@site.test`);
  await page.getByLabel("Password").fill("Password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("button", { name: "New project" }).first().click();
  await page.getByLabel("Project name").fill("Lakeside Towers");
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("heading", { name: "Lakeside Towers", exact: true })).toBeVisible();
  const tab = (name: string) => page.getByRole("link", { name, exact: true }).click();

  // An empty BOQ says what it is for.
  await tab("BOQ");
  await expect(page.getByText("No BOQ yet")).toBeVisible();

  // Party: create a vendor and add it to the project.
  await tab("Party");
  await page.getByRole("button", { name: "Add party" }).click();
  await page.getByRole("button", { name: "New party" }).click();
  const partyForm = page.getByRole("dialog", { name: "Add party", exact: true });
  await partyForm.getByLabel("Party type").selectOption("vendor");
  await partyForm.getByLabel("Party name").fill("Shree Cement Traders");
  await partyForm.getByRole("button", { name: /More details/ }).click();
  await partyForm.getByLabel("GSTIN").fill("23ABCDE1234F1Z5");
  await partyForm.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("cell", { name: /Shree Cement Traders/ }).first()).toBeVisible();
  // One that fits none of the types.
  await page.getByRole("button", { name: "Add party" }).click();
  await page.getByRole("button", { name: "New party" }).click();
  await partyForm.getByLabel("Party type").click();
  await page.getByRole("textbox", { name: "Search", exact: true }).fill("oth");
  await page.getByRole("listbox").getByRole("option", { name: "Other" }).click();
  await partyForm.getByLabel("Party name").fill("Village Panchayat");
  await partyForm.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("row", { name: /Village Panchayat.*Other.*₹0.*Settled/ })).toBeVisible();

  await page.getByRole("button", { name: "Filters" }).click();
  await page.getByLabel("Party type").click();
  await expect(page.getByRole("listbox").getByRole("option", { name: "Other (1)" })).toBeVisible();
  await shot(page, "party-type-filter");
  await page.getByRole("listbox").getByRole("option", { name: "Other (1)" }).click();
  await page.getByRole("button", { name: "Show results" }).click();
  await expect(page.getByRole("row", { name: /Shree Cement Traders/ })).toHaveCount(0);
  await expect(page.getByRole("row", { name: /Village Panchayat/ })).toBeVisible();

  // Transactions: a purchase bill at 18% GST splits into 9% CGST + 9% SGST.
  await tab("Transactions");
  // The list loads after the page; retry until the menu opens.
  await expect(async () => {
    await page.getByRole("button", { name: "Transaction", exact: true }).click();
    await expect(page.getByRole("menuitem", { name: /Other expense/ })).toBeVisible({ timeout: 2000 });
  }).toPass();
  await page.getByRole("menuitem", { name: /Other expense/ }).click();
  await page.getByRole("dialog").getByLabel("Party").click();
  await page.getByRole("option", { name: "Shree Cement Traders" }).click();
  await page.getByLabel("Item 1 description").fill("OPC cement 53 grade");
  await page.getByLabel("Item 1 quantity").fill("100");
  await page.getByLabel("Item 1 unit").fill("bags");
  await page.getByLabel("Item 1 rate").fill("400");
  await page.getByLabel("GST rate").selectOption("18");
  const totals = page.getByRole("dialog");
  await expect(totals.getByText("₹3,600.00").first()).toBeVisible(); // CGST and SGST
  await expect(totals.getByText("₹47,200.00", { exact: true })).toBeVisible();
  await shot(page, "m2-01-purchase-bill");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("row", { name: /Shree Cement Traders.*₹47,200.*Unpaid/ })).toBeVisible();
  await tab("Party");
  // The list has the name, type, balance and status; a row opens the rest.
  await expect(page.getByRole("columnheader")).toHaveText(["Party details", "Type", "Balance (₹)", "Status", ""]);
  const vendor = page.getByRole("row", { name: /Shree Cement Traders.*Material supplier.*₹47,200.*To pay/ });
  await expect(vendor).toBeVisible();
  await shot(page, "m2-01b-parties");
  await page.getByRole("button", { name: /^To pay ₹47,200/ }).click();
  await expect(page.getByRole("row", { name: /Village Panchayat/ })).toHaveCount(0);
  await vendor.click();
  const ledger = page.getByRole("dialog", { name: "Shree Cement Traders" });
  await expect(ledger.getByText("Billed ₹47,200 · Paid ₹0")).toBeVisible();
  await expect(ledger.getByText("Material supplier · GSTIN 23ABCDE1234F1Z5")).toBeVisible();
  await shot(page, "m2-01c-party-ledger");
  await page.keyboard.press("Escape");

  // Tasks: a 10 m³ task, 4 m³ done → 40% and project progress follows.
  await tab("Tasks");
  await page.getByRole("button", { name: "New task" }).first().click();
  await page.getByLabel("Task name").fill("Raft foundation");
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const now = new Date();
  await page.getByLabel("Start date").fill(iso(new Date(now.getTime() - 5 * 86_400_000)));
  await page.getByLabel("End date").fill(iso(new Date(now.getTime() + 5 * 86_400_000)));
  await page.getByLabel("Unit").fill("cum");
  await page.getByLabel(/Planned quantity/).fill("10");
  await page.getByRole("button", { name: "Add task" }).click();
  await page.getByText("Raft foundation").filter({ visible: true }).first().click();
  await page.getByLabel(/Quantity done/).fill("4");
  await page.getByLabel("Note").fill("Bottom mesh and first pour");
  await page.getByRole("button", { name: "Record progress" }).click();
  await expect(page.getByText("+4 cum")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByText("4/10 cum").first()).toBeVisible();
  await tab("Overview");
  await page.waitForURL(/\/dashboard$/);
  await expect(page.getByText("40%")).toBeVisible();

  // Attendance: add a named worker and mark them present with 2 h overtime.
  await tab("Attendance");
  await page.getByRole("button", { name: "Add workers" }).first().click();
  await page.getByLabel("Full name").fill("Ram Singh");
  await page.getByLabel("Daily wage (₹)").fill("900");
  await page.getByLabel("Overtime rate (₹/hour)").fill("120");
  await page.getByRole("button", { name: "Add worker", exact: true }).click();
  await expect(page.getByText("Ram Singh").first()).toBeVisible();
  await page.getByRole("button", { name: /unmarked present/ }).click();
  await page.getByLabel("Overtime hours for Ram Singh").fill("2");
  await expect(page.getByText("₹1,140").first()).toBeVisible();
  await page.getByRole("button", { name: "Save attendance" }).click();
  await expect(page.getByRole("button", { name: "Save attendance" })).toHaveCount(0);
  await shot(page, "m2-02-attendance");

  // Design: upload a drawing, approve it, pin a comment.
  await tab("Design");
  await page.getByRole("button", { name: "Upload drawing" }).first().click();
  const upload = page.getByRole("dialog", { name: "Upload drawing" });
  await expect(upload.getByLabel("Drawing name")).toBeVisible();
  await expect(upload.getByLabel("Category")).toHaveCount(0);
  await page.locator('input[type="file"]').setInputFiles({ name: "Ground floor plan.png", mimeType: "image/png", buffer: PNG });
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  // The viewer opens on the new drawing.
  const viewer = page.getByRole("dialog", { name: "Ground floor plan" });
  await viewer.getByRole("button", { name: "Approve" }).first().click();
  await page.getByRole("dialog", { name: /Approve V1/ }).getByRole("button", { name: "Approve" }).click();
  await expect(viewer.getByText(/Approved by Site Owner/)).toBeVisible();
  await viewer.getByLabel("Comment").fill("Check door width at entrance");
  await viewer.getByRole("button", { name: "Send" }).click();
  await expect(viewer.getByText("Check door width at entrance")).toBeVisible();
  await shot(page, "m2-03-drawing");
});
