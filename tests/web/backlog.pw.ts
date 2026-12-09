import { expect, test, type Page } from "@playwright/test";
import { S, shot, url } from "./support.ts";

const row = (page: Page, id: string) => page.getByTestId(`backlog-row-${id}`);
const rows = (page: Page) => page.locator("[data-testid^='backlog-row-']");
const section = (page: Page, status: string) => page.getByTestId(`backlog-section-${status}`);
const rowIds = (page: Page, status: string) =>
  section(page, status)
    .locator("[data-testid^='backlog-row-']")
    .evaluateAll((els) => els.map((e) => (e.getAttribute("data-testid") ?? "").replace("backlog-row-", "")));

test("the Backlog says what each draft still needs, what blocked stories wait on, and what can be picked up", async ({ page }) => {
  await page.goto(`${url()}/#/backlog`);
  await expect(page.getByTestId("view-title")).toHaveText("Backlog");
  await expect(page.getByTestId("nav-backlog")).toContainText("5");
  await expect(page.getByTestId("stories-count")).toHaveText("5 of 5 stories");

  // Drafts: the one that meets the Definition of Ready comes first and carries the line that has an agent mark it ready.
  await expect(section(page, "draft")).toContainText("1 of 2 meets the Definition of Ready");
  expect(await rowIds(page, "draft")).toEqual([S.draft, S.draftNoAcs]);
  await expect(row(page, S.draft)).toContainText("Meets the Definition of Ready");
  await expect(row(page, S.draft)).toContainText(`Mark story ${S.draft} as ready.`);
  await expect(row(page, S.draftNoAcs)).toContainText("At least one acceptance criterion");
  await expect(row(page, S.draftNoAcs)).toContainText("1 open question");
  await expect(row(page, S.draftNoAcs)).not.toContainText("Tell your agent");
  await expect(row(page, S.draftNoAcs)).toContainText("Once ready, blocked by");
  await expect(row(page, S.draftNoAcs).getByTestId(`ahead-${S.review}`)).toContainText("In review, 1 of 2 tasks closed");

  // Blocked: the one with the least work ahead first; the chain is named in the order it has to finish.
  expect(await rowIds(page, "blocked")).toEqual([S.blocked, S.chainEnd]);
  await expect(row(page, S.blocked)).toContainText("Blocked by");
  await expect(row(page, S.blocked).getByTestId(`ahead-${S.progress}`)).toContainText("In progress, 2 of 6 tasks closed");
  const chain = row(page, S.chainEnd).locator("[data-testid^='ahead-']");
  await expect(chain).toHaveCount(2);
  await expect(chain.nth(0)).toHaveAttribute("data-testid", `ahead-${S.progress}`);
  await expect(chain.nth(1)).toHaveAttribute("data-testid", `ahead-${S.blocked}`);
  await expect(row(page, S.chainEnd)).not.toContainText("this story");

  // Ready: the command that starts its first task.
  expect(await rowIds(page, "ready")).toEqual([S.ready]);
  await expect(row(page, S.ready)).toContainText("1 of 1 task ready to start");
  await expect(row(page, S.ready)).toContainText(`Tell your agent`);
  await expect(row(page, S.ready)).toContainText(`Work on task ${S.ready}/t1.`);
  await expect(row(page, S.ready)).not.toContainText("pf start");

  // Work that is under way, done or cancelled is not in the Backlog.
  for (const id of [S.progress, S.review, S.done, S.cancelled]) await expect(row(page, id)).toHaveCount(0);
  await shot(page, "backlog");
});

test("every control of the Backlog works: search, filters, copy, and the links to a story", async ({ page, context }) => {
  await page.goto(`${url()}/#/backlog`);
  await expect(rows(page)).toHaveCount(5);

  const search = page.getByTestId("stories-search");
  await search.fill("credit");
  await expect(rows(page)).toHaveCount(1);
  await expect(row(page, S.draftNoAcs)).toBeVisible();
  await expect(page.getByTestId("stories-count")).toHaveText("1 of 5 stories");
  await expect(section(page, "blocked")).toContainText("No blocked story matches these filters.");
  await search.fill("no story is called this");
  await expect(page.getByTestId("stories-empty")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(rows(page)).toHaveCount(5);

  // The sections are the statuses, so the Filter menu has no Status entry.
  await page.getByTestId("filter-button").click();
  await expect(page.getByRole("menuitem", { name: "Feature" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Status" })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Feature" }).click();
  await page.getByRole("menuitemradio", { name: "Invoice export" }).click();
  await expect(page.getByTestId("filter-chip-feature")).toContainText("Feature: Invoice export");
  expect(await rowIds(page, "blocked")).toEqual([S.blocked, S.chainEnd]);
  await expect(rows(page)).toHaveCount(2);
  // Work ahead is still named when the filter hides it or it is not in the Backlog at all.
  await expect(row(page, S.blocked).getByTestId(`ahead-${S.progress}`)).toBeVisible();
  await page.getByTestId("filter-chip-feature").getByRole("button").click();
  await expect(rows(page)).toHaveCount(5);

  await page.getByTestId("filter-button").click();
  await page.getByRole("menuitem", { name: "Priority" }).click();
  await page.getByRole("menuitemradio", { name: "P2" }).click();
  expect(await rowIds(page, "draft")).toEqual([S.draft]);
  await page.getByTestId("clear-filters").click();
  await expect(rows(page)).toHaveCount(5);

  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await row(page, S.draft).getByRole("button", { name: /Copy the line for the agent/ }).click();
  await expect(row(page, S.draft)).toContainText("copied");
  expect(await page.evaluate("navigator.clipboard.readText()")).toBe(`Mark story ${S.draft} as ready.`);
  await row(page, S.ready).getByRole("button", { name: /Copy the line for the agent/ }).click();
  await expect(row(page, S.ready)).toContainText("copied");
  expect(await page.evaluate("navigator.clipboard.readText()")).toBe(`Work on task ${S.ready}/t1.`);

  // A story ahead opens that story; a row's title opens its own.
  await row(page, S.chainEnd).getByTestId(`ahead-${S.blocked}`).click();
  await expect(page.getByTestId("story-panel")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`#/backlog\\?story=${S.blocked}`));
  await page.getByTestId("story-panel-close").click();
  await expect(page.getByTestId("story-panel")).toHaveCount(0);
  await row(page, S.draftNoAcs).getByRole("link", { name: "Credit notes" }).click();
  await expect(page.getByTestId("story-panel")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`#/backlog\\?story=${S.draftNoAcs}`));
});
