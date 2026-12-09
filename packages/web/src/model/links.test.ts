import { expect, test } from "bun:test";
import { buildSample } from "../sample/index.ts";
import { commitUrl, repoBaseUrl } from "./links.ts";

test("commits link through the pull requests recorded for the same repo", () => {
  const story = buildSample(new Date("2026-12-09T12:00:00Z")).stories["s-5e05"];
  if (!story) throw new Error("sample changed");
  expect(repoBaseUrl("https://github.com/acme/api/pull/41")).toBe("https://github.com/acme/api");
  expect(repoBaseUrl("https://example.com/x")).toBeNull();
  expect(commitUrl(story, "api", "4e7d8f4")).toBe("https://github.com/acme/api/commit/4e7d8f4");
  expect(commitUrl(story, "web", "4e7d8f4")).toBeNull();
});
