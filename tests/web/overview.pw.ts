import { expect, test } from "@playwright/test";
import { S, shot, url } from "./support.ts";

test("Overview shows what needs a driver, who is working, what can start and recent activity", async ({ page }) => {
  await page.goto(`${url()}/#/overview`);

  const live = page.getByTestId(`active-assignment-${S.progress}-t2`);
  await expect(live).toBeVisible();
  await expect(live).toContainText("kevin@acme.com");
  await expect(live).toContainText("claude-sonnet-5-5");
  await expect(live).toContainText("kevin-mbp");
  await expect(live).toContainText("invoices-api");

  const attention = page.getByTestId("attention-list");
  await expect(attention).toBeVisible();
  const inactive = page.getByTestId(`inactive-assignment-${S.progress}-t3`);
  await expect(inactive).toBeVisible();
  await expect(inactive).toContainText("ana@acme.com");
  // The agent runs pf itself: the line to copy is what the driver tells the agent, not a command.
  await expect(inactive).toContainText("Tell your agent");
  await expect(inactive).toContainText("Take over task s-2b02/t3 and continue it. I am the driver and I ask for this take over.");
  await expect(attention).not.toContainText("pf start");
  await expect(page.getByTestId(`ready-task-${S.progress}-t4`)).toContainText("Work on task s-2b02/t4.");

  await expect(page.getByTestId(`active-assignment-${S.progress}-t3`)).toHaveCount(0);
  await expect(page.getByTestId(`review-task-${S.review}-t1`)).toBeVisible();

  const feed = page.getByTestId("activity-feed");
  await expect(feed).toBeVisible();
  await expect(feed).toContainText("s-2b02");

  await shot(page, "overview");
});
