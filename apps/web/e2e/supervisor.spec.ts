import { expect, request, test, type APIRequestContext, type Page } from "@playwright/test";

const SHOTS = process.env.SCREENSHOT_DIR;
const shot = async (page: Page, name: string) => {
  // Panels slide in; the picture waits for them.
  if (SHOTS) await page.waitForTimeout(350).then(() => page.screenshot({ path: `${SHOTS}/${name}.png` }));
};
const day = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);

/** Calls the API as the person this session signs in. */
async function call(session: APIRequestContext, token: string, method: "get" | "post" | "patch", path: string, data?: object) {
  const res = await session[method](`/api${path}`, { data, headers: token ? { Authorization: `Bearer ${token}` } : {} });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return res.json();
}

/** A Supervisor's Transactions page has only site expenses and their own money, also once Finance is opened to them. */
test("a supervisor's transactions: the short menu, I paid and I received", async ({ page, baseURL }) => {
  test.setTimeout(150_000);
  const office = await request.newContext({ baseURL });
  const email = `site-${Date.now()}@offsite.test`;
  const token = (await call(office, "", "post", "/auth/register", { name: "Asha Verma", companyName: "Site Money", email: `owner-${email}`, password: "Password123" })).accessToken;
  const admin = (method: "get" | "post" | "patch", path: string, data?: object) => call(office, token, method, path, data);
  const c = `/companies/${(await admin("get", "/auth/me")).companies[0].id}`;
  const projectId = (await admin("post", `${c}/projects`, { name: "Lake View" })).id;
  const vendor = (await admin("post", `${c}/parties`, { type: "vendor", name: "Shree Traders" })).id;
  await admin("post", `${c}/parties`, { type: "client", name: "Green Homes" });
  const p = `${c}/projects/${projectId}`;
  await admin("post", `${p}/transactions`, { type: "purchase", date: day(), partyId: vendor, reference: "ST-9", items: [{ description: "Sand", quantity: 1, rate: 4000 }] });
  const role = (await admin("get", `${c}/roles`)).find((r: { key: string }) => r.key === "site_engineer");
  const { temporaryPassword } = await admin("post", `${c}/members`, { name: "Dhruv", email, roleId: role.id, projectIds: [projectId] });

  // The browser is the Supervisor's.
  const first = await call(page.request, "", "post", "/auth/login", { email, password: temporaryPassword });
  await call(page.request, first.accessToken, "post", "/auth/change-password", { currentPassword: temporaryPassword, newPassword: "MemberPass123" });
  const home = c.replace("/companies", "/c");
  await page.goto(`${home}/p/${projectId}/transaction`);
  await expect(page.getByRole("tab")).toHaveText(["Transactions", "Payment Requests"]);
  const add = async () => {
    await page.getByRole("button", { name: "Transaction", exact: true }).click();
    return page.getByRole("menu", { name: "New transaction" });
  };
  const menu = await add();
  const choices = ["Material purchase", "Material return", "Material transfer", "Other expense", "Equipment expense", "I paid", "I received"];
  await expect(menu.getByRole("menuitem")).toHaveText(choices.map((x) => `+ ${x}`));
  await shot(page, "sup-1-menu");

  // I paid: a site expense, with a receipt number of its own.
  await menu.getByRole("menuitem", { name: "I paid" }).click();
  const paid = page.getByRole("dialog", { name: "I paid" });
  await expect(paid.getByRole("radio", { name: "Site expense" })).toBeChecked();
  await expect(paid.getByLabel("Receipt no.", { exact: false }).first()).toHaveValue("RE-1");
  await expect(paid.getByText("Party name")).toHaveCount(0);
  await shot(page, "sup-2-site-expense");
  await paid.getByRole("button", { name: "Save" }).click();
  await expect(paid.getByLabel(/^Amount/)).toHaveAttribute("aria-invalid", "true");
  await paid.getByLabel(/^Amount/).fill("350");
  await paid.getByRole("button", { name: /More details/ }).click();
  await paid.getByLabel("Note").fill("Tea and nails");
  await paid.getByRole("button", { name: "Save" }).click();
  await expect(paid).toBeHidden();
  await expect(page.getByRole("row", { name: /RE-1.*Tea and nails.*350/ })).toBeVisible();

  // I paid: a party, settling their bill.
  await (await add()).getByRole("menuitem", { name: "I paid" }).click();
  await paid.getByRole("radio", { name: "Party payment" }).check();
  await expect(paid.getByLabel("Payment number", { exact: false }).first()).toHaveValue("PAY-1");
  await paid.getByRole("combobox", { name: "Party name" }).click();
  await page.getByRole("option", { name: "Shree Traders" }).click();
  await paid.getByLabel(/^Amount/).fill("1000");
  await expect(paid.getByRole("button", { name: /More details.*1 open bill/ })).toBeVisible();
  await shot(page, "sup-3-party-payment");
  await paid.getByRole("button", { name: /More details/ }).click();
  await paid.getByRole("checkbox", { name: /ST-9/ }).check();
  await paid.getByRole("button", { name: "Save" }).click();
  await expect(paid).toBeHidden();
  await expect(page.getByRole("row", { name: /Shree Traders.*PAY-1.*1,000/ })).toBeVisible();

  // I received, from the client.
  await (await add()).getByRole("menuitem", { name: "I received" }).click();
  const got = page.getByRole("dialog", { name: "I received" });
  await got.getByRole("combobox", { name: "Payment from" }).click();
  await expect(page.getByRole("option", { name: "Dhruv" })).toHaveCount(0);
  await page.getByRole("option", { name: "Green Homes" }).click();
  await got.getByLabel(/^Amount/).fill("5000");
  await got.getByRole("radio", { name: "Cheque" }).check();
  await expect(got.getByLabel("Cheque date")).toBeVisible();
  await got.getByRole("radio", { name: "Bank transfer" }).check();
  await got.getByLabel("Description").fill("For site use");
  await shot(page, "sup-4-received");
  await got.getByRole("button", { name: "Save" }).click();
  await expect(got).toBeHidden();
  await expect(page.getByRole("row", { name: /For site use.*5,000/ })).toBeVisible();
  await expect(page.getByText("Balance", { exact: true })).toHaveCount(0);
  await shot(page, "sup-5-list");
  await (await add()).getByRole("menuitem", { name: "I paid" }).click();
  await expect(paid.getByText("You have ₹3,650 petty cash")).toBeVisible();
  await page.keyboard.press("Escape");

  // An Admin opens Finance to the role: the same layout there, still without totals or the office's entries.
  await admin("patch", `${c}/roles/${role.id}`, { name: role.name, permissions: { ...role.permissions, companyFinance: ["view", "create"], finance: ["view", "create"] } });
  await page.goto(`${home}/finance/transactions`);
  await expect(page.getByRole("row", { name: /Shree Traders.*ST-9.*4,000/ })).toBeVisible();
  await expect(page.getByText("Balance", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Proforma" })).toHaveCount(0);
  await expect((await add()).getByRole("menuitem")).toHaveText(choices.map((x) => `+ ${x}`));
  await shot(page, "sup-6-finance");
  await page.keyboard.press("Escape");
  await page.getByRole("row", { name: /ST-9/ }).click();
  const bill = page.getByRole("dialog", { name: "Other expense" });
  await expect(bill.getByRole("button", { name: "Payment request" })).toBeVisible();
  await expect(bill.getByRole("button", { name: "Payment out", exact: true })).toHaveCount(0);

  // On a phone the choices come up from the bottom, and the forms fit the screen.
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(`${home}/p/${projectId}/transaction`);
  const sheet = await add();
  await expect(sheet.getByRole("menuitem")).toHaveCount(7);
  await shot(page, "sup-7-phone-menu");
  for (const [item, name] of [["I paid", "phone-paid"], ["I received", "phone-received"]]) {
    if (item === "I received") await add();
    await sheet.getByRole("menuitem", { name: item }).click();
    const form = page.getByRole("dialog", { name: item });
    await expect(form.getByRole("button", { name: "Save" })).toBeInViewport({ ratio: 1 });
    // Measured once it has finished sliding in.
    await expect.poll(async () => (await form.boundingBox())!.x).toBe(0);
    expect(await form.evaluate((el) => [el, ...el.querySelectorAll("*")].some((x) => x.getBoundingClientRect().right > window.innerWidth + 1 && getComputedStyle(x).visibility !== "hidden" && x.clientWidth > 0 && !x.closest("[hidden]")))).toBe(false);
    await shot(page, `sup-8-${name}`);
    await form.getByRole("button", { name: "Cancel" }).click();
    await expect(form).toHaveCount(0);
  }
  await office.dispose();
});
