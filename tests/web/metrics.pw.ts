import { expect, test } from "@playwright/test";
import { shot, url } from "./support.ts";

test("Sessions and usage shows headline numbers, findings, tokens by agent and a sortable sessions table", async ({ page }) => {
  await page.goto(`${url()}/#/metrics`);
  await expect(page.getByTestId("nav-metrics")).toBeVisible();

  await expect(page.getByTestId("headline-stats")).toBeVisible();
  await expect(page.getByTestId("stat-tokens")).toBeVisible();
  await expect(page.getByTestId("stat-sessions")).toBeVisible();
  await expect(page.getByTestId("findings")).toBeVisible();

  const byAgent = page.getByTestId("tokens-by-agent");
  await expect(byAgent).toContainText("claude-sonnet-5-5");
  await expect(byAgent).toContainText("claude-opus-5-5");

  const table = page.getByTestId("sessions-table");
  await expect(table).toBeVisible();
  expect(await table.locator('[data-testid^="session-row-"]').count()).toBeGreaterThanOrEqual(2);

  await page.getByTestId("sort-tokens").getByRole("button").click();
  await expect(page).toHaveURL(/sort=tokens/);

  await shot(page, "metrics");
});
