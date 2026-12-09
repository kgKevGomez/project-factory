import { expect, test } from "bun:test";
import { formatRoute, parseHash } from "./route.ts";

test("parses every route and defaults to the backlog", () => {
  expect(parseHash("")).toEqual({ view: "backlog", query: {} });
  expect(parseHash("#/")).toEqual({ view: "backlog", query: {} });
  expect(parseHash("#/nonsense")).toEqual({ view: "backlog", query: {} });
  expect(parseHash("#/graph")).toEqual({ view: "graph", query: {} });
  expect(parseHash("#/active")).toEqual({ view: "active", query: {} });
  expect(parseHash("#/story/s-7f3a")).toEqual({ view: "story", id: "s-7f3a", task: null, query: {} });
  expect(parseHash("#/story/s-7f3a/t2")).toEqual({ view: "story", id: "s-7f3a", task: "t2", query: {} });
  expect(parseHash("#/story")).toEqual({ view: "backlog", query: {} });
});

test("parses the query and drops empty values", () => {
  expect(parseHash("#/backlog?text=csv+export&status=ready&driver=")).toEqual({ view: "backlog", query: { text: "csv export", status: "ready" } });
});

test("serialising and parsing round-trip", () => {
  const routes = [
    { view: "backlog", query: { text: "a&b = c", inactive: "1" } },
    { view: "graph", query: { sel: "s-5e05/t2", done: "1" } },
    { view: "story", id: "s-7f3a", task: "t1", query: {} },
    { view: "active", query: {} },
  ] as const;
  for (const r of routes) expect(parseHash(formatRoute(r))).toEqual(r);
  expect(formatRoute({ view: "story", id: "s-7f3a", task: null, query: {} })).toBe("#/story/s-7f3a");
  expect(formatRoute({ view: "story", id: "s-7f3a", task: "t1", query: {} })).toBe("#/story/s-7f3a/t1");
  expect(formatRoute({ view: "backlog", query: { text: "" } })).toBe("#/backlog");
});
