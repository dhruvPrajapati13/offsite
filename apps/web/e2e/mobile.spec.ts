import { expect, request, test, type APIRequestContext, type Page } from "@playwright/test";

/** The whole app on a phone: every page fits the screen, and everyday work can be done with a thumb. */
const SHOTS = process.env.SCREENSHOT_DIR;
const day = (offset = 0) => new Date(Date.now() + 5.5 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
const lastMonth = new Date(Date.UTC(Number(day().slice(0, 4)), Number(day().slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);

/** One person's calls to the API. Signing in sets that session's cookies, so each person needs their own. */
function caller(session: APIRequestContext) {
  const me = {
    token: "",
    send: async (method: "post" | "put" | "patch" | "get", path: string, data: object = {}) => {
      const headers: Record<string, string> = me.token ? { Authorization: `Bearer ${me.token}` } : {};
      const res = await session[method](`/api${path}`, { data: method === "get" ? undefined : data, headers });
      expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
      return res.status() === 204 ? null : res.json();
    },
  };
  return me;
}

/** A new company, with the phone signed in as its Admin. */
async function company(page: Page, name: string) {
  const admin = caller(page.request);
  const { send } = admin;
  const signUp = await send("post", "/auth/register", {
    name: "Asha Verma",
    companyName: name,
    email: `phone-${name.replace(/\W/g, "")}-${Date.now()}@offsite.test`.toLowerCase(),
    password: "Password123",
  });
  admin.token = signUp.accessToken;
  const id = (await send("get", "/auth/me")).companies[0].id as string;
  const c = `/companies/${id}`;
  const projectId = (await send("post", `${c}/projects`, { name: "Lake View Residency Tower A", estimatedBudget: 25_000_000 })).id as string;
  const p = `${c}/projects/${projectId}`;
  const made = async (path: string, data: object) => send("post", path, data);
  const party = async (type: string, partyName: string) => (await made(`${c}/parties`, { type, name: partyName })).id as string;

  const [vendor, client, subcontractor, contractor, cement, bank] = await Promise.all([
    party("vendor", "Shree Ganesh Hardware and Building Material Traders"),
    party("client", "Green Homes Cooperative Housing Society"),
    party("subcontractor", "Patel Plaster Works"),
    party("labour_contractor", "Mahesh Labour"),
    made(`${c}/materials`, { name: "OPC 53 Grade Cement", unit: "bags" }).then((m) => m.id as string),
    made(`${c}/finance/accounts`, { name: "ICICI Current Account", type: "bank", openingBalance: 1_250_000 }).then((a) => a.id as string),
  ]);
  return { id, c, p, projectId, send, made, vendor, client, subcontractor, contractor, cement, bank, home: `/c/${id}`, project: `/c/${id}/p/${projectId}` };
}
type World = Awaited<ReturnType<typeof company>>;

/** Fills every section, and returns the pages of single records. */
async function fill(w: World) {
  const { c, p, send, made } = w;
  const tx = (data: object) => made(`${p}/transactions`, { date: day(), ...data });

  const orders = async () => {
    const request = await made(`${p}/material-requests`, { date: day(-3), lines: [{ materialId: w.cement, quantity: 500 }], notes: "For the second floor slab" });
    await send("post", `${p}/material-requests/${request.id}/decision`, { decision: "approve" });
    const order = await made(`${p}/purchase-orders`, { date: day(-2), vendorId: w.vendor, terms: "30 days", lines: [{ materialId: w.cement, quantity: 500, rate: 385.5, gstRate: 18, requestLineId: request.lines[0].id }] });
    const receipt = await made(`${p}/material-entries/received`, { date: day(-1), partyId: w.vendor, deliveryChallan: "DC-7781", vehicleNo: "UP16 BT 4412", lines: [{ materialId: w.cement, quantity: 400, orderLineId: order.lines[0].id }] });
    await made(`${p}/material-bills`, { date: day(), partyId: w.vendor, reference: "SGH/1187", lines: [{ materialId: w.cement, quantity: 400, rate: 385.5, gstRate: 18, receivedLineId: receipt.lines[0].id }] });
    await made(`${p}/material-entries/usage`, { type: "used", date: day(), lines: [{ materialId: w.cement, quantity: 120 }] });
    await made(`${p}/material-requests`, { date: day(), lines: [{ materialId: w.cement, quantity: 250 }] });
    return order.id as string;
  };
  const subcontract = async () => {
    const order = await made(`${p}/work-orders`, { title: "Internal plastering, all floors", date: day(-20), partyId: w.subcontractor, retentionPct: 5, items: [{ description: "Internal plaster 12mm", unit: "sqm", quantity: 1200, rate: 215.5, gstRate: 18 }] });
    const itemId = order.items[0].id;
    await made(`${p}/work-orders/${order.id}/measurements`, { itemId, date: day(-5), quantity: 600 });
    await made(`${p}/work-orders/${order.id}/bills`, { date: day(), reference: "PP/1", retentionPct: 5, lines: [{ itemId, quantity: 500 }] });
    return order.id as string;
  };
  const boq = async () => {
    const { id } = await made(`${p}/boqs`, { title: "Civil and finishing works", date: day(-20), clientId: w.client });
    const items = [];
    for (const [name, quantity, saleRate] of [["Brickwork 230mm in cement mortar 1:6", 1000, 1250], ["Vitrified tile flooring", 850, 980]] as const) {
      items.push(await made(`${p}/boqs/${id}/items`, { name, section: "Civil", unit: "sqm", quantity, unitCost: 800, saleRate, gstRate: 18, hsn: "9954" }));
    }
    await send("post", `${p}/boqs/${id}/agree`);
    await made(`${p}/boqs/${id}/items/${items[0].id}/measurements`, { date: day(-10), quantity: 400 });
    const bill = await made(`${p}/boqs/${id}/invoices`, { kind: "ra", date: day(), clientId: w.client, retentionPct: 5, lines: [{ boqItemId: items[0].id, quantity: 300 }] });
    await made(`${p}/boqs/${id}/proformas`, { kind: "ra", date: day(), clientId: w.client, lines: [{ boqItemId: items[0].id, quantity: 100 }] });
    return { boqId: id as string, billId: bill.id as string };
  };
  const site = async () => {
    const start = { startDate: day(-12), endDate: day(4), unit: "cum", plannedQty: 100 };
    await made(`${p}/tasks`, { name: "Second floor slab and beam concreting", ...start });
    await made(`${p}/tasks`, { name: "Raft foundation", ...start, endDate: day(-3) });
    await made(`${p}/todos`, { title: "Fix crack in column C4", dueDate: day(-1), priority: "high" });
    const workers = [];
    for (const [name, trade, dailyWage] of [["Ram Singh Yadav", "Mason", 900], ["Shyam Lal", "Helper", 600]] as const) {
      workers.push(await made(`${c}/workers`, { name, trade, dailyWage, partyId: w.contractor, projectId: w.projectId }));
    }
    await send("put", `${p}/attendance`, { date: day(-1), entries: workers.map((x) => ({ workerId: x.id, status: "present" })) });
    await made(`${c}/equipment`, { name: "Tower crane", code: "TC-1", category: "Lifting", measure: "clock", unit: "hours", ownership: "rented", vendorId: w.vendor });
  };
  const money = async () => {
    await tx({ type: "payment_in", partyId: w.client, amount: 250000, accountId: w.bank, paymentMode: "bank_transfer", reference: "UTR 4471120098" });
    await tx({ type: "payment_out", partyId: w.vendor, amount: 48000, accountId: w.bank, paymentMode: "cheque" });
    await made(`${c}/finance/payment-requests`, { kind: "other", amount: 45000, purpose: "Shuttering plywood for the second floor", projectId: w.projectId, partyId: w.vendor, neededBy: day(5) });
  };
  const team = async () => {
    const roles = (await send("get", `${c}/roles`)) as { id: string; key: string }[];
    const role = (key: string) => roles.find((r) => r.key === key)!.id;
    const email = `dhruv-${w.id.slice(0, 8)}@offsite.test`;
    const { temporaryPassword } = await made(`${c}/members`, { name: "Dhruv Raghuvanshi", email, roleId: role("site_engineer"), projectIds: [w.projectId] });
    await made(`${c}/approval-rules`, { docType: "payroll_run", name: "Payroll", levels: [{ roleId: role("admin") }] });
    const shift = await made(`${c}/team/shifts`, { name: "Site", startTime: "08:00", endTime: "17:00" });
    const staff = (await send("get", `${c}/payroll/staff`)) as { memberId: string }[];
    for (const s of staff) await send("patch", `${c}/payroll/staff/${s.memberId}`, { wageType: "monthly", monthlySalary: 45000, bankName: "HDFC Bank", bankAccount: "5010012345" });
    const memberId = staff[1].memberId;
    await send("put", `${c}/team/roster`, { entries: [{ memberId, date: day(), projectId: w.projectId, shiftId: shift.id }] });
    for (const d of ["05", "06", "07"]) await send("put", `${c}/team/attendance`, { date: `${lastMonth}-${d}`, entries: staff.map((s) => ({ memberId: s.memberId, status: "present", projectId: w.projectId })) });
    await made(`${c}/payroll/advances`, { memberId, date: day(), amount: 12000, monthlyRecovery: 4000, accountId: w.bank });
    const run = await made(`${c}/payroll/runs`, { month: lastMonth });
    // The site engineer asks for money, which waits for the Admin.
    await made(`${c}/approval-rules`, { docType: "payment_request", name: "Payment requests", levels: [{ roleId: role("admin") }] });
    const session = await request.newContext({ baseURL: test.info().project.use.baseURL });
    const engineer = caller(session);
    engineer.token = (await engineer.send("post", "/auth/login", { email, password: temporaryPassword })).accessToken;
    engineer.token = (await engineer.send("post", "/auth/change-password", { currentPassword: temporaryPassword, newPassword: "MemberPass123" })).accessToken;
    await engineer.send("post", `${c}/finance/payment-requests`, { kind: "other", amount: 18500, purpose: "Diesel for the site generator", projectId: w.projectId, neededBy: day(2) });
    await session.dispose();
    return { runId: run.id as string, itemId: run.items[0].id as string };
  };

  const orderId = await orders();
  const workOrderId = await subcontract();
  const { boqId, billId } = await boq();
  await site();
  await money();
  const { runId, itemId } = await team();
  return [
    `${w.project}/purchase-orders/${orderId}`, `${w.project}/subcontracts/${workOrderId}`, `${w.project}/boq/${boqId}`, `${w.project}/boq/${boqId}/bill/${billId}`,
    `${w.home}/payroll/runs/${runId}`, `${w.home}/payroll/runs/${runId}/payslip/${itemId}`,
  ];
}

/** What sticks out of the screen, needs dragging sideways, or is too small to tap. */
const problems = (page: Page) =>
  page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const found: string[] = [];
    if (document.documentElement.scrollWidth > width + 1) found.push(`page is ${document.documentElement.scrollWidth}px wide on a ${width}px screen`);
    for (const table of document.querySelectorAll<HTMLElement>(".card-table")) {
      for (let box: HTMLElement | null = table; box && box !== document.body; box = box.parentElement) {
        if (box.scrollWidth > box.clientWidth + 1 && getComputedStyle(box).overflowX === "auto") found.push(`list scrolls sideways: ${table.innerText.slice(0, 60)}`);
      }
    }
    // The shared Button.
    for (const b of document.querySelectorAll<HTMLElement>("main button.inline-flex.whitespace-nowrap")) {
      const r = b.getBoundingClientRect();
      if (r.width && Math.round(r.height) < 40) found.push(`button ${Math.round(r.height)}px tall: ${b.innerText || b.ariaLabel}`);
      if (r.width && (r.right > width + 1 || r.left < -1) && !b.closest(".overflow-x-auto")) found.push(`button off the screen: ${b.innerText || b.ariaLabel}`);
    }
    return found;
  });

test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, actionTimeout: 15_000 });
test.describe.configure({ mode: "parallel" });

/** Opens each page, and each tab on it, at two phone widths. */
async function sweep(page: Page, w: World, urls: string[]) {
  const bad: string[] = [];
  const check = async (name: string) => {
    await expect(page.locator("main [role=status], main .animate-spin")).toHaveCount(0);
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 780 });
      for (const p of await problems(page)) bad.push(`${name} at ${width}: ${p}`);
    }
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/mobile-${name.replace(/\W+/g, "-")}.png`, fullPage: true });
  };
  for (const url of urls) {
    await page.goto(url);
    const name = url.replace(w.project, "project").replace(w.home, "company").replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "id");
    await expect(page.locator("main h1, main h2").first()).toBeVisible();
    await check(name);
    for (const tab of await page.locator("main [role=tab][aria-selected=false]").allInnerTexts()) {
      await page.getByRole("main").getByRole("tab", { name: tab, exact: true }).first().tap();
      await check(`${name} ${tab}`);
    }
  }
  expect(bad).toEqual([]);
}

test("every sign-in page fits a phone", async ({ page }) => {
  const bad: string[] = [];
  for (const path of ["login", "signup", "forgot-password", "reset-password?token=none", "join?token=none", "no-such-page"]) {
    await page.goto(`/${path}`);
    await expect(page.getByRole("heading").first()).toBeVisible();
    for (const p of await problems(page)) bad.push(`${path}: ${p}`);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/mobile-auth-${path.split("?")[0]}.png`, fullPage: true });
  }
  expect(bad).toEqual([]);
});

test("every project page fits a phone", async ({ page }) => {
  test.setTimeout(180_000);
  const w = await company(page, "Phone Site");
  const records = await fill(w);
  const pages = ["dashboard", "design", "boq", "party", "transaction", "task", "todo", "attendance", "material", "purchase-orders", "subcontracts", "equipment", "files", "settings"];
  await sweep(page, w, [...pages.map((s) => `${w.project}/${s}`), ...records.filter((r) => r.startsWith(w.project))]);
});

test("every finance, payroll and report page fits a phone", async ({ page }) => {
  test.setTimeout(180_000);
  const w = await company(page, "Phone Money");
  const records = await fill(w);
  const pages = [
    "dashboard", "approvals", "reports", "reports/purchase-register", "reports/party-statement", "reports/muster-roll",
    ...["overview", "transactions", "parties", "accounts", "payment-requests", "proformas", "my-petty-cash"].map((s) => `finance/${s}`),
    ...["", "/salaries", "/advances", "/contractors", "/setup"].map((s) => `payroll${s}`),
  ];
  await sweep(page, w, [...pages.map((s) => `${w.home}/${s}`), ...records.filter((r) => !r.startsWith(w.project))]);
});

test("every team and settings page fits a phone", async ({ page }) => {
  test.setTimeout(180_000);
  const w = await company(page, "Phone Office");
  await fill(w);
  const pages = [
    "projects", "account", "library", "equipment",
    ...["", "/register", "/roster", "/staff", "/leave", "/setup"].map((s) => `team-schedule${s}`),
    ...["company", "team", "roles", "approvals", "workflow-controls", "masters", "activity"].map((s) => `settings/${s}`),
  ];
  await sweep(page, w, pages.map((s) => `${w.home}/${s}`));
});

test("a day's work with a thumb: sections, attendance, a payment, filters, a delivery and an approval", async ({ page }) => {
  test.setTimeout(120_000);
  const w = await company(page, "Phone Day");
  await fill(w);
  const goTo = async (section: string) => {
    await page.getByRole("button", { name: /^Project section/ }).tap();
    await page.getByRole("navigation", { name: "Project sections" }).getByRole("link", { name: section, exact: true }).tap();
    await expect(page.getByRole("button", { name: `Project section: ${section}` })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  };
  /** The open panel fills the width, and its main button is on the screen without scrolling. */
  const fits = async (name: string | RegExp, button: string) => {
    const panel = page.getByRole("dialog", { name });
    const action = panel.getByRole("button", { name: button, exact: true });
    await expect(action).toBeInViewport({ ratio: 1 });
    // Wait for it to finish sliding in.
    await expect.poll(async () => (await panel.boundingBox())!.x).toBe(0);
    expect((await panel.boundingBox())!.width).toBe(360);
    expect(Math.round((await action.boundingBox())!.height)).toBeGreaterThanOrEqual(40);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/mobile-day-${button.replace(/\W+/g, "-")}-${String(name).replace(/\W+/g, "-")}.png` });
    return { panel, action };
  };

  await page.goto(`${w.project}/dashboard`);
  await goTo("Attendance");
  // A row's menu comes up from the bottom.
  await page.getByRole("main").getByRole("button", { name: /Ram Singh Yadav|More actions/ }).first().tap();
  await expect(page.getByRole("dialog").getByRole("menuitem").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("radiogroup", { name: "Attendance for Ram Singh Yadav" }).getByRole("radio", { name: "Present" }).tap();
  await page.getByLabel("Overtime hours for Ram Singh Yadav").fill("2");
  await page.getByRole("button", { name: "Save attendance" }).tap();
  await expect(page.getByText(/Attendance saved/)).toBeVisible();

  await goTo("Transactions");
  await page.getByRole("button", { name: "Transaction", exact: true }).tap();
  await page.getByRole("menuitem", { name: "Payment out" }).tap();
  const payment = await fits("Payment out", "Save");
  await payment.panel.getByRole("combobox", { name: /Party/ }).tap();
  await page.getByRole("option", { name: /Patel Plaster/ }).tap();
  await payment.panel.getByLabel(/^Amount/).first().fill("7500");
  await payment.action.tap();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const paid = page.getByRole("row", { name: /Patel Plaster Works.*7,500/ });
  await expect(paid).toBeVisible();

  await page.getByRole("button", { name: "Filters", exact: true }).tap();
  const filters = await fits("Filters", "Show results");
  await filters.panel.getByLabel("Type").tap();
  await page.getByRole("textbox", { name: "Search", exact: true }).fill("payment in");
  await page.getByRole("listbox").getByRole("option", { name: "Payment in", exact: true }).tap();
  await filters.action.tap();
  await expect(page.getByRole("button", { name: "Filters 1" })).toBeVisible();
  await expect(page.getByRole("row", { name: /Green Homes.*2,50,000/ })).toBeVisible();
  await expect(paid).toHaveCount(0);

  await goTo("Material");
  await page.getByRole("button", { name: "Received OPC 53 Grade Cement" }).tap();
  const delivery = await fits("Material received", "Save");
  await delivery.panel.getByRole("combobox", { name: /Party/ }).tap();
  await page.getByRole("option", { name: /Shree Ganesh/ }).tap();
  await delivery.panel.getByRole("textbox", { name: "Quantity" }).fill("50");
  await delivery.action.tap();
  await expect(page.getByText(/GRN-2 saved/)).toBeVisible();
  await expect(page.getByRole("row", { name: /OPC 53 Grade Cement.*330/ })).toBeVisible();

  await page.getByRole("navigation", { name: "Shortcuts" }).getByRole("link", { name: /Approvals/ }).tap();
  // A request that waits for you is already open.
  await expect(page.getByRole("button", { name: /18,500/, expanded: true })).toBeVisible();
  await page.getByRole("button", { name: "Approve", exact: true }).tap();
  await expect(page.getByText("Approved", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Nothing waiting for you")).toBeVisible();
});
