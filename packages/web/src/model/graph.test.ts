import { expect, test } from "bun:test";
import { buildSample } from "../sample/index.ts";
import { blocksCount, buildGraph, chainEdgeKeys, closedTasks, criticalChain, relatedNodes, taskSegments, unconnectedStories, visibleStories } from "./graph.ts";
import { fitView, layoutGraph } from "./layout.ts";

const { project } = buildSample(new Date("2026-12-09T12:00:00Z"));

test("done stories nothing waits on, and cancelled stories, are hidden by default", () => {
  const shown = visibleStories(project.stories, false).map((s) => s.id).sort();
  expect(shown).not.toContain("s-9c09");
  expect(shown).not.toContain("s-ca0a");
  expect(shown).toContain("s-7a07");
  expect(visibleStories(project.stories, true).length).toBe(project.stories.length);
  const model = buildGraph(project, false);
  expect(model.hiddenDone).toBe(2);
  expect(buildGraph(project, true).hiddenDone).toBe(0);
});

test("nodes and edges: depends_on between stories, blocked_by between tasks", () => {
  const m = buildGraph(project, false);
  expect(m.stories.map((s) => s.id).sort()).toEqual(["s-3c03", "s-4d04", "s-5e05", "s-6f06", "s-7a07", "s-8d08", "s-d001", "s-fa0f"]);
  expect(m.storyEdges.map((e) => `${e.from}>${e.to}`).sort()).toEqual(["s-4d04>s-fa0f", "s-5e05>s-4d04", "s-7a07>s-5e05", "s-7a07>s-8d08", "s-8d08>s-fa0f"]);
  const s5 = m.stories.find((s) => s.id === "s-5e05");
  expect(s5?.tasks.map((t) => t.id)).toEqual(["s-5e05/t1", "s-5e05/t2", "s-5e05/t3", "s-5e05/t4", "s-5e05/t5"]);
  expect(s5?.taskEdges.map((e) => `${e.from}>${e.to}`)).toEqual(["s-5e05/t1>s-5e05/t2", "s-5e05/t2>s-5e05/t3", "s-5e05/t3>s-5e05/t5"]);
});

test("edges to hidden stories are dropped", () => {
  const withHidden = structuredClone(project);
  const hidden = withHidden.stories.find((s) => s.id === "s-9c09");
  const waiting = withHidden.stories.find((s) => s.id === "s-ca0a");
  if (!hidden || !waiting) throw new Error("sample changed");
  waiting.depends_on = ["s-9c09"];
  const m = buildGraph(withHidden, false);
  expect(m.storyEdges.some((e) => e.from === "s-9c09" || e.to === "s-ca0a")).toBe(false);
});

test("a story's upstream is everything it waits on, its downstream everything waiting on it", () => {
  const m = buildGraph(project, false);
  expect([...m.upstream("s-fa0f")].sort()).toEqual(["s-4d04", "s-5e05", "s-7a07", "s-8d08"]);
  expect([...m.downstream("s-7a07")].sort()).toEqual(["s-4d04", "s-5e05", "s-8d08", "s-fa0f"]);
  expect([...m.upstream("s-5e05")]).toEqual(["s-7a07"]);
  expect([...m.upstream("s-7a07")]).toEqual([]);
  expect([...m.downstream("s-fa0f")]).toEqual([]);
});

test("a task also waits on what its story waits on, and what waits on its story waits on it", () => {
  const m = buildGraph(project, false);
  expect([...m.upstream("s-5e05/t3")].sort()).toEqual(["s-5e05/t1", "s-5e05/t2", "s-7a07"]);
  expect([...m.downstream("s-5e05/t2")].sort()).toEqual(["s-4d04", "s-5e05/t3", "s-5e05/t5", "s-fa0f"]);
  expect([...m.upstream("s-4d04/t2")].sort()).toEqual(["s-4d04/t1", "s-5e05", "s-7a07"]);
});

test("selecting a node lights it, what it waits on, what waits on it and its story", () => {
  const m = buildGraph(project, false);
  expect([...relatedNodes(m, "s-5e05/t3")].sort()).toEqual(["s-4d04", "s-5e05", "s-5e05/t1", "s-5e05/t2", "s-5e05/t3", "s-5e05/t5", "s-7a07", "s-fa0f"]);
  expect(relatedNodes(m, "s-d001")).toEqual(new Set(["s-d001"]));
});

test("a task in a story with no dependencies is unrelated to other stories", () => {
  const m = buildGraph(project, false);
  expect([...relatedNodes(m, "s-6f06/t3")].sort()).toEqual(["s-6f06", "s-6f06/t1", "s-6f06/t3"]);
});

test("the layered layout runs left to right and leaves unconnected stories out", () => {
  const m = buildGraph(project, false);
  const l = layoutGraph(m, new Set());
  const box = (id: string) => l.stories.get(id)?.box;
  const a = box("s-7a07");
  const b = box("s-5e05");
  const c = box("s-4d04");
  if (!a || !b || !c) throw new Error("missing layout");
  expect(a.x + a.w).toBeLessThan(b.x);
  expect(b.x + b.w).toBeLessThan(c.x);
  expect(l.stories.has("s-d001")).toBe(false);
  expect(l.stories.has("s-6f06")).toBe(false);
  expect(l.edges.length).toBe(m.storyEdges.length);
  expect(Number.isFinite(l.width) && Number.isFinite(l.height)).toBe(true);
});

test("an expanded story grows to hold its tasks, collapsed ones stay one box", () => {
  const m = buildGraph(project, false);
  const collapsed = layoutGraph(m, new Set());
  const open = layoutGraph(m, new Set(["s-5e05"]));
  expect(collapsed.stories.get("s-5e05")?.tasks).toBeNull();
  const sl = open.stories.get("s-5e05");
  if (!sl?.tasks) throw new Error("not expanded");
  expect(sl.box.h).toBeGreaterThan(collapsed.stories.get("s-5e05")?.box.h ?? 0);
  expect(open.stories.get("s-4d04")?.tasks).toBeNull();
  for (const t of sl.tasks.boxes.values()) {
    expect(t.x).toBeGreaterThanOrEqual(0);
    expect(t.x + t.w).toBeLessThanOrEqual(sl.box.w);
    expect(t.y + t.h).toBeLessThanOrEqual(sl.box.h);
  }
});

test("top to bottom layout stacks ranks vertically", () => {
  const l = layoutGraph(buildGraph(project, false), new Set(), "TB");
  const a = l.stories.get("s-7a07")?.box;
  const b = l.stories.get("s-5e05")?.box;
  if (!a || !b) throw new Error("missing layout");
  expect(a.y + a.h).toBeLessThan(b.y);
});

test("stories with no dependency either way are unconnected", () => {
  const ids = unconnectedStories(buildGraph(project, false)).map((s) => s.id).sort();
  expect(ids).toEqual(["s-3c03", "s-6f06", "s-d001"]);
});

test("blocksCount counts unfinished stories that wait on a story, transitively", () => {
  const m = buildGraph(project, false);
  expect(blocksCount(m, "s-7a07")).toBe(0);
  expect(blocksCount(m, "s-8d08")).toBe(1);
  expect(blocksCount(m, "s-5e05")).toBe(2);
  expect(blocksCount(m, "s-fa0f")).toBe(0);
  expect(blocksCount(buildGraph(project, true), "s-9c09")).toBe(0);
});

test("the critical chain is the longest run of unfinished stories", () => {
  const m = buildGraph(project, false);
  const chain = criticalChain(m);
  expect(chain).toEqual(["s-5e05", "s-4d04", "s-fa0f"]);
  expect([...chainEdgeKeys(chain)]).toEqual(["s-5e05>s-4d04", "s-4d04>s-fa0f"]);
  expect(criticalChain(buildGraph({ stories: project.stories.filter((s) => s.id === "s-d001") }, false))).toEqual([]);
});

test("a chain ends where the stories are finished", () => {
  const p = structuredClone(project);
  const s5 = p.stories.find((s) => s.id === "s-5e05");
  if (!s5) throw new Error("sample changed");
  s5.status = "done";
  expect(criticalChain(buildGraph(p, true))).toEqual(["s-4d04", "s-fa0f"]);
});

test("task segments and closed count follow the effective status", () => {
  const s5 = project.stories.find((s) => s.id === "s-5e05");
  if (!s5) throw new Error("sample changed");
  const now = Date.parse("2026-12-09T12:00:00Z");
  const segs = taskSegments(s5.tasks, now);
  expect(segs.reduce((n, x) => n + x.count, 0)).toBe(s5.tasks.length);
  expect(closedTasks(s5.tasks)).toBe(s5.tasks.filter((t) => t.status === "done" || t.status === "dropped").length);
});

test("fitView centres, never scales above 1 and never below the minimum", () => {
  expect(fitView(400, 200, { w: 1000, h: 600 }, 0.9, 24)).toEqual({ k: 1, x: 300, y: 200 });
  const small = fitView(2000, 300, { w: 1000, h: 600 }, 0.9, 24);
  expect(small.k).toBe(0.9);
  expect(small.x).toBe(24);
  expect(small.y).toBe(165);
  expect(fitView(1000, 600, { w: 1000, h: 600 }, 0.5, 24).k).toBeCloseTo(0.92, 2);
});
