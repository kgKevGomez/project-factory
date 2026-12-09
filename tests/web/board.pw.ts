import { expect, test, type Page } from "@playwright/test";
import { S, shot, url } from "./support.ts";

const cards = (page: Page) => page.locator("[data-testid^='story-card-']");
const card = (page: Page, id: string) => page.getByTestId(`story-card-${id}`);
const column = (page: Page, key: string) => page.getByTestId(`board-column-${key}`);

/** Picks one value in the Filter menu. */
async function pick(page: Page, kind: string, value: string): Promise<void> {
  await page.getByTestId("filter-button").click();
  await page.getByRole("menuitem", { name: kind }).click();
  await page.getByRole("menuitemradio", { name: value }).click();
  await expect(page.getByTestId("filter-menu")).toHaveCount(0);
}

test("the Board holds stories from Ready to Done, with Done collapsed until asked for", async ({ page }) => {
  await page.goto(`${url()}/#/board`);
  await expect(page.getByTestId("view-title")).toHaveText("Board");
  await expect(page.getByTestId("nav-board")).toContainText("3");

  const placement: [string, string][] = [
    [S.ready, "ready"],
    [S.progress, "in_progress"],
    [S.review, "in_review"],
  ];
  for (const [story, key] of placement) await expect(column(page, key).getByTestId(`story-card-${story}`)).toBeVisible();
  // Drafts and blocked stories are in the Backlog, cancelled ones nowhere.
  for (const id of [S.draft, S.draftNoAcs, S.blocked, S.chainEnd, S.cancelled]) await expect(card(page, id)).toHaveCount(0);
  for (const key of ["draft", "blocked"]) await expect(column(page, key)).toHaveCount(0);
  await expect(page.getByTestId("stories-count")).toHaveText("4 of 4 stories");

  await expect(card(page, S.progress)).toContainText("kevin@acme.com");
  await expect(card(page, S.progress)).toContainText("Inactive: ana@acme.com");
  await expect(card(page, S.progress)).toContainText("2 of 6 tasks closed, 1 ready to start");

  // Done is a slim rail with its count; opening it shows the cards and the address remembers it.
  const done = column(page, "done");
  await expect(done).toHaveAttribute("data-collapsed", "true");
  await expect(done).toContainText("1");
  await expect(card(page, S.done)).toHaveCount(0);
  await shot(page, "board");

  await done.click();
  await expect(page).toHaveURL(/done=1/);
  await expect(column(page, "done")).toHaveAttribute("data-collapsed", "false");
  await expect(column(page, "done").getByTestId(`story-card-${S.done}`)).toBeVisible();
  await shot(page, "board-done");
  await page.getByTestId("done-collapse").click();
  await expect(page).not.toHaveURL(/done=1/);
  await expect(card(page, S.done)).toHaveCount(0);

  await card(page, S.review).click();
  await expect(page.getByTestId("story-panel")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`#/board\\?story=${S.review}`));
});

test("every filter of the Board changes what is shown and can be removed", async ({ page }) => {
  await page.goto(`${url()}/#/board`);
  await expect(cards(page)).toHaveCount(3);

  const search = page.getByTestId("stories-search");
  await search.fill(S.progress);
  await expect(cards(page)).toHaveCount(1);
  await expect(card(page, S.progress)).toBeVisible();
  await expect(page.getByTestId("stories-count")).toHaveText("1 of 4 stories");
  await search.fill("no story is called this");
  await expect(page.getByTestId("stories-empty")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(search).toHaveValue("");
  await expect(cards(page)).toHaveCount(3);

  // The Status filter offers what the Board holds; drafts and blocked stories are not on offer.
  await page.getByTestId("filter-button").click();
  await page.getByRole("menuitem", { name: "Status" }).click();
  await expect(page.getByRole("menuitemradio")).toHaveText(["Ready", "In progress", "In review", "Done", "Cancelled"]);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("filter-menu")).toHaveCount(0);

  const one: [kind: string, value: string, chip: string, shown: string[]][] = [
    ["Status", "In review", "status", [S.review]],
    ["Feature", "Invoice documents", "feature", [S.ready, S.review]],
    ["Repo", "web", "repo", [S.progress, S.review]],
    ["Impacted area", "database-schema", "area", [S.progress, S.ready]],
    ["Driver", "ana@acme.com", "driver", [S.progress]],
    ["Priority", "P3", "priority", [S.ready]],
  ];
  for (const [kind, value, chip, shown] of one) {
    await pick(page, kind, value);
    await expect(page.getByTestId(`filter-chip-${chip}`)).toContainText(`${kind}: ${value}`);
    await expect(cards(page)).toHaveCount(shown.length);
    for (const id of shown) await expect(card(page, id)).toBeVisible();
    await page.getByTestId(`filter-chip-${chip}`).getByRole("button").click();
    await expect(page.getByTestId(`filter-chip-${chip}`)).toHaveCount(0);
    await expect(cards(page)).toHaveCount(3);
  }

  // Asking for done stories opens the Done column; asking for cancelled ones adds their column.
  await pick(page, "Status", "Done");
  await expect(column(page, "done").getByTestId(`story-card-${S.done}`)).toBeVisible();
  await expect(page.getByTestId("done-collapse")).toHaveCount(0);
  await pick(page, "Status", "Cancelled");
  await expect(column(page, "cancelled").getByTestId(`story-card-${S.cancelled}`)).toBeVisible();
  await page.getByTestId("clear-filters").click();
  await expect(column(page, "cancelled")).toHaveCount(0);

  for (const [flag, shown] of [["Has an inactive assignment", [S.progress]], ["Has unverified acceptance criteria", [S.progress, S.ready, S.review]]] as const) {
    await page.getByTestId("filter-button").click();
    await page.getByRole("menuitemcheckbox", { name: flag }).click();
    await expect(cards(page)).toHaveCount(shown.length);
    for (const id of shown) await expect(card(page, id)).toBeVisible();
    await page.getByTestId("clear-filters").click();
    await expect(page.getByTestId("clear-filters")).toHaveCount(0);
  }

  // Two filters at once, then Clear.
  await pick(page, "Feature", "Invoice documents");
  await pick(page, "Repo", "web");
  await expect(cards(page)).toHaveCount(1);
  await expect(card(page, S.review)).toBeVisible();
  await page.getByTestId("clear-filters").click();
  await expect(cards(page)).toHaveCount(3);
});

test("every grouping of the Board regroups the stories, each card saying its status", async ({ page }) => {
  await page.goto(`${url()}/#/board`);
  const groupBy = page.getByTestId("group-by");
  await expect(card(page, S.review)).not.toContainText("In review");

  await groupBy.selectOption("feature");
  await expect(page).toHaveURL(/group=feature/);
  await expect(column(page, "ready")).toHaveCount(0);
  await expect(column(page, "f-invoice-export")).toContainText("Invoice export");
  await expect(column(page, "f-invoice-export").locator("[data-testid^='story-card-']")).toHaveCount(1);
  await expect(column(page, "f-invoice-documents").locator("[data-testid^='story-card-']")).toHaveCount(2);
  await expect(card(page, S.review)).toContainText("In review");
  // A Feature whose stories are all done shows them only when asked.
  await expect(column(page, "f-accounts").locator("[data-testid^='story-card-']")).toHaveCount(0);
  await shot(page, "board-features");
  await page.getByTestId("done-toggle-f-accounts").click();
  await expect(column(page, "f-accounts").getByTestId(`story-card-${S.done}`)).toBeVisible();
  await page.getByTestId("done-toggle-f-accounts").click();
  await expect(card(page, S.done)).toHaveCount(0);

  await groupBy.selectOption("priority");
  await expect(column(page, "f-invoice-export")).toHaveCount(0);
  await expect(column(page, "P1").getByTestId(`story-card-${S.progress}`)).toBeVisible();
  await expect(column(page, "P3").getByTestId(`story-card-${S.ready}`)).toBeVisible();

  await groupBy.selectOption("repo");
  await expect(column(page, "P1")).toHaveCount(0);
  await expect(column(page, "web").getByTestId(`story-card-${S.review}`)).toBeVisible();
  await expect(column(page, "api").getByTestId(`story-card-${S.ready}`)).toBeVisible();

  await groupBy.selectOption("driver");
  await expect(column(page, "web")).toHaveCount(0);
  await expect(column(page, "No assignment").getByTestId(`story-card-${S.ready}`)).toBeVisible();
  await expect(column(page, "No assignment").getByTestId(`story-card-${S.progress}`)).toHaveCount(0);
  await expect(card(page, S.progress)).toBeVisible();

  await groupBy.selectOption("status");
  await expect(page).not.toHaveURL(/group=/);
  await expect(column(page, "in_review").getByTestId(`story-card-${S.review}`)).toBeVisible();
});
