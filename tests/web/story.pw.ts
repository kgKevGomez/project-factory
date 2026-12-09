import { expect, test } from "@playwright/test";
import { S, shot, url } from "./support.ts";

test("Story shows status, checklists, acceptance criteria with evidence, tasks, sessions and the task panel", async ({ page }) => {
  await page.goto(`${url()}/#/story/${S.progress}`);
  await expect(page.getByTestId("story-view")).toBeVisible();
  await expect(page.getByTestId("story-status")).toHaveText(/in progress/i);
  await expect(page.getByTestId("story-feature")).toHaveText("Invoice export");
  await expect(page.getByTestId("dor-checklist")).toContainText("At least one acceptance criterion");
  await expect(page.getByTestId("dod-checklist")).toContainText("Every task is closed");

  const ac1 = page.getByTestId("ac-ac-1");
  await expect(ac1).toHaveAttribute("data-state", "verified");
  await expect(page.getByTestId("ac-ac-2")).toHaveAttribute("data-state", "none");
  await expect(page.getByTestId("ac-ac-4")).toHaveAttribute("data-state", "reported");
  await expect(page.getByTestId("ac-ac-3")).toBeVisible();

  const toggle = ac1.getByRole("button", { name: /evidence for ac-1/ });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await expect(ac1).toContainText("Agent completion report");
  await expect(ac1).toContainText("returns all 214 fixture invoices");
  await expect(ac1).toContainText("Verified evidence");
  await expect(ac1).toContainText("CI passed on the merged commit");

  await shot(page, "story");

  await page.getByTestId("tab-tasks").click();
  for (const t of ["t1", "t2", "t3", "t4", "t5", "t6"]) await expect(page.getByTestId(`task-row-${t}`)).toBeVisible();

  await page.getByTestId("tab-sessions").click();
  await expect(page.getByText("claude-opus-5-5").first()).toBeVisible();

  await page.goto(`${url()}/#/story/${S.progress}/t2`);
  const panel = page.getByTestId("task-panel");
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("Currency formatting");
  await expect(page.getByTestId("story-view")).toBeVisible();

  await page.goto(`${url()}/#/backlog?story=${S.progress}`);
  const drawer = page.getByTestId("story-panel");
  await expect(drawer).toBeVisible();
  await expect(drawer.getByTestId("story-view")).toBeVisible();
  await shot(page, "story-panel");
});
