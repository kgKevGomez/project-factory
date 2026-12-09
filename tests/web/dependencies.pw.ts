import { expect, test, type Page } from "@playwright/test";
import { S, shot, url } from "./support.ts";

const tasks = (page: Page) => page.locator('[data-testid^="graph-task-"]');
const view = (page: Page) => page.getByTestId("graph-view").getAttribute("style");

test("Dependencies shows the unfinished work in frames, collapsed, and done prerequisites only for a selection", async ({ page }) => {
  await page.goto(`${url()}/#/graph`);
  const canvas = page.getByTestId("graph-canvas");
  await expect(canvas).toBeVisible();

  for (const frame of ["f-invoice-export", "f-invoice-documents", "none"]) {
    await expect(canvas.getByTestId(`graph-frame-${frame}`)).toBeVisible();
  }
  // A Feature whose stories are all done has no frame, and no done story is on the view.
  await expect(canvas.getByTestId("graph-frame-f-accounts")).toHaveCount(0);
  for (const story of [S.progress, S.blocked, S.chainEnd, S.draft, S.ready, S.review]) {
    await expect(canvas.getByTestId(`graph-story-${story}`)).toBeVisible();
  }
  await expect(canvas.getByTestId(`graph-story-${S.done}`)).toHaveCount(0);
  await expect(canvas.getByTestId(`graph-story-${S.cancelled}`)).toHaveCount(0);
  await expect(page.getByTestId("graph-done-strip")).toHaveCount(0);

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

  // "No Feature" is the last frame: below the others and flush left.
  const box = async (id: string) => {
    const b = await canvas.getByTestId(`graph-frame-${id}`).boundingBox();
    if (!b) throw new Error(`no frame ${id}`);
    return b;
  };
  await page.waitForTimeout(500);
  const none = await box("none");
  const others = [await box("f-invoice-export"), await box("f-invoice-documents")];
  for (const o of others) expect(none.y).toBeGreaterThanOrEqual(o.y + o.height - 2);
  expect(none.x).toBeLessThanOrEqual(Math.min(...others.map((o) => o.x)) + 2);
  await shot(page, "dependencies");

  await page.getByTestId("graph-expand-all").click();
  for (const task of ["t1", "t2", "t3", "t4", "t5"]) {
    await expect(canvas.getByTestId(`graph-task-${S.progress}-${task}`)).toBeVisible();
  }
  await shot(page, "dependencies-expanded");
  await page.getByTestId("graph-collapse-all").click();

  // Selecting a story shows the done stories it depends on; clearing the selection takes them away.
  await canvas.getByTestId(`graph-story-${S.progress}`).click();
  await expect(page).toHaveURL(/sel=/);
  await expect(canvas.getByTestId(`graph-story-${S.done}`)).toHaveAttribute("data-done", "true");
  await expect(canvas.getByTestId(`graph-edge-${S.done}-${S.progress}`)).toHaveCount(1);
  await expect(page.getByTestId("graph-detail")).toBeVisible();
  await shot(page, "dependencies-selected");
  await page.getByRole("button", { name: "Clear the selection" }).click();
  await expect(canvas.getByTestId(`graph-story-${S.done}`)).toHaveCount(0);
  await expect(canvas.getByTestId(`graph-edge-${S.done}-${S.progress}`)).toHaveCount(0);

  // By state: lanes from top to bottom, all starting at the same left edge.
  await page.getByTestId("graph-group").getByRole("button", { name: "State" }).click();
  await expect(page).toHaveURL(/group=state/);
  // The graph glides to its new fit for 200ms; measure once it has settled.
  await page.waitForTimeout(500);
  const lanes = [];
  for (const lane of ["active", "ready", "blocked", "draft"]) {
    await expect(canvas.getByTestId(`graph-frame-${lane}`)).toBeVisible();
    lanes.push(await box(lane));
  }
  await expect(canvas.getByTestId("graph-frame-done")).toHaveCount(0);
  await expect(canvas.getByTestId("graph-frame-f-invoice-export")).toHaveCount(0);
  for (let i = 0; i < lanes.length; i++) {
    expect(Math.abs((lanes[i]?.x ?? 0) - (lanes[0]?.x ?? 0))).toBeLessThanOrEqual(2);
    if (i > 0) expect(lanes[i]?.y ?? 0).toBeGreaterThanOrEqual((lanes[i - 1]?.y ?? 0) + (lanes[i - 1]?.height ?? 0) - 2);
  }
  await shot(page, "dependencies-state");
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

  // A done prerequisite of the selection opens the story.
  await page.getByTestId(`graph-story-${S.progress}`).click();
  await page.getByTestId(`graph-story-${S.done}`).click();
  await expect(page.getByTestId("story-panel")).toBeVisible();
  await page.getByTestId("story-panel-close").click();
  await expect(page.getByTestId("story-panel")).toHaveCount(0);
  await page.getByRole("button", { name: "Clear the selection" }).click();
  await expect(page.getByTestId(`graph-story-${S.done}`)).toHaveCount(0);

  // Zoom and Fit.
  const fitted = await view(page);
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect.poll(() => view(page)).not.toBe(fitted);
  await page.getByRole("button", { name: "Zoom out" }).click();
  await page.getByRole("button", { name: "Fit" }).click();
  await expect.poll(() => view(page)).toBe(fitted);
});
