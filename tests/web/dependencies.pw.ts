import { expect, test } from "@playwright/test";
import { S, shot, url } from "./support.ts";

test("Dependencies draws the dependency chain and lists stories without dependencies aside", async ({ page }) => {
  await page.goto(`${url()}/#/graph`);
  const canvas = page.getByTestId("graph-canvas");
  await expect(canvas).toBeVisible();

  for (const story of [S.progress, S.blocked, S.chainEnd]) {
    await expect(canvas.getByTestId(`graph-story-${story}`)).toBeVisible();
  }
  const aside = page.getByTestId("graph-unconnected");
  for (const story of [S.ready, S.review]) {
    await expect(aside.getByTestId(`graph-story-${story}`)).toBeVisible();
    await expect(canvas.getByTestId(`graph-story-${story}`)).toHaveCount(0);
  }

  await expect(page.getByTestId(`graph-edge-${S.progress}-${S.blocked}`)).toHaveCount(1);
  await expect(page.getByTestId(`graph-edge-${S.blocked}-${S.chainEnd}`)).toHaveCount(1);

  await expect(page.getByTestId(`graph-task-${S.progress}-t1`)).toHaveCount(0);
  await page.getByTestId(`graph-expand-${S.progress}`).click();
  for (const task of ["t1", "t2", "t3", "t4", "t5"]) {
    await expect(page.getByTestId(`graph-task-${S.progress}-${task}`)).toBeVisible();
  }
  await expect(page).toHaveURL(/open=/);

  await shot(page, "dependencies");

  await page.getByTestId(`graph-story-${S.blocked}`).click();
  await expect(page).toHaveURL(/sel=/);
  await expect(page.getByTestId("graph-detail")).toBeVisible();
  await shot(page, "dependencies-selected");
});
