import { expect, test } from "@playwright/test";
import { S, screenshots, url } from "./support.ts";

const columns = ["draft", "ready", "in_progress", "in_review", "done"];

test("Backlog shows the five columns with every non-cancelled story in its column", async ({ page }) => {
  await page.goto(`${url()}/#/backlog`);
  for (const c of columns) await expect(page.getByTestId(`backlog-column-${c}`)).toBeVisible();

  const placement: [string, string][] = [
    [S.draft, "draft"],
    [S.ready, "ready"],
    [S.blocked, "ready"],
    [S.chainEnd, "ready"],
    [S.progress, "in_progress"],
    [S.review, "in_review"],
    [S.done, "done"],
  ];
  for (const [story, column] of placement) {
    await expect(page.getByTestId(`backlog-column-${column}`).getByTestId(`story-card-${story}`)).toBeVisible();
  }
  await expect(page.getByTestId(`story-card-${S.cancelled}`)).toHaveCount(0);

  const blocked = page.getByTestId(`story-card-${S.blocked}`);
  await expect(blocked).toContainText(`Blocked by ${S.progress}`);
  await expect(page.getByTestId(`story-card-${S.ready}`)).not.toContainText("Blocked by");
  await expect(page.getByTestId(`story-card-${S.progress}`)).toContainText("kevin@acme.com");
  await expect(page.getByTestId(`story-card-${S.progress}`)).toContainText("Inactive: ana@acme.com");

  await page.screenshot({ path: `${screenshots}/backlog.png`, fullPage: true });
});
