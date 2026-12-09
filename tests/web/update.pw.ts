import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { S, sample, url, workDir } from "./support.ts";

const root = resolve(import.meta.dirname, "..", "..");

test("a new assignment on the remote appears on the Active view without a reload", async ({ page }) => {
  await page.goto(`${url()}/#/active`);
  await expect(page.getByTestId(`active-assignment-${S.progress}-t2`)).toBeVisible();
  const target = page.getByTestId(`active-assignment-${S.progress}-t4`);
  await expect(target).toHaveCount(0);
  await page.evaluate(() => {
    (globalThis as unknown as { __marker: string }).__marker = "still here";
  });

  execFileSync("bun", [join(root, "tests", "web", "start-assignment.ts"), sample().remote, join(workDir(), "lee-cache"), S.progress, "t4", "lee@acme.com"], {
    cwd: root,
    encoding: "utf8",
  });

  await expect(target).toBeVisible({ timeout: 10_000 });
  await expect(target).toContainText("lee@acme.com");
  expect(await page.evaluate(() => (globalThis as unknown as { __marker?: string }).__marker)).toBe("still here");
});
