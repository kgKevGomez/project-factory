import { expect, test } from "bun:test";
import { buildSample } from "../sample/index.ts";
import { paletteItems, searchItems } from "./palette.ts";
import { parseHash } from "./route.ts";

const bundle = buildSample(new Date("2026-12-09T12:00:00Z"));
const items = paletteItems(bundle.project, bundle.discovery, parseHash("#/graph?sel=s-5e05"));

test("with no query the palette offers the views and the stories under way", () => {
  const shown = searchItems(items, "  ");
  expect(shown.slice(0, 6).map((i) => i.label)).toEqual(["Overview", "Board", "Backlog", "Dependency graph", "Sessions and usage", "Discovery"]);
  expect(shown.slice(6).map((i) => i.id)).toEqual(["s-5e05", "s-6f06", "s-8d08"]);
});

test("an ID prefix finds the story first, then its tasks", () => {
  const found = searchItems(items, "s-6f06");
  expect(found[0]?.key).toBe("story:s-6f06");
  expect(found.slice(1).every((i) => i.group === "Tasks" && i.id?.startsWith("s-6f06/"))).toBe(true);
});

test("every word must match, in any order and any case", () => {
  expect(searchItems(items, "Page STATEMENT").map((i) => i.key)).toContain("story:s-8d08");
  expect(searchItems(items, "statement zebra")).toEqual([]);
});

test("stories and tasks open in the side panel over the current view; drivers filter the stories", () => {
  const task = items.find((i) => i.key === "task:s-6f06/t3");
  expect(task?.href).toBe("#/graph?sel=s-5e05&story=s-6f06&task=t3");
  expect(items.find((i) => i.key === "driver:ana@acme.com")?.href).toBe("#/board?driver=ana%40acme.com");
});

test("Features come after the stories and open the dependency graph grouped by Feature", () => {
  const feature = bundle.project.features[0];
  if (!feature) throw new Error("the sample has no Feature");
  const item = items.find((i) => i.key === `feature:${feature.id}`);
  expect(item?.group).toBe("Features");
  expect(item?.label).toBe(feature.title);
  expect(item?.href).toBe(`#/graph?group=feature&sel=${feature.id}`);
  expect(items.findIndex((i) => i.group === "Features")).toBeGreaterThan(items.findLastIndex((i) => i.group === "Stories"));
  expect(items.findIndex((i) => i.group === "Features")).toBeLessThan(items.findIndex((i) => i.group === "Tasks"));
});

test("discovery records are found once the file is loaded", () => {
  const first = bundle.discovery.records[0];
  if (!first) throw new Error("the sample has no discovery record");
  expect(searchItems(items, first.id)[0]?.href).toBe(`#/discovery?sel=${first.id}`);
  expect(paletteItems(bundle.project, null, parseHash("#/overview")).some((i) => i.group === "Discovery")).toBe(false);
});
