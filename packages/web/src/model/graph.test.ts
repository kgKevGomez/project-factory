import { expect, test } from "bun:test";
import { buildSample } from "../sample/index.ts";
import { blocksCount, buildGraph, chainEdgeKeys, closedTasks, criticalChain, dueText, featureState, groupStories, openExceptions, openStories, relatedNodes, taskSegments, visibleStories } from "./graph.ts";

const { project } = buildSample(new Date("2026-12-09T12:00:00Z"));
const HIDE = { showDone: false, showCancelled: false };
const ALL = { showDone: true, showCancelled: true };

test("cancelled stories only show on request, done stories nothing unfinished waits on can be hidden", () => {
  const shown = visibleStories(project.stories, { showDone: true, showCancelled: false }).map((s) => s.id);
  expect(shown).toContain("s-9c09");
  expect(shown).not.toContain("s-ca0a");
  const hidden = visibleStories(project.stories, HIDE).map((s) => s.id);
  expect(hidden).not.toContain("s-9c09");
  expect(hidden).toContain("s-7a07");
  expect(visibleStories(project.stories, ALL).length).toBe(project.stories.length);
  expect(buildGraph(project, HIDE).hiddenDone).toBe(1);
  expect(buildGraph(project, HIDE).cancelled).toBe(1);
  expect(buildGraph(project, ALL).hiddenDone).toBe(0);
});

test("nodes and edges: depends_on between stories, blocked_by between tasks", () => {
  const m = buildGraph(project, HIDE);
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
  const m = buildGraph(withHidden, HIDE);
  expect(m.storyEdges.some((e) => e.from === "s-9c09" || e.to === "s-ca0a")).toBe(false);
});

test("a story's upstream is everything it waits on, its downstream everything waiting on it", () => {
  const m = buildGraph(project, HIDE);
  expect([...m.upstream("s-fa0f")].sort()).toEqual(["s-4d04", "s-5e05", "s-7a07", "s-8d08"]);
  expect([...m.downstream("s-7a07")].sort()).toEqual(["s-4d04", "s-5e05", "s-8d08", "s-fa0f"]);
  expect([...m.upstream("s-5e05")]).toEqual(["s-7a07"]);
  expect([...m.upstream("s-7a07")]).toEqual([]);
  expect([...m.downstream("s-fa0f")]).toEqual([]);
});

test("a task also waits on what its story waits on, and what waits on its story waits on it", () => {
  const m = buildGraph(project, HIDE);
  expect([...m.upstream("s-5e05/t3")].sort()).toEqual(["s-5e05/t1", "s-5e05/t2", "s-7a07"]);
  expect([...m.downstream("s-5e05/t2")].sort()).toEqual(["s-4d04", "s-5e05/t3", "s-5e05/t5", "s-fa0f"]);
  expect([...m.upstream("s-4d04/t2")].sort()).toEqual(["s-4d04/t1", "s-5e05", "s-7a07"]);
});

test("selecting a node lights it, what it waits on, what waits on it and its story", () => {
  const m = buildGraph(project, HIDE);
  expect([...relatedNodes(m, "s-5e05/t3")].sort()).toEqual(["s-4d04", "s-5e05", "s-5e05/t1", "s-5e05/t2", "s-5e05/t3", "s-5e05/t5", "s-7a07", "s-fa0f"]);
  expect(relatedNodes(m, "s-d001")).toEqual(new Set(["s-d001"]));
});

test("a task in a story with no dependencies is unrelated to other stories", () => {
  const m = buildGraph(project, HIDE);
  expect([...relatedNodes(m, "s-6f06/t3")].sort()).toEqual(["s-6f06", "s-6f06/t1", "s-6f06/t3"]);
});

test("blocksCount counts unfinished stories that wait on a story, transitively", () => {
  const m = buildGraph(project, HIDE);
  expect(blocksCount(m, "s-7a07")).toBe(0);
  expect(blocksCount(m, "s-8d08")).toBe(1);
  expect(blocksCount(m, "s-5e05")).toBe(2);
  expect(blocksCount(m, "s-fa0f")).toBe(0);
  expect(blocksCount(buildGraph(project, ALL), "s-9c09")).toBe(0);
});

test("the critical chain is the longest run of unfinished stories", () => {
  const m = buildGraph(project, HIDE);
  const chain = criticalChain(m);
  expect(chain).toEqual(["s-5e05", "s-4d04", "s-fa0f"]);
  expect([...chainEdgeKeys(chain)]).toEqual(["s-5e05>s-4d04", "s-4d04>s-fa0f"]);
  expect(criticalChain(buildGraph({ stories: project.stories.filter((s) => s.id === "s-d001") }, HIDE))).toEqual([]);
});

test("a chain ends where the stories are finished", () => {
  const p = structuredClone(project);
  const s5 = p.stories.find((s) => s.id === "s-5e05");
  if (!s5) throw new Error("sample changed");
  s5.status = "done";
  expect(criticalChain(buildGraph(p, ALL))).toEqual(["s-4d04", "s-fa0f"]);
});

test("task segments and closed count follow the effective status", () => {
  const s5 = project.stories.find((s) => s.id === "s-5e05");
  if (!s5) throw new Error("sample changed");
  const now = Date.parse("2026-12-09T12:00:00Z");
  const segs = taskSegments(s5.tasks, now);
  expect(segs.reduce((n, x) => n + x.count, 0)).toBe(s5.tasks.length);
  expect(closedTasks(s5.tasks)).toBe(s5.tasks.filter((t) => t.status === "done" || t.status === "dropped").length);
});


test("a Feature's state follows its stories", () => {
  const st = (...status: Parameters<typeof featureState>[0][number]["status"][]) => featureState(status.map((status) => ({ status })));
  expect(st()).toBe("empty");
  expect(st("done", "cancelled")).toBe("done");
  expect(st("done", "ready")).toBe("ready");
  expect(st("done", "in_review", "blocked")).toBe("active");
  expect(st("blocked", "ready", "draft")).toBe("blocked");
  expect(st("draft", "draft")).toBe("draft");
  expect(st("cancelled")).toBe("draft");
});

test("by Feature: a frame per Feature in the given order, then No Feature", () => {
  const m = buildGraph(project, HIDE);
  const groups = groupStories(m, project, "feature");
  expect(groups.map((g) => g.id)).toEqual([...project.features.filter((f) => groups.some((g) => g.id === f.id)).map((f) => f.id), ...(groups.some((g) => g.id === "none") ? ["none"] : [])]);
  expect(groups.flatMap((g) => g.stories).sort()).toEqual(m.stories.map((s) => s.id).sort());
  const none = groups.find((g) => g.id === "none");
  expect(none?.stories).toContain("s-6f06");
  expect(none?.title).toBe("No Feature");
  const accounts = groups.find((g) => g.id === "f-accounts");
  expect(accounts?.state).toBe("done");
  expect(accounts?.done).toBe(accounts?.total);
});

test("a Feature with no stories still gets a frame; one whose stories are all hidden does not", () => {
  const p = structuredClone(project);
  p.features.push({ id: "f-empty", title: "Nothing yet", target_date: null });
  const m = buildGraph(p, HIDE);
  const empty = groupStories(m, p, "feature").find((g) => g.id === "f-empty");
  expect(empty?.state).toBe("empty");
  expect(empty?.stories).toEqual([]);
  expect(groupStories(m, p, "feature").some((g) => g.id === "f-accounts")).toBe(true);
  const hideAccounts = buildGraph({ stories: p.stories.filter((s) => s.feature !== "f-accounts" || s.id !== "s-9c09") }, HIDE);
  expect(hideAccounts.stories.some((s) => s.id === "s-9c09")).toBe(false);
});

test("by state: Done, Active, Ready, Blocked, Draft in that order, empty ones left out, Cancelled only when shown", () => {
  const ids = (m: ReturnType<typeof buildGraph>) => groupStories(m, project, "state").map((g) => g.id);
  expect(ids(buildGraph(project, ALL))).toEqual(["done", "active", "ready", "blocked", "draft", "cancelled"]);
  const hidden = buildGraph(project, { showDone: false, showCancelled: false });
  expect(ids(hidden)).not.toContain("cancelled");
  const active = groupStories(hidden, project, "state").find((g) => g.id === "active");
  expect(active?.stories.every((id) => ["in_progress", "in_review"].includes(project.stories.find((s) => s.id === id)?.status ?? ""))).toBe(true);
});

test("a due date reads in days from today and is late only while the Feature is not done", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");
  expect(dueText("2026-12-19", now, "active")).toEqual({ text: "due 2026-12-19, in 10 days", late: false });
  expect(dueText("2026-12-06", now, "active")).toEqual({ text: "due 2026-12-06, 3 days ago", late: true });
  expect(dueText("2026-12-06", now, "done").late).toBe(false);
  expect(dueText("2026-12-09", now, "active").text).toBe("due 2026-12-09, today");
  expect(dueText("2026-12-10", now, "active").text).toBe("due 2026-12-10, tomorrow");
  expect(dueText("2026-12-08", now, "active").text).toBe("due 2026-12-08, yesterday");
});

test("stories start expanded unless done; the query holds only the exceptions", () => {
  const m = buildGraph(project, ALL);
  const withTasks = m.stories.filter((s) => s.tasks.length > 0);
  const byDefault = openStories(m, undefined, undefined);
  expect([...byDefault].sort()).toEqual(withTasks.filter((s) => s.story.status !== "done").map((s) => s.id).sort());
  expect(openExceptions(m, byDefault)).toEqual({ open: null, closed: null });
  expect(openExceptions(m, new Set())).toEqual({ open: null, closed: [...byDefault].join(",") });
  const everything = new Set(withTasks.map((s) => s.id));
  const ex = openExceptions(m, everything);
  expect(ex.closed).toBeNull();
  expect([...openStories(m, ex.open ?? undefined, ex.closed ?? undefined)].sort()).toEqual([...everything].sort());
  expect(openStories(m, "s-d001,s-nope", "s-5e05").has("s-5e05")).toBe(false);
  expect(openStories(m, "s-d001", undefined).has("s-d001")).toBe(m.stories.find((s) => s.id === "s-d001")?.tasks.length !== 0);
});
