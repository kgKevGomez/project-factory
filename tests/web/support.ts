import { resolve } from "node:path";
import { expect, type Page } from "@playwright/test";

const screenshots = resolve(import.meta.dirname, "..", "..", "docs", "screenshots");

/** A screenshot for docs/screenshots, taken once everything has loaded and with animations at their end state. */
export async function shot(page: Page, name: string, fullPage = true): Promise<void> {
  await expect(page.getByText("Loading...")).toHaveCount(0);
  // The sidebar and top bar stick to the window, so a full-page picture is taken from the top of the page.
  if (fullPage) await page.evaluate("window.scrollTo(0, 0)");
  await page.screenshot({ path: `${screenshots}/${name}.png`, fullPage, animations: "disabled" });
}

export const url = (): string => {
  const u = process.env.PF_WEB_URL;
  if (!u) throw new Error("PF_WEB_URL is not set: global setup did not run");
  return u;
};

export const sample = (): { remote: string; prStates: string } => JSON.parse(process.env.PF_WEB_SAMPLE ?? "{}");
export const workDir = (): string => process.env.PF_WEB_DIR ?? "";

export const S = {
  done: "s-1a01",
  progress: "s-2b02",
  blocked: "s-3c03",
  chainEnd: "s-4d04",
  draft: "s-5e05",
  ready: "s-6f06",
  review: "s-7a07",
  cancelled: "s-8b08",
  doneEarlier: "s-0a0a",
  draftNoAcs: "s-9c09",
} as const;
