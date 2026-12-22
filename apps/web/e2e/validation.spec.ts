import { expect, test, type Page } from "@playwright/test";

async function register(page: Page) {
  await page.goto("/signup");
  await page.getByLabel("Company name").fill("Validation Builders");
  await page.getByLabel("Your name").fill("Test Owner");
  await page.getByLabel("Work email").fill(`validation-${Date.now()}@example.test`);
  const password = page.locator('input[name="password"]');
  await password.fill(" ".repeat(8));
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(password).toHaveAttribute("aria-invalid", "true");
  await password.fill("Example123");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/projects");
  return page.url().replace(/\/projects$/, "");
}

for (const width of [1440, 390]) {
  test(`project validation shows independent errors together at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await register(page);
    await page.getByRole("button", { name: "New project" }).first().click();
    await page.getByLabel("Start date").fill("2026-03-02");
    await page.getByLabel("End date").fill("2026-03-01");
    await page.getByLabel(/Estimated budget/).fill("-1");
    const save = page.getByRole("button", { name: "Create project" });
    await save.click();
    for (const field of ["name", "estimatedBudget", "endDate"]) {
      await expect(page.locator(`input[name="${field}"]`)).toHaveAttribute("aria-invalid", "true");
    }
    await page.getByLabel("Project name").fill("QA Site");
    await page.getByLabel("End date").fill("2026-03-02");
    await page.getByLabel(/Estimated budget/).fill("   ");
    const response = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/projects"));
    await save.click();
    const project = await response;
    expect(project.status()).toBe(201);
    expect((await project.json()).estimatedBudget).toBeNull();
    await page.waitForURL("**/p/*/dashboard");
    await page.goto(page.url().replace(/dashboard$/, "files"));
    const picker = page.locator('input[type="file"]');
    await picker.setInputFiles({ name: "empty.txt", mimeType: "text/plain", buffer: Buffer.alloc(0) });
    await expect(page.getByText(/empty.txt: Choose a non-empty file/).first()).toBeVisible();
    await picker.setInputFiles({ name: "valid.txt", mimeType: "text/plain", buffer: Buffer.from("ok") });
    await expect(page.getByRole("button", { name: "valid.txt" })).toBeVisible();
  });
}

test("company identifiers, bank accounts and payments reject invalid text before saving", async ({ page }) => {
  test.setTimeout(120_000);
  const base = await register(page);
  await page.goto(base + "/settings/company");
  const input = (field: string) => page.locator(`input[name="${field}"]`);
  for (const field of ["phone", "pan", "gstin"]) await input(field).fill("abc");
  await page.getByRole("button", { name: "Save details" }).click();
  for (const field of ["phone", "pan", "gstin"]) await expect(input(field)).toHaveAttribute("aria-invalid", "true");
  await input("phone").fill("+91 98765 43210");
  await input("pan").fill("abcde1234f");
  await input("gstin").fill("23abcde1234f1z5");
  const saved = page.waitForResponse((r) => r.request().method() === "PATCH");
  await page.getByRole("button", { name: "Save details" }).click();
  expect((await saved).status()).toBe(200);
  await page.reload();
  await expect(input("pan")).toHaveValue("ABCDE1234F");
  await page.goto(base + "/finance/accounts");
  await page.getByRole("button", { name: "Add account" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Test Bank");
  await dialog.getByLabel("Account number").fill("!!!");
  await dialog.getByLabel(/Opening balance/).fill("1,,2");
  await dialog.getByRole("button", { name: "Add account" }).click();
  for (const field of ["accountNumber", "openingBalance"]) await expect(input(field)).toHaveAttribute("aria-invalid", "true");
  await page.goto(base + "/finance/payment-requests");
  await page.getByRole("button", { name: "New request" }).first().click();
  await dialog.getByLabel("What is it for?").fill("Site supplies");
  const send = dialog.getByRole("button", { name: "Send request" });
  for (const value of ["1,,2", "0x10", "100.9999", "1e10"]) {
    await input("amount").fill(value);
    await send.click();
    await expect(input("amount")).toHaveAttribute("aria-invalid", "true");
  }
  await input("amount").fill("1,23,456.78");
  const response = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/payment-requests"));
  await send.click();
  const payment = await response;
  expect(payment.status()).toBe(201);
  expect(Number((await payment.json()).amount)).toBe(123456.78);
});

test("party phone validation uses the selected country code", async ({ page }) => {
  const base = await register(page);
  await page.goto(base + "/finance/parties");
  await page.getByRole("button", { name: "New party" }).click();
  const dialog = page.getByRole("dialog", { name: "Add party" });
  await dialog.getByLabel("Party name").fill("Supplier QA");
  await dialog.getByLabel("Party type").selectOption("vendor");
  const phone = dialog.getByLabel("Phone", { exact: true });
  await phone.fill("123");
  const save = dialog.getByRole("button", { name: "Save" });
  await save.click();
  await expect(phone).toHaveAttribute("aria-invalid", "true");
  await dialog.getByLabel("Country code").selectOption("+971");
  await phone.fill("50 123 4567");
  const response = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/parties"));
  await save.click();
  const party = await response;
  expect(party.status()).toBe(201);
  expect((await party.json()).phone).toBe("+971 50 123 4567");
});
