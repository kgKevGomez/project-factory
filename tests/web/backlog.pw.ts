import { expect, test } from "@playwright/test";
import { S, shot, url } from "./support.ts";

const columns = ["draft", "ready", "blocked", "in_progress", "in_review", "done"];

test("Stories board shows the six columns with every non-cancelled story in its column", async ({ page }) => {
  await page.goto(`${url()}/#/backlog`);
  for (const c of columns) await expect(page.getByTestId(`backlog-column-${c}`)).toBeVisible();

  const placement: [string, string][] = [
    [S.draft, "draft"],
    [S.ready, "ready"],
    [S.blocked, "blocked"],
    [S.chainEnd, "blocked"],
    [S.progress, "in_progress"],
    [S.review, "in_review"],
    [S.done, "done"],
  ];
  for (const [story, column] of placement) {
    await expect(page.getByTestId(`backlog-column-${column}`).getByTestId(`story-card-${story}`)).toBeVisible();
  }
  await expect(page.getByTestId(`story-card-${S.cancelled}`)).toHaveCount(0);

  await expect(page.getByTestId(`story-card-${S.blocked}`)).toContainText(`Blocked by ${S.progress}`);
  await expect(page.getByTestId(`story-card-${S.ready}`)).not.toContainText("Blocked by");
  await expect(page.getByTestId(`story-card-${S.progress}`)).toContainText("kevin@acme.com");
  await expect(page.getByTestId(`story-card-${S.progress}`)).toContainText("Inactive: ana@acme.com");

  await shot(page, "backlog");
});

test("Stories search narrows the board and the Filter menu adds a removable filter", async ({ page }) => {
  await page.goto(`${url()}/#/backlog`);
  await page.getByTestId("stories-search").fill(S.progress);
  await expect(page.getByTestId(`story-card-${S.progress}`)).toBeVisible();
  await expect(page.getByTestId(`story-card-${S.done}`)).toHaveCount(0);
  await page.getByTestId("stories-search").fill("");
  await expect(page.getByTestId(`story-card-${S.done}`)).toBeVisible();

  await page.getByTestId("filter-button").click();
  await page.getByRole("menuitem", { name: "Driver" }).click();
  await page.getByRole("menuitemradio", { name: "ana@acme.com" }).click();
  await expect(page.getByTestId("filter-chip-driver")).toContainText("Driver: ana@acme.com");
  await expect(page.getByTestId(`story-card-${S.progress}`)).toBeVisible();
  await expect(page.getByTestId(`story-card-${S.done}`)).toHaveCount(0);
  await page.getByRole("button", { name: /Remove filter/ }).click();
  await expect(page.getByTestId(`story-card-${S.done}`)).toBeVisible();
});

test("Stories table has a row per story", async ({ page }) => {
  await page.goto(`${url()}/#/backlog?view=table`);
  const table = page.getByTestId("stories-table");
  await expect(table).toBeVisible();
  for (const id of [S.done, S.progress, S.blocked, S.chainEnd, S.draft, S.ready, S.review]) {
    await expect(page.getByTestId(`story-row-${id}`)).toBeVisible();
  }
  await expect(page.getByTestId(`story-row-${S.cancelled}`)).toHaveCount(0);
  await shot(page, "backlog-table");
});

test("Stories can be grouped and filtered by Feature", async ({ page }) => {
  await page.goto(`${url()}/#/backlog?group=feature`);
  const invoiceExport = page.getByTestId("backlog-column-f-invoice-export");
  await expect(invoiceExport).toContainText("Invoice export");
  for (const id of [S.progress, S.blocked, S.chainEnd]) await expect(invoiceExport.getByTestId(`story-card-${id}`)).toBeVisible();
  await expect(invoiceExport.locator("[data-testid^='story-card-']")).toHaveCount(3);
  await expect(page.getByTestId("backlog-column-none").getByTestId(`story-card-${S.draft}`)).toBeVisible();
  await shot(page, "backlog-features");

  await page.goto(`${url()}/#/backlog?feature=f-invoice-documents`);
  await expect(page.getByTestId("filter-chip-feature")).toContainText("Feature: Invoice documents");
  await expect(page.locator("[data-testid^='story-card-']")).toHaveCount(2);
  await expect(page.getByTestId(`story-card-${S.review}`)).toBeVisible();
  await expect(page.getByTestId(`story-card-${S.ready}`)).toBeVisible();
});
