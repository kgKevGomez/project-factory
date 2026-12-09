import { expect, test } from "@playwright/test";
import { S, shot, url } from "./support.ts";

test("Discovery lists the records, opens one and shows the open questions", async ({ page }) => {
  await page.goto(`${url()}/#/discovery`);
  await expect(page.getByTestId("nav-discovery")).toBeVisible();

  const list = page.getByTestId("discovery-list");
  await expect(list).toContainText("Billing interview");
  await expect(list).toContainText("Export workshop");

  await list.getByText("Billing interview").click();
  await expect(page.getByTestId("discovery-detail")).toContainText("Billing interview");
  await expect(page).toHaveURL(/sel=/);

  const questions = page.getByTestId("open-questions");
  await expect(questions).toBeVisible();
  await expect(page.getByTestId(`open-questions-${S.ready}`).locator("li")).toHaveCount(2);

  await shot(page, "discovery");
});
