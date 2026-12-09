import { expect, test } from "bun:test";
import { closeStoryHref, formatRoute, panelOf, parseHash, storyHref, storyOf } from "./route.ts";

test("parses every route and defaults to the overview", () => {
  expect(parseHash("")).toEqual({ view: "overview", query: {} });
  expect(parseHash("#/")).toEqual({ view: "overview", query: {} });
  expect(parseHash("#/nonsense")).toEqual({ view: "overview", query: {} });
  expect(parseHash("#/backlog")).toEqual({ view: "backlog", query: {} });
  expect(parseHash("#/board")).toEqual({ view: "board", query: {} });
  expect(parseHash("#/graph")).toEqual({ view: "graph", query: {} });
  expect(parseHash("#/metrics")).toEqual({ view: "metrics", query: {} });
  expect(parseHash("#/discovery")).toEqual({ view: "discovery", query: {} });
  expect(parseHash("#/story/s-7f3a")).toEqual({ view: "story", id: "s-7f3a", task: null, query: {} });
  expect(parseHash("#/story/s-7f3a/t2")).toEqual({ view: "story", id: "s-7f3a", task: "t2", query: {} });
  expect(parseHash("#/story")).toEqual({ view: "overview", query: {} });
});

test("parses the query and drops empty values", () => {
  expect(parseHash("#/backlog?text=csv+export&status=ready&driver=")).toEqual({ view: "backlog", query: { text: "csv export", status: "ready" } });
});

test("serialising and parsing round-trip", () => {
  const routes = [
    { view: "backlog", query: { text: "a&b = c", inactive: "1" } },
    { view: "graph", query: { sel: "s-5e05/t2", done: "1" } },
    { view: "story", id: "s-7f3a", task: "t1", query: {} },
    { view: "overview", query: {} },
  ] as const;
  for (const r of routes) expect(parseHash(formatRoute(r))).toEqual(r);
  expect(formatRoute({ view: "story", id: "s-7f3a", task: null, query: {} })).toBe("#/story/s-7f3a");
  expect(formatRoute({ view: "story", id: "s-7f3a", task: "t1", query: {} })).toBe("#/story/s-7f3a/t1");
  expect(formatRoute({ view: "backlog", query: { text: "" } })).toBe("#/backlog");
});

test("a story link opens the side panel over the current view and keeps the view's query", () => {
  const backlog = parseHash("#/backlog?status=ready");
  const href = storyHref(backlog, "s-7f3a", "t2");
  const opened = parseHash(href);
  expect(opened).toEqual({ view: "backlog", query: { status: "ready", story: "s-7f3a", task: "t2" } });
  expect(panelOf(opened)).toEqual({ id: "s-7f3a", task: "t2" });
  expect(storyOf(opened)).toEqual({ id: "s-7f3a", task: "t2" });
  expect(closeStoryHref(opened)).toBe("#/backlog?status=ready");
});

test("the open tab survives a move within the story and is dropped for another story", () => {
  const open = parseHash("#/graph?sel=s-7f3a&story=s-7f3a&task=t1&tab=sessions");
  expect(parseHash(storyHref(open, "s-7f3a")).query).toEqual({ sel: "s-7f3a", story: "s-7f3a", tab: "sessions" });
  expect(parseHash(storyHref(open, "s-1a01")).query).toEqual({ sel: "s-7f3a", story: "s-1a01" });
});

test("on the story page a story link stays a page", () => {
  const page = parseHash("#/story/s-7f3a?tab=tasks");
  expect(panelOf(page)).toBeNull();
  expect(storyHref(page, "s-7f3a", "t3")).toBe("#/story/s-7f3a/t3?tab=tasks");
  expect(storyHref(page, "s-1a01")).toBe("#/story/s-1a01");
  expect(closeStoryHref(page)).toBe("#/board");
});
