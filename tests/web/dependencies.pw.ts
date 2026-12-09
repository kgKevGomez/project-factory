import { expect, test } from "@playwright/test";
import { S, screenshots, url } from "./support.ts";

test("Dependencies shows story and task nodes, including the dependency chain", async ({ page }) => {
  await page.goto(`${url()}/#/graph`);
  await expect(page.getByTestId("graph-canvas")).toBeVisible();

  for (const story of [S.progress, S.blocked, S.chainEnd, S.ready, S.review]) {
    await expect(page.getByTestId(`graph-story-${story}`)).toBeVisible();
  }
  for (const task of ["t1", "t2", "t3", "t4", "t5"]) {
    await expect(page.getByTestId(`graph-task-${S.progress}-${task}`)).toBeVisible();
  }
  await expect(page.getByTestId(`graph-task-${S.blocked}-t1`)).toBeVisible();
  await expect(page.getByTestId(`graph-task-${S.review}-t1`)).toBeVisible();

  await expect(page.getByTestId(`graph-edge-${S.progress}-${S.blocked}`)).toHaveCount(1);
  await expect(page.getByTestId(`graph-edge-${S.blocked}-${S.chainEnd}`)).toHaveCount(1);

  await page.screenshot({ path: `${screenshots}/dependencies.png`, fullPage: true });

  await page.getByTestId(`graph-story-${S.blocked}`).click();
  await expect(page).toHaveURL(/sel=/);
  await page.screenshot({ path: `${screenshots}/dependencies-selected.png`, fullPage: true });
});
