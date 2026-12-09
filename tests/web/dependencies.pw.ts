import { expect, test } from "@playwright/test";
import { S, shot, url } from "./support.ts";

test("Dependencies shows every story in frames by Feature, with tasks, and can group by state", async ({ page }) => {
  await page.goto(`${url()}/#/graph`);
  const canvas = page.getByTestId("graph-canvas");
  await expect(canvas).toBeVisible();

  for (const frame of ["f-accounts", "f-invoice-export", "f-invoice-documents", "none"]) {
    await expect(canvas.getByTestId(`graph-frame-${frame}`)).toBeVisible();
  }
  for (const story of [S.done, S.progress, S.blocked, S.chainEnd, S.draft, S.ready, S.review]) {
    await expect(canvas.getByTestId(`graph-story-${story}`)).toBeVisible();
  }
  await expect(canvas.getByTestId(`graph-story-${S.cancelled}`)).toHaveCount(0);

  // Stories that are not done start expanded: no click needed to see their tasks.
  for (const task of ["t1", "t2", "t3", "t4", "t5"]) {
    await expect(canvas.getByTestId(`graph-task-${S.progress}-${task}`)).toBeVisible();
  }
  for (const [from, to] of [
    [S.done, S.progress],
    [S.progress, S.blocked],
    [S.blocked, S.chainEnd],
  ] as const) {
    await expect(canvas.getByTestId(`graph-edge-${from}-${to}`)).toHaveCount(1);
  }
  await shot(page, "dependencies");

  await page.getByTestId("graph-group").getByRole("button", { name: "State" }).click();
  await expect(page).toHaveURL(/group=state/);
  await expect(canvas.getByTestId("graph-frame-active")).toBeVisible();
  await expect(canvas.getByTestId("graph-frame-blocked")).toBeVisible();
  await expect(canvas.getByTestId("graph-frame-f-accounts")).toHaveCount(0);
  await shot(page, "dependencies-state");

  await canvas.getByTestId(`graph-story-${S.blocked}`).click();
  await expect(page).toHaveURL(/sel=/);
  await expect(page.getByTestId("graph-detail")).toBeVisible();
  await shot(page, "dependencies-selected");
});
