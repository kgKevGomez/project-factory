import { expect, test } from "@playwright/test";
import { S, shot, url } from "./support.ts";

test("the sidebar leads to every view and the overview is the landing page", async ({ page }) => {
  await page.goto(url());
  await expect(page.getByTestId("view-title")).toHaveText("Overview");
  await expect(page.getByTestId("attention-count")).toBeVisible();
  await expect(page.getByTestId("data-time")).toHaveAttribute("data-stale", "false");
  await expect(page.getByTestId("feed-status")).toHaveText("Live");

  const views: [string, string, RegExp][] = [
    ["nav-board", "Board", /#\/board/],
    ["nav-backlog", "Backlog", /#\/backlog/],
    ["nav-graph", "Dependency graph", /#\/graph/],
    ["nav-metrics", "Sessions and usage", /#\/metrics/],
    ["nav-discovery", "Discovery", /#\/discovery/],
    ["nav-overview", "Overview", /#\/overview/],
  ];
  for (const [nav, title, address] of views) {
    await page.getByTestId(nav).click();
    await expect(page).toHaveURL(address);
    await expect(page.getByTestId("view-title")).toHaveText(title);
    await expect(page.getByTestId(nav)).toHaveAttribute("aria-current", "page");
  }
});

test("the command palette opens a story in the side panel over the current view, and Escape closes it", async ({ page }) => {
  await page.goto(`${url()}/#/graph`);
  await expect(page.getByTestId("view-title")).toHaveText("Dependency graph");
  await page.keyboard.press("Control+k");
  await expect(page.getByTestId("palette")).toBeVisible();
  await page.getByTestId("palette-input").fill(S.ready);
  await expect(page.getByTestId(`palette-item-story:${S.ready}`)).toHaveAttribute("aria-selected", "true");
  await shot(page, "palette", false);
  await page.keyboard.press("Enter");

  await expect(page.getByTestId("palette")).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`#/graph\\?story=${S.ready}`));
  const panel = page.getByTestId("story-panel");
  await expect(panel.getByTestId("story-view")).toBeVisible();
  await expect(panel).toContainText("Configurable invoice number format");
  await expect(page.getByTestId("view-title")).toHaveText("Dependency graph");

  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(page).toHaveURL(/#\/graph$/);
});

test("the story panel opens as a page", async ({ page }) => {
  await page.goto(`${url()}/#/board?story=${S.progress}`);
  await page.getByTestId("story-open-page").click();
  await expect(page).toHaveURL(new RegExp(`#/story/${S.progress}`));
  await expect(page.getByTestId("story-panel")).toHaveCount(0);
  await expect(page.getByTestId("story-view")).toBeVisible();
});

test("the view is the driver's own by default, with the team view as the other choice; it and the theme are kept in the browser", async ({ page }) => {
  await page.goto(url());
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "Dark theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  // pf serve says who the driver of this machine is; their work is marked unless the team view is picked.
  const viewAs = page.getByTestId("view-as");
  await expect(viewAs).toHaveAttribute("data-view", "me");
  await expect(viewAs.getByRole("button")).toHaveText(["KEkevin@acme.com", "Team"]);
  await expect(viewAs.getByRole("button", { name: "kevin@acme.com" })).toHaveAttribute("aria-pressed", "true");
  const mine = page.getByTestId(`active-assignment-${S.progress}-t2`).locator(".avatar");
  await expect(mine).toHaveClass(/\bme\b/);
  await shot(page, "overview-dark");

  await viewAs.getByRole("button", { name: "Team" }).click();
  await expect(viewAs).toHaveAttribute("data-view", "team");
  await expect(mine).not.toHaveClass(/\bme\b/);

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByTestId("view-as")).toHaveAttribute("data-view", "team");
});
