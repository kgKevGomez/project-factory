import { expect, test } from "bun:test";
import type { SessionMetric } from "@pf/schema";
import { buildSample } from "../sample/index.ts";
import { byDay, dominantFriction, filterSessions, findings, headline, median, sortSessions, type Source } from "./insights.ts";

const none = { human_turns: 0, interruptions: 0, tool_errors: 0, permission_denials: 0, compactions: 0, fail_loops: 0 };
const session = (id: string, over: Partial<SessionMetric> = {}): SessionMetric => ({
  session: id, story: "s-1111", task: "t1", driver: "a@x", model: "m1", outcome: "completed", ended_at: "2026-12-01T10:00:00Z", active_seconds: 60, tokens: 100, friction: none, ...over,
});
const empty = (sessions: SessionMetric[] = []): Source => ({
  stories: [],
  metrics: { tokens_by_model: [], tokens_by_story: [], tokens_by_driver: [], ready_to_done_seconds: [], sessions_by_outcome: {}, sessions, stories_with_unverified_acs: [], inactive_assignments: 0 },
});

test("empty data gives no findings and a zero headline", () => {
  expect(findings(empty())).toEqual([]);
  expect(headline(empty())).toEqual({ tokens: 0, sessions: 0, completed: 0, activeSeconds: 0, tokensPerDone: null, readyToDoneMedian: null });
  expect(byDay([])).toEqual([]);
});

test("sample data yields three to six findings, each with text and a link target", () => {
  const list = findings(buildSample(new Date("2026-12-09T12:00:00Z")).project);
  expect(list.length).toBeGreaterThanOrEqual(3);
  expect(list.length).toBeLessThanOrEqual(6);
  expect(list.find((f) => f.key === "story-share")?.story).toBe("s-5e05");
  for (const f of list) expect(f.text).toMatch(/\d/);
});

test("an agent that hands off more than it completes is named only with enough sessions", () => {
  const mk = (n: number) => empty(Array.from({ length: n }, (_, i) => session(`x${i}`, { outcome: i === 0 ? "completed" : "handed_off" })));
  expect(findings(mk(2)).some((f) => f.key === "agent-outcomes")).toBe(false);
  const f = findings(mk(4)).find((x) => x.key === "agent-outcomes");
  expect(f?.text).toBe("m1 ended 3 of 4 sessions handed off or abandoned and 1 completed.");
  expect(f?.filter).toEqual({ agent: "m1" });
});

test("a friction finding needs a clear gap to the other sessions", () => {
  const flat = empty([session("a", { friction: { ...none, tool_errors: 5 } }), session("b", { friction: { ...none, tool_errors: 4 } }), session("c", { friction: { ...none, tool_errors: 4 } })]);
  expect(findings(flat).some((f) => f.key === "friction-session")).toBe(false);
  const spiky = empty([session("a", { friction: { ...none, fail_loops: 8 } }), session("b"), session("c")]);
  expect(findings(spiky).find((f) => f.key === "friction-session")?.text).toContain("mostly fail loops (8)");
});

test("dominantFriction, median and headline", () => {
  expect(dominantFriction(none)).toBeNull();
  expect(dominantFriction({ ...none, compactions: 2, tool_errors: 1 })).toEqual({ kind: "compactions", count: 2 });
  expect(median([3, 1, 2, 10])).toBe(2.5);
  const src = empty([session("a", { active_seconds: 30 }), session("b", { outcome: "failed", active_seconds: 30 })]);
  const h = headline(src);
  expect([h.sessions, h.completed, h.activeSeconds]).toEqual([2, 1, 60]);
});

test("byDay fills quiet days and skips sessions without an end time", () => {
  const days = byDay([session("a", { ended_at: "2026-12-01T10:00:00Z" }), session("b", { ended_at: "2026-12-03T10:00:00Z", tokens: 50 }), session("c", { ended_at: null })]);
  expect(days.map((d) => d.tokens)).toEqual([100, 0, 50]);
});

test("filter and sort", () => {
  const list = [session("a", { tokens: 5, driver: "x" }), session("b", { tokens: 9, driver: "y" }), session("c", { tokens: 7, driver: "y", outcome: "failed" })];
  expect(filterSessions(list, { driver: "y", outcome: "failed" }).map((s) => s.session)).toEqual(["c"]);
  expect(sortSessions(list, "tokens", "desc").map((s) => s.session)).toEqual(["b", "c", "a"]);
  expect(sortSessions(list, "tokens", "asc").map((s) => s.session)).toEqual(["a", "c", "b"]);
});
