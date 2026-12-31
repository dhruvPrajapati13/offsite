import { expect, test, type Page } from "@playwright/test";

/** Planning: linked tasks, progress to completion, replan with a baseline, resources, delays, the timeline and to-dos. */
const SHOTS = process.env.SCREENSHOT_DIR;
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/${name}-phone.png`, fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name}: page wider than the phone`).toBeLessThanOrEqual(1);
  await page.setViewportSize(size);
};
const day = (offset = 0) => new Date(Date.now() + 5.5 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);

async function start(page: Page) {
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("Asha Verma");
  await page.getByLabel("Company name").fill("Planning Co");
  await page.getByLabel("Work email").fill(`planning-${Date.now()}@offsite.test`);
  await page.getByLabel("Password").fill("Password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("button", { name: "New project" }).first().click();
  await page.getByLabel("Project name").fill("Demo Tower");
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("heading", { name: "Demo Tower", exact: true })).toBeVisible();
  await page.waitForURL(/\/p\//);
}

async function newTask(page: Page, name: string, from: number, to: number, more: { group?: string; after?: string; person?: string } = {}) {
  await page.getByRole("button", { name: "New task" }).click();
  const form = page.getByRole("dialog", { name: "New task" });
  await form.getByLabel("Task name").fill(name);
  if (more.group) await form.getByLabel("Group").selectOption({ label: more.group });
  await form.getByLabel("Start date").fill(day(from));
  await form.getByLabel("End date").fill(day(to));
  if (more.after) {
    await form.getByRole("button", { name: "Add a task to wait for" }).click();
    await form.getByLabel("Task to wait for").selectOption({ label: more.after });
  }
  if (more.person) await form.getByLabel("Assigned to").selectOption({ index: 1 });
  return form;
}
const save = async (page: Page, form: ReturnType<Page["getByRole"]>) => {
  await form.getByRole("button", { name: "Add task" }).click();
  await expect(form).toBeHidden();
};

test("plans linked tasks, completes one, replans the rest and compares with the baseline", async ({ page }) => {
  await start(page);
  await page.getByRole("link", { name: "Tasks", exact: true }).click();
  await page.getByRole("button", { name: "Add the first task" }).click();
  let form = page.getByRole("dialog", { name: "New task" });
  await form.getByLabel("Task name").fill("Substructure");
  await save(page, form);
  await save(page, await newTask(page, "Excavation", -6, -3, { group: "Substructure", person: "1" }));
  form = await newTask(page, "Footings", -4, -1, { group: "Substructure", after: "\u2003Excavation" });
  // The form says when the link allows a start, and offers it.
  await expect(form.getByText(/These links allow a start from/)).toBeVisible();
  await shot(page, "task-form");
  await save(page, form);
  await save(page, await newTask(page, "Columns", 0, 3, { after: "\u2003Footings" }));
  await expect(page.getByRole("row", { name: /Footings/ }).getByText(/Planned before/)).toBeAttached();

  // Record everything: the app offers to complete it, it doesn't do so by itself.
  await page.getByRole("button", { name: "Excavation", exact: true }).click();
  let panel = page.getByRole("dialog", { name: "Excavation" });
  await panel.getByRole("button", { name: /^All 100 % left/ }).click();
  await panel.getByRole("button", { name: "Record progress" }).click();
  const done = page.getByRole("dialog", { name: "All planned work is done" });
  await done.getByRole("button", { name: "Not yet" }).click();
  await expect(panel.getByText("Ongoing", { exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "Mark completed" }).click();
  await page.getByRole("dialog", { name: "Change status" }).getByRole("button", { name: "Mark completed" }).click();
  await expect(panel.getByText("Completed", { exact: true })).toBeVisible();
  await expect(panel.getByText("This task is completed.")).toBeVisible();
  await panel.getByRole("button", { name: "Close" }).click();

  // Replan: check what moves, then apply it.
  await page.getByRole("button", { name: "Replan" }).click();
  const replan = page.getByRole("dialog", { name: "Replan" });
  await expect(replan.getByRole("listitem").filter({ hasText: "Columns" })).toBeVisible();
  await shot(page, "replan");
  await replan.getByRole("button", { name: /^Move 3 tasks/ }).click();
  await expect(replan).toBeHidden();
  await expect(page.getByRole("row", { name: /Columns/ }).getByText(/behind the baseline/).first()).toBeAttached();
  await shot(page, "tasks");

  await page.getByRole("tab", { name: "Timeline" }).click();
  await expect(page.getByRole("img", { name: "Links between tasks" }).locator("path[stroke-width]")).toHaveCount(2);
  await shot(page, "timeline");
  await page.getByRole("radio", { name: "Day", exact: true }).click();
  await page.getByRole("radio", { name: "By person" }).click();
  await expect(page.locator("div > span").getByText("Unassigned", { exact: true }).first()).toBeVisible();
  await shot(page, "timeline-team");
  await page.getByRole("tab", { name: "List" }).click();

  // Resources, a delay and a to-do on one task.
  await page.getByRole("button", { name: "Footings", exact: true }).click();
  panel = page.getByRole("dialog", { name: "Footings" });
  await panel.getByRole("tab", { name: "Resources" }).click();
  await panel.getByRole("button", { name: "Plan resources" }).click();
  await panel.getByRole("button", { name: "Add labour" }).click();
  await panel.getByLabel("Trade").fill("Mason");
  await panel.getByLabel("Quantity in man-days").fill("12");
  await panel.getByRole("button", { name: "Save plan" }).click();
  await expect(panel.getByRole("cell", { name: /Mason/ })).toBeVisible();
  await panel.getByRole("tab", { name: "Delays" }).click();
  await panel.getByRole("button", { name: "Log a delay or risk" }).click();
  await panel.getByLabel("Cause").selectOption("weather");
  await panel.getByLabel("What happened").fill("Pit flooded overnight");
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await expect(panel.getByText("Pit flooded overnight")).toBeVisible();
  await shot(page, "task-panel");
  await panel.getByRole("tab", { name: "To-dos" }).click();
  await panel.getByRole("button", { name: "Add a to-do" }).click();
  const todo = page.getByRole("dialog", { name: "New to-do" });
  await todo.getByLabel("What needs doing").fill("Order dewatering pump");
  await todo.getByRole("button", { name: "Add to-do" }).click();
  await expect(panel.getByText("Order dewatering pump")).toBeVisible();
});

test("adds a repeating to-do and a private one, filters and ticks off", async ({ page }) => {
  await start(page);
  await page.getByRole("link", { name: "To do", exact: true }).click();
  await page.getByRole("button", { name: "New to-do" }).click();
  let form = page.getByRole("dialog", { name: "New to-do" });
  await form.getByLabel("What needs doing").fill("Check curing");
  await form.getByLabel("Assign to").selectOption({ index: 1 });
  await form.getByLabel("Repeat").check();
  await form.getByLabel("How often").selectOption("weekdays");
  await form.getByRole("button", { name: "Add to-do" }).click();
  await expect(form.getByText("Pick the first due date").or(form.getByText("Pick at least one day")).first()).toBeVisible();
  await form.getByLabel("First due date").fill(day());
  await form.getByRole("button", { name: "Mon", exact: true }).click();
  await form.getByLabel("Due time").fill("17:30");
  await form.getByLabel("Type").selectOption("+");
  await form.getByLabel("Type").fill("Quality");
  await shot(page, "todo-form");
  await form.getByRole("button", { name: "Add to-do" }).click();
  await expect(form).toBeHidden();
  await page.getByRole("button", { name: "New to-do" }).click();
  form = page.getByRole("dialog", { name: "New to-do" });
  await form.getByLabel("What needs doing").fill("Talk to Ravi about pay");
  await form.getByLabel("Private").check();
  await form.getByRole("button", { name: "Add to-do" }).click();
  await expect(form).toBeHidden();
  await expect(page.getByText("Every Mon")).toBeVisible();
  await shot(page, "todos");

  await page.getByRole("button", { name: "Filters", exact: true }).click();
  const filters = page.getByRole("dialog", { name: "Filters" });
  await filters.getByLabel("Type").selectOption({ label: "Quality" });
  await expect(page.getByText("Talk to Ravi about pay")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(filters).toBeHidden();
  // A press anywhere else closes it too.
  await page.getByRole("button", { name: "Filters 1" }).click();
  await expect(filters).toBeVisible();
  await page.getByLabel("Search to-dos").click();
  await expect(filters).toBeHidden();
  await page.getByRole("button", { name: /Check curing/ }).click();
  const panel = page.getByRole("dialog", { name: "Check curing" });
  await expect(panel.getByText(/^Next on/)).toBeVisible();
  await shot(page, "todo-panel");
  await panel.getByRole("button", { name: "Close" }).click();
  await page.getByRole("checkbox", { name: "Mark “Check curing” done" }).click();
  await expect(page.getByText("Check curing")).toBeHidden();
});
