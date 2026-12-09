import { expect, test } from "@playwright/test";
import { S, screenshots, url } from "./support.ts";

test("Active shows live and inactive assignments, the task in review and the activity feed", async ({ page }) => {
  await page.goto(`${url()}/#/active`);

  const live = page.getByTestId(`active-assignment-${S.progress}-t2`);
  await expect(live).toBeVisible();
  await expect(live).toContainText("kevin@acme.com");
  await expect(live).toContainText("claude-sonnet-5-5");
  await expect(live).toContainText("kevin-mbp");
  await expect(live).toContainText("invoices-api");

  const inactive = page.getByTestId(`inactive-assignment-${S.progress}-t3`);
  await expect(inactive).toBeVisible();
  await expect(inactive).toContainText("ana@acme.com");

  await expect(page.getByTestId(`active-assignment-${S.progress}-t3`)).toHaveCount(0);
  await expect(page.getByTestId(`review-task-${S.review}-t1`)).toBeVisible();

  const feed = page.getByTestId("activity-feed");
  await expect(feed).toBeVisible();
  await expect(feed).toContainText("s-2b02 create story");

  await page.screenshot({ path: `${screenshots}/active.png`, fullPage: true });
});
