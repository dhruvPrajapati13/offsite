import { expect, test, type Page } from "@playwright/test";

/** Every choice of "+ Transaction", filters, settlements, proformas, payment requests on a bill and accounts, in the browser. */
const SHOTS = process.env.SCREENSHOT_DIR;
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${SHOTS}/${name}-phone.png` });
  // Wide tables scroll in their own box; the page itself must not.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name}: page wider than the phone`).toBeLessThanOrEqual(1);
  await page.setViewportSize(size);
};
const day = (offset = 0) => new Date(Date.now() + 5.5 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);

/** A company with a project, parties, a bank and a cash account, and stock, made through the API. */
async function company(page: Page, name: string) {
  const post = async (path: string, data: object, token?: string) => {
    const res = await page.request.post(`/api${path}`, { data, headers: token ? { Authorization: `Bearer ${token}` } : {} });
    expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
    return res.json();
  };
  const signUp = await post("/auth/register", { name: "Asha Verma", companyName: name, email: `flows-${name.replace(/\W/g, "")}-${Date.now()}@offsite.test`.toLowerCase(), password: "Password123" });
  const token = signUp.accessToken as string;
  const me = await (await page.request.get("/api/auth/me", { headers: { Authorization: `Bearer ${token}` } })).json();
  const c = `/companies/${me.companies[0].id}`;
  const make = (path: string, data: object) => post(`${c}${path}`, data, token);
  const projectId = (await make("/projects", { name: "Lake View" })).id as string;
  const party = async (type: string, partyName: string) => (await make("/parties", { type, name: partyName })).id as string;
  return {
    make, projectId, home: `/c/${me.companies[0].id}`, project: `/c/${me.companies[0].id}/p/${projectId}`,
    vendor: await party("vendor", "Shree Traders"), client: await party("client", "Green Homes"), contractor: await party("subcontractor", "Patel Plaster"),
    bank: (await make("/finance/accounts", { name: "ICICI Current", type: "bank", openingBalance: 100000 })).id as string,
    cash: (await make("/finance/accounts", { name: "Site cash", type: "cash", openingBalance: 5000 })).id as string,
    tx: (data: object) => make(`/projects/${projectId}/transactions`, { date: day(), ...data }),
  };
}
const add = async (page: Page, item: string | RegExp) => {
  await expect(async () => {
    await page.getByRole("button", { name: "Transaction", exact: true }).click();
    await expect(page.getByRole("menuitem", { name: item })).toBeVisible({ timeout: 2000 });
  }).toPass();
  await page.getByRole("menuitem", { name: item }).click();
};
const pick = async (page: Page, scope: ReturnType<Page["getByRole"]>, label: string | RegExp, option: string | RegExp) => {
  await scope.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option }).click();
};
const saved = async (page: Page, dialog: ReturnType<Page["getByRole"]>) => {
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeHidden();
};

// Each test signs up its own company, so they run side by side.
test.describe.configure({ mode: "parallel" });
test.use({ actionTimeout: 15_000 });

test("expenses paid later, settlements, party to party, and filters", async ({ page }) => {
  test.setTimeout(180_000);
  const w = await company(page, "Money Flows");
  await w.make("/equipment", { name: "Excavator", code: "EX-1", category: "Earthmoving", measure: "clock", unit: "hours", ownership: "rented", vendorId: w.vendor });
  await page.goto(`${w.project}/transaction`);

  // The menu lists everything, in groups.
  await expect(page.getByText("No transactions yet")).toBeVisible();
  await page.getByRole("button", { name: "Transaction", exact: true }).click();
  const menu = page.getByRole("menu", { name: "New transaction" });
  for (const g of ["Payments", "Sales", "Expenses", "Other"]) await expect(menu.getByRole("group", { name: g })).toBeVisible();
  await expect(menu.getByRole("menuitem")).toHaveCount(17);
  await shot(page, "flow-01-menu");
  await page.keyboard.press("Escape");

  // Onsite's own example: a ₹100 expense with ₹40 paid leaves ₹60 due.
  await add(page, /^Other expense/);
  const expense = page.getByRole("dialog", { name: "Other expense" });
  await pick(page, expense, /Party/, "Shree Traders");
  await expense.getByLabel("Bill no.").fill("ST/9");
  await expense.getByLabel("Due date").fill(day(15));
  await expense.getByLabel("Item 1 description").fill("Site cabin rent");
  await expense.getByLabel("Item 1 quantity").fill("1");
  await expense.getByLabel("Item 1 rate").fill("100");
  await expense.getByLabel("Paid now, in full or part").check();
  await expect(expense.getByLabel(/^Amount paid/)).toHaveValue("100");
  await expense.getByLabel(/^Amount paid/).fill("40");
  await expect(expense.getByText(/₹60.00 stays due/)).toBeVisible();
  await expense.getByRole("button", { name: "Save", exact: true }).click();
  await expect(expense.getByText("Pick the account you paid from")).toBeVisible();
  // A cheque can't leave a cash account.
  await expense.getByLabel("Payment method").selectOption("cheque");
  await expect(expense.getByLabel("Paid from").locator("option")).toHaveText(["Pick an account", "ICICI Current"]);
  await expense.getByLabel("Paid from").selectOption({ label: "ICICI Current" });
  await expense.getByLabel("Cheque date").fill(day(3));
  await shot(page, "flow-02-other-expense");
  await saved(page, expense);
  await expect(page.getByRole("row", { name: /Shree Traders.*Other expense.*₹100.*Unpaid ₹60/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /Shree Traders.*Payment out.*₹40/ })).toBeVisible();

  await add(page, /^Equipment expense/);
  const hire = page.getByRole("dialog", { name: "Equipment expense" });
  await pick(page, hire, /Party/, "Shree Traders");
  await hire.getByLabel("Item 1 description").fill("Digging");
  await hire.getByLabel("Item 1 quantity").fill("1");
  await hire.getByLabel("Item 1 rate").fill("500");
  await hire.getByRole("button", { name: "Save", exact: true }).click();
  await expect(hire.getByText("Pick the machine")).toBeVisible();
  await pick(page, hire, /^Equipment/, /Excavator/);
  await hire.getByLabel("Hired from").fill(day(-3));
  await hire.getByLabel("Hired to").fill(day(-1));
  await shot(page, "flow-03-equipment");
  await saved(page, hire);
  await expect(page.getByRole("row", { name: /Equipment expense.*₹500.*Unpaid/ })).toBeVisible();

  // An advance paid earlier is moved onto the bill from its settled amount.
  await w.tx({ type: "payment_out", partyId: w.vendor, amount: 300, accountId: w.bank });
  await page.reload();
  await page.getByRole("row", { name: /Equipment expense/ }).click();
  const bill = page.getByRole("dialog", { name: "Equipment expense" });
  await expect(bill.getByText("Excavator (EX-1)")).toBeVisible();
  await bill.getByRole("button", { name: "View settled amount" }).click();
  const editor = page.getByRole("dialog", { name: "Settled amount" });
  await expect(editor.getByText("₹300.00 of ₹300.00 is free")).toBeVisible();
  await editor.getByRole("checkbox", { name: /₹300.00 of ₹300.00 is free/ }).check();
  await editor.getByLabel(/^Amount from/).fill("250");
  await expect(editor.getByText("₹250.00").last()).toBeVisible();
  await shot(page, "flow-04-settled");
  await saved(page, editor);
  await expect(bill.getByText("Partly paid")).toBeVisible();
  await expect(bill.getByText("₹250.00").first()).toBeVisible();
  await page.keyboard.press("Escape");

  // The client pays the vendor directly: the client's invoice and the vendor's bill both come down, no account moves.
  await w.tx({ type: "sales_invoice", partyId: w.client, items: [{ description: "Work", quantity: 1, rate: 1000 }] });
  await add(page, /^Party to party/);
  const direct = page.getByRole("dialog", { name: "Party to party" });
  await pick(page, direct, "From party", /Green Homes/);
  await pick(page, direct, "To party", /Shree Traders/);
  await direct.getByLabel(/^Amount/).fill("250");
  await direct.getByRole("checkbox").nth(0).check();
  await direct.getByRole("checkbox").last().check();
  await shot(page, "flow-05-party-to-party");
  await saved(page, direct);
  const across = page.getByRole("row", { name: /Green Homes → Shree Traders.*Party to party.*₹250/ });
  await expect(across).toBeVisible();
  await across.click();
  const detail = page.getByRole("dialog", { name: "Party to party" });
  const sides = detail.getByRole("region", { name: "Summary" });
  await expect(sides).toContainText(/Paid by.*Green Homes.*Client.*Paid to.*Shree Traders.*Material supplier/);
  await expect(sides).toContainText("Rupees Two Hundred Fifty Only");
  await expect(detail.getByText("Sales invoice", { exact: false }).first()).toBeVisible();
  await shot(page, "flow-06-party-to-party-detail");
  await detail.getByRole("button", { name: "Edit" }).click();
  const change = page.getByRole("dialog", { name: "Edit party to party" });
  await expect(change.getByLabel(/^Amount/)).toHaveValue("250");
  await change.getByLabel(/^Amount/).fill("200");
  await saved(page, change);
  await expect(page.getByRole("row", { name: /Green Homes → Shree Traders.*₹200/ })).toBeVisible();

  // Journal entry: what is left on a bill is written off.
  await add(page, /^Journal entry/);
  const journal = page.getByRole("dialog", { name: "Journal entry" });
  await pick(page, journal, "Party", "Shree Traders");
  await expect(journal.getByRole("button", { name: /ST\/9/ })).toBeVisible();
  await shot(page, "flow-07-journal");
  await journal.getByRole("button", { name: /ST\/9/ }).click();
  const off = page.getByRole("dialog", { name: "Write off from this bill" });
  await off.getByRole("button", { name: "Write off" }).click();
  await expect(off).toBeHidden();

  // I paid: something bought, or a party.
  await add(page, /^I paid/);
  const paid = page.getByRole("dialog", { name: "I paid" });
  await paid.getByLabel(/^Amount before GST/).fill("75");
  await paid.getByRole("radio", { name: "A party" }).check();
  await expect(paid.getByLabel("Party name")).toBeVisible();
  await paid.getByRole("radio", { name: "Something bought" }).check();
  await paid.getByLabel(/^Amount before GST/).fill("75");
  await shot(page, "flow-08-i-paid");
  await saved(page, paid);
  await expect(page.getByRole("row", { name: /Site expense.*₹75/ })).toBeVisible();

  // Filters: cards, rows and the export follow them.
  await expect(page.getByLabel("Method")).toHaveCount(0);
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  const filters = page.getByRole("dialog", { name: "Filters" });
  await expect(filters.getByRole("button", { name: "Show results" })).toBeInViewport({ ratio: 1 });
  await shot(page, "flow-09-filters-panel");
  // Escape in the list of parties closes the list; picking one leaves the panel open.
  await filters.getByRole("combobox", { name: "Party" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("option", { name: /Green Homes/ })).toHaveCount(0);
  await expect(filters).toBeVisible();
  await pick(page, filters, "Party", /Green Homes/);
  await expect(page.getByRole("row", { name: /Sales invoice.*₹1,000/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /Site expense/ })).toHaveCount(0);
  await expect(page.getByText("Totals and export follow the filters.")).toBeVisible();
  await filters.getByRole("button", { name: "Clear" }).click();
  await filters.getByLabel("Method").selectOption("cheque");
  await filters.getByRole("button", { name: "Show results" }).click();
  await expect(filters).toBeHidden();
  await expect(page.getByRole("button", { name: "Filters 1" })).toBeFocused();
  await expect(page.getByRole("row", { name: /Payment out/ })).toHaveCount(1);
  await expect(page.getByRole("main").getByText(/^Out/)).toHaveText("Out ₹40");
  await shot(page, "flow-09-filters");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.xlsx$/);

  // The same names in the party's ledger on the project and in Finance.
  await page.goto(`${w.home}/finance/parties?party_id=${w.vendor}`);
  await page.getByRole("tab", { name: "All entries" }).click();
  await expect(page.getByText("Green Homes → Shree Traders")).toBeVisible();
  await expect(page.getByText("Equipment expense").first()).toBeVisible();
  await shot(page, "flow-10-ledger");
});

test("material sale and proforma invoices", async ({ page }) => {
  test.setTimeout(150_000);
  const w = await company(page, "Sales Flows");
  const steel = (await w.make("/materials", { name: "TMT Steel", unit: "kg" })).id;
  await w.make(`/projects/${w.projectId}/material-entries/received`, { date: day(-1), partyId: w.vendor, lines: [{ materialId: steel, quantity: 100 }] });
  await page.goto(`${w.project}/transaction`);

  await add(page, /^Material sale/);
  const sale = page.getByRole("dialog", { name: "Material sale" });
  await pick(page, sale, "Sold to", /Green Homes/);
  await sale.getByRole("button", { name: "Add materials from stock" }).click();
  await page.getByRole("checkbox", { name: /TMT Steel/ }).check();
  await page.getByRole("button", { name: /^Next/ }).click();
  await expect(sale.getByText("100 kg in stock")).toBeVisible();
  await sale.getByLabel("Quantity of TMT Steel").fill("120");
  await expect(sale.getByText("More than in stock")).toBeVisible();
  await sale.getByLabel("Quantity of TMT Steel").fill("40");
  await sale.getByLabel("Rate of TMT Steel").fill("50");
  await expect(sale.getByText("₹2,360.00")).toBeVisible();
  await shot(page, "flow-11-material-sale");
  await saved(page, sale);
  const row = page.getByRole("row", { name: /Green Homes.*Material sale.*₹2,360.*Unpaid/ });
  await expect(row).toBeVisible();
  await row.click();
  await expect(page.getByRole("dialog", { name: "Material sale" }).getByText(/puts the material back in stock/)).toBeVisible();
  await page.keyboard.press("Escape");
  await page.goto(`${w.project}/material`);
  await expect(page.getByRole("row", { name: /TMT Steel/ }).getByText("60", { exact: false }).first()).toBeVisible();
  await page.getByRole("tab", { name: "Recent entries" }).click();
  await expect(page.getByRole("button", { name: /Sold/ }).first()).toBeVisible();
  await shot(page, "flow-12-stock");

  // A proforma typed line by line, changed, then converted once.
  await page.goto(`${w.project}/transaction`);
  await add(page, /^Proforma invoice/);
  const form = page.getByRole("dialog", { name: "New proforma invoice" });
  await form.getByRole("button", { name: "Save proforma" }).click();
  await expect(form.getByText("Pick the client", { exact: true }).last()).toBeVisible();
  await pick(page, form, "Client", /Green Homes/);
  await form.getByLabel("Item 1", { exact: true }).fill("Compound wall");
  await form.getByLabel("Quantity 1").fill("10");
  await form.getByLabel("Unit 1").fill("rm");
  await form.getByLabel("Rate 1").fill("200");
  await expect(form.getByText("₹2,360.00")).toBeVisible();
  await shot(page, "flow-13-proforma-form");
  await form.getByRole("button", { name: "Save proforma" }).click();
  await expect(form).toBeHidden();
  await page.getByRole("tab", { name: "Proforma Invoices" }).click();
  await page.getByRole("row", { name: /PI-1.*Green Homes.*Not converted.*₹2,360.00/ }).click();
  const view = page.getByRole("dialog", { name: "PI-1" });
  await view.getByRole("button", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: "Edit PI-1" });
  await edit.getByLabel("Rate 1").fill("300");
  await edit.getByRole("button", { name: "Save proforma" }).click();
  await expect(view.getByText("₹3,540.00").first()).toBeVisible();
  await shot(page, "flow-14-proforma");
  await view.getByRole("button", { name: "Convert to invoice" }).click();
  await page.getByRole("dialog", { name: "Convert to an invoice" }).getByRole("button", { name: "Raise invoice" }).click();
  const invoice = page.getByRole("dialog", { name: "Sales invoice" });
  await expect(invoice.getByText("₹3,540.00").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await page.goto(`${w.home}/finance/proformas`);
  await expect(page.getByRole("row", { name: /PI-1.*Green Homes.*Lake View.*Converted/ })).toBeVisible();
  await shot(page, "flow-15-finance-proformas");

  // From company Finance, a sale asks for its project first, and there is no office to skip to.
  await page.goto(`${w.home}/finance/transactions`);
  await add(page, /^Material sale/);
  const projects = page.getByRole("dialog", { name: "Select project" });
  await expect(projects.getByRole("button", { name: "Skip" })).toHaveCount(0);
  await projects.getByRole("button", { name: /Lake View/ }).click();
  await expect(page.getByRole("dialog", { name: "Material sale" })).toBeVisible();
});

test("payment requests on bills and orders, subcontract bills, and accounts", async ({ page }) => {
  test.setTimeout(150_000);
  const w = await company(page, "Request Flows");
  await w.tx({ type: "purchase", partyId: w.vendor, reference: "ST/21", items: [{ description: "Sand", quantity: 1, rate: 1000 }] });
  const cement = (await w.make("/materials", { name: "Cement", unit: "bags" })).id;
  await w.make(`/projects/${w.projectId}/purchase-orders`, { date: day(), vendorId: w.vendor, lines: [{ materialId: cement, quantity: 10, rate: 300, gstRate: 0 }] });
  const order = await w.make(`/projects/${w.projectId}/work-orders`, { title: "Internal plaster", date: day(-6), partyId: w.contractor, items: [{ description: "Plaster", unit: "sqm", quantity: 100, rate: 200, gstRate: 18 }] });
  await w.make(`/projects/${w.projectId}/work-orders/${order.id}/measurements`, { itemId: order.items[0].id, date: day(-1), quantity: 60 });

  // Against a bill: what is left to ask for fills in.
  await page.goto(`${w.project}/transaction?view=requests`);
  await page.getByRole("button", { name: "Payment Request", exact: true }).click();
  const form = page.getByRole("dialog", { name: "New payment request" });
  await form.getByLabel("Request for").selectOption({ label: "Payment against a bill" });
  await pick(page, form, /Pay to/, /Shree Traders/);
  await form.getByLabel("Bill", { exact: false }).last().selectOption({ index: 1 });
  await expect(form.getByLabel("Amount (₹)")).toHaveValue("1000");
  await form.getByLabel("Amount (₹)").fill("600");
  await form.getByLabel("What is it for?").fill("Sand supplied");
  await form.getByRole("button", { name: "Send request" }).click();
  await expect(form.getByText("Pick the due date")).toBeVisible();
  await form.getByLabel("Due date").fill(day(4));
  await form.getByLabel("Payment method").selectOption("bank_transfer");
  await form.getByLabel("Pay from").selectOption({ label: "ICICI Current" });
  await shot(page, "flow-16-request-form");
  await form.getByRole("button", { name: "Send request" }).click();
  const request = page.getByRole("dialog", { name: "Payment request PR-1" });
  await expect(request.getByText("Approved", { exact: true }).first()).toBeVisible();
  await expect(request.getByText("Not paid")).toBeVisible();
  await expect(request.getByText("ST/21")).toBeVisible();
  // Paying starts from what was asked for.
  await request.getByRole("button", { name: "Mark as paid" }).click();
  await expect(request.getByLabel("Paid from")).toHaveValue(w.bank);
  await shot(page, "flow-17-request-pay");
  await request.getByRole("button", { name: "Confirm payment" }).click();
  await expect(request.getByText("Paid on")).toBeVisible();
  await page.keyboard.press("Escape");

  // An advance on an order goes to the order's vendor.
  await page.getByRole("button", { name: "Payment Request", exact: true }).click();
  await form.getByLabel("Request for").selectOption({ label: "Advance on a purchase order" });
  await form.getByLabel(/^Purchase order/).selectOption({ index: 1 });
  await expect(form.getByRole("combobox", { name: /Pay to/ })).toContainText("Shree Traders");
  await form.getByLabel("Amount (₹)").fill("500");
  await form.getByLabel("Due date").fill(day(2));
  await form.getByLabel("What is it for?").fill("Cement advance");
  await form.getByRole("button", { name: "Send request" }).click();
  await expect(page.getByRole("dialog", { name: "Payment request PR-2" }).getByText("Advance on a purchase order")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("row", { name: /PR-1.*Paid.*₹600.00/ })).toBeVisible();
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await page.getByRole("dialog", { name: "Filters" }).getByLabel("For").selectOption({ label: "Advance on a purchase order" });
  await expect(page.getByRole("row", { name: /PR-2/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /PR-1/ })).toHaveCount(0);
  await shot(page, "flow-18-requests");

  // A subcontract bill starts from the work order.
  await page.goto(`${w.project}/transaction`);
  await add(page, /^Subcontract bill/);
  await page.getByRole("dialog", { name: "Which work order is billed?" }).getByRole("button", { name: /Internal plaster/ }).click();
  const work = page.getByRole("dialog").filter({ hasText: "Patel Plaster" });
  await expect(work.getByText("₹14,160.00").first()).toBeVisible();
  await shot(page, "flow-19-subcontract");
  await work.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("row", { name: /Patel Plaster.*Subcontract bill.*₹14,160.*Unpaid/ })).toBeVisible();

  // Accounts: bank details, a warning past the overdraft limit, and the statement as a sheet.
  await page.goto(`${w.home}/finance/accounts`);
  const card = page.getByRole("main").locator("div", { hasText: "ICICI Current" }).last().locator("xpath=ancestor::div[contains(@class,'p-5')]");
  await card.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  const account = page.getByRole("dialog", { name: "Edit account" });
  await account.getByLabel("UPI ID").fill("nope");
  await account.getByRole("button", { name: "Save changes" }).click();
  await expect(account.getByText("UPI ID looks like name@bank")).toBeVisible();
  await account.getByLabel("UPI ID").fill("works@icici");
  await account.getByLabel("Account holder").fill("Request Flows Pvt Ltd");
  await account.getByLabel("Overdraft limit (₹)").fill("1000");
  await account.getByLabel("Opening balance (₹)").fill("-5000");
  await shot(page, "flow-20-account-form");
  await account.getByRole("button", { name: "Save changes" }).click();
  await expect(account).toBeHidden();
  await expect(page.getByText(/₹4,600.00 past its overdraft limit of ₹1,000/)).toBeVisible();
  await shot(page, "flow-21-accounts");
  await card.getByRole("button", { name: "View statement" }).click();
  const statement = page.getByRole("dialog", { name: "ICICI Current statement" });
  await expect(statement.getByText("₹600.00").first()).toBeVisible();
  const download = page.waitForEvent("download");
  await statement.getByRole("button", { name: "Export" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.xlsx$/);
});
