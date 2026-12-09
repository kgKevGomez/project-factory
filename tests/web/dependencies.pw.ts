import { expect, test, type Page } from "@playwright/test";
import { S, shot, url } from "./support.ts";

const tasks = (page: Page) => page.locator('[data-testid^="graph-task-"]');
const view = (page: Page) => page.getByTestId("graph-view").getAttribute("style");

test("Dependencies shows the unfinished work in frames by Feature, collapsed, and done work in a strip", async ({ page }) => {
  await page.goto(`${url()}/#/graph`);
  const canvas = page.getByTestId("graph-canvas");
  await expect(canvas).toBeVisible();

  for (const frame of ["f-invoice-export", "f-invoice-documents", "none"]) {
    await expect(canvas.getByTestId(`graph-frame-${frame}`)).toBeVisible();
  }
  // A Feature whose stories are all done has no frame; its done story is in the strip.
  await expect(canvas.getByTestId("graph-frame-f-accounts")).toHaveCount(0);
  for (const story of [S.progress, S.blocked, S.chainEnd, S.draft, S.ready, S.review]) {
    await expect(canvas.getByTestId(`graph-story-${story}`)).toBeVisible();
  }
  await expect(canvas.getByTestId(`graph-story-${S.done}`)).toHaveCount(0);
  await expect(canvas.getByTestId(`graph-story-${S.cancelled}`)).toHaveCount(0);
  await expect(page.getByTestId("graph-done-strip").getByTestId(`graph-done-${S.done}`)).toBeVisible();

  // Every story starts collapsed; blocked stories say by what.
  await expect(tasks(page)).toHaveCount(0);
  await expect(canvas.getByTestId(`graph-story-${S.blocked}`)).toContainText(`Blocked by ${S.progress}`);
  for (const [from, to] of [
    [S.progress, S.blocked],
    [S.blocked, S.chainEnd],
  ] as const) {
    await expect(canvas.getByTestId(`graph-edge-${from}-${to}`)).toHaveCount(1);
  }
  await expect(canvas.getByTestId(`graph-edge-${S.done}-${S.progress}`)).toHaveCount(0);
  await shot(page, "dependencies");

  await page.getByTestId("graph-expand-all").click();
  for (const task of ["t1", "t2", "t3", "t4", "t5"]) {
    await expect(canvas.getByTestId(`graph-task-${S.progress}-${task}`)).toBeVisible();
  }
  await shot(page, "dependencies-expanded");

  await page.getByTestId("graph-collapse-all").click();
  await page.getByTestId("graph-group").getByRole("button", { name: "State" }).click();
  await expect(page).toHaveURL(/group=state/);
  await expect(canvas.getByTestId("graph-frame-active")).toBeVisible();
  await expect(canvas.getByTestId("graph-frame-blocked")).toBeVisible();
  await expect(canvas.getByTestId("graph-frame-done")).toHaveCount(0);
  await expect(canvas.getByTestId("graph-frame-f-invoice-export")).toHaveCount(0);
  await shot(page, "dependencies-state");

  await canvas.getByTestId(`graph-story-${S.blocked}`).click();
  await expect(page).toHaveURL(/sel=/);
  await expect(page.getByTestId("graph-detail")).toBeVisible();
  await shot(page, "dependencies-selected");
});

test("every control of the dependency graph changes what is shown", async ({ page }) => {
  await page.goto(`${url()}/#/graph`);
  const canvas = page.getByTestId("graph-canvas");
  await expect(canvas).toBeVisible();
  await expect(tasks(page)).toHaveCount(0);

  // The control on one story.
  await page.getByTestId(`graph-expand-${S.progress}`).click();
  await expect(page).toHaveURL(/open=/);
  for (const task of ["t1", "t2", "t3", "t4", "t5"]) {
    await expect(page.getByTestId(`graph-task-${S.progress}-${task}`)).toBeVisible();
  }
  await expect(page.getByTestId(`graph-task-${S.blocked}-t1`)).toHaveCount(0);
  await page.getByTestId(`graph-expand-${S.progress}`).click();
  await expect(tasks(page)).toHaveCount(0);
  await expect(page).not.toHaveURL(/open=/);

  // Expand all and Collapse all.
  await page.getByTestId("graph-expand-all").click();
  for (const story of [S.progress, S.blocked, S.chainEnd, S.ready, S.review]) {
    await expect(page.getByTestId(`graph-task-${story}-t1`)).toBeVisible();
  }
  await expect(page.getByTestId("graph-expand-all")).toBeDisabled();
  await page.getByTestId("graph-collapse-all").click();
  await expect(tasks(page)).toHaveCount(0);
  await expect(page.getByTestId("graph-collapse-all")).toBeDisabled();

  // Cancelled stories.
  await expect(page.getByTestId(`graph-story-${S.cancelled}`)).toHaveCount(0);
  await page.getByLabel(/Show cancelled stories/).check();
  await expect(page).toHaveURL(/cancelled=1/);
  await expect(page.getByTestId(`graph-story-${S.cancelled}`)).toBeVisible();
  await page.getByLabel(/Show cancelled stories/).uncheck();
  await expect(page.getByTestId(`graph-story-${S.cancelled}`)).toHaveCount(0);

  // Group by.
  const group = page.getByTestId("graph-group");
  await expect(page.getByTestId("graph-frame-f-invoice-export")).toBeVisible();
  await group.getByRole("button", { name: "State" }).click();
  await expect(page.getByTestId("graph-frame-active")).toBeVisible();
  await expect(page.getByTestId("graph-frame-f-invoice-export")).toHaveCount(0);
  await expect(page.getByTestId("graph-frame-done")).toHaveCount(0);
  await group.getByRole("button", { name: "Feature" }).click();
  await expect(page.getByTestId("graph-frame-f-invoice-export")).toBeVisible();
  await expect(page.getByTestId("graph-frame-active")).toHaveCount(0);

  // The strip of done stories opens the story.
  await page.getByTestId(`graph-done-${S.done}`).click();
  await expect(page.getByTestId("story-panel")).toBeVisible();
  await page.getByTestId("story-panel-close").click();
  await expect(page.getByTestId("story-panel")).toHaveCount(0);

  // Zoom and Fit.
  const fitted = await view(page);
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect.poll(() => view(page)).not.toBe(fitted);
  await page.getByRole("button", { name: "Zoom out" }).click();
  await page.getByRole("button", { name: "Fit" }).click();
  await expect.poll(() => view(page)).toBe(fitted);
});
