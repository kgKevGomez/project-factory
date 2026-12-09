import { describe, expect, test } from "bun:test";
import { PLANNING_TASK } from "@pf/schema";
import { derive } from "./index.ts";
import { AT, assignment, closed, evidence, state, story, task } from "./fixtures.ts";

describe("task status", () => {
  test("closed wins over everything", () => {
    const s = story({ id: "s-0001", tasks: [task("t1", { closed: closed("done"), prs: [{ url: "u", merged_sha: null }] }), task("t2", { closed: closed("dropped") })] });
    const d = derive(state([s], [assignment("s-0001", "t1")]), AT);
    expect(d.taskStatus("s-0001", "t1")).toBe("done");
    expect(d.taskStatus("s-0001", "t2")).toBe("dropped");
  });

  test("assigned until expiry plus grace, then inactive", () => {
    const s = story({ id: "s-0001", tasks: [task("t1"), task("t2")] });
    const live = assignment("s-0001", "t1", { expires_at: "2026-12-09T11:56:00Z" });
    const dead = assignment("s-0001", "t2", { expires_at: "2026-12-09T11:54:00Z" });
    const d = derive(state([s], [live, dead]), AT);
    expect(d.taskStatus("s-0001", "t1")).toBe("assigned");
    expect(d.taskStatus("s-0001", "t2")).toBe("inactive");
    expect(d.assignmentFor("s-0001", "t1")).toBe(live);
    expect(d.assignmentFor("s-0001", "nope")).toBeUndefined();
  });

  test("planning assignments never affect task status", () => {
    const s = story({ id: "s-0001", tasks: [task("t1")] });
    const d = derive(state([s], [assignment("s-0001", PLANNING_TASK)]), AT);
    expect(d.taskStatus("s-0001", "t1")).toBe("open");
    expect(d.assignmentFor("s-0001", PLANNING_TASK)).toBeUndefined();
  });

  test("in_review with an unmerged PR; merged PRs do not count", () => {
    const s = story({
      id: "s-0001",
      tasks: [task("t1", { prs: [{ url: "a", merged_sha: "x" }, { url: "b", merged_sha: null }] }), task("t2", { prs: [{ url: "a", merged_sha: "x" }] })],
    });
    const d = derive(state([s]), AT);
    expect(d.taskStatus("s-0001", "t1")).toBe("in_review");
    expect(d.taskStatus("s-0001", "t2")).toBe("open");
  });

  test("assignment beats in_review; in_review beats blocked_by", () => {
    const s = story({
      id: "s-0001",
      tasks: [task("t1", { prs: [{ url: "b", merged_sha: null }] }), task("t2", { blocked_by: ["t3"], prs: [{ url: "b", merged_sha: null }] }), task("t3")],
    });
    const d = derive(state([s], [assignment("s-0001", "t1")]), AT);
    expect(d.taskStatus("s-0001", "t1")).toBe("assigned");
    expect(d.taskStatus("s-0001", "t2")).toBe("in_review");
  });

  test("blocked by an unclosed task, unblocked once it is closed", () => {
    const s = story({ id: "s-0001", tasks: [task("t1"), task("t2", { blocked_by: ["t1"] }), task("t3", { blocked_by: ["t4"] }), task("t4", { closed: closed() })] });
    const d = derive(state([s]), AT);
    expect(d.taskStatus("s-0001", "t2")).toBe("blocked");
    expect(d.taskStatus("s-0001", "t3")).toBe("open");
  });

  test("blocked when the story is blocked by a dependency", () => {
    const a = story({ id: "s-0001", tasks: [task("t1")] });
    const b = story({ id: "s-0002", depends_on: ["s-0001"], tasks: [task("t1")] });
    const d = derive(state([a, b]), AT);
    expect(d.taskStatus("s-0002", "t1")).toBe("blocked");
    expect(d.taskStatus("s-0001", "t1")).toBe("open");
  });

  test("tasks of a draft story are open but not ready to start", () => {
    const s = story({ id: "s-0001", ready: false, tasks: [task("t1")] });
    const d = derive(state([s]), AT);
    expect(d.taskStatus("s-0001", "t1")).toBe("open");
    expect(d.isReadyToStart("s-0001", "t1")).toBe(false);
  });

  test("unknown IDs throw naming the ID", () => {
    const d = derive(state([story({ id: "s-0001", tasks: [task("t1")] })]), AT);
    expect(() => d.storyStatus("s-9999")).toThrow("s-9999");
    expect(() => d.taskStatus("s-0001", "t9")).toThrow("t9");
    expect(() => d.acState("s-9999", "ac-1")).toThrow("s-9999");
  });
});

describe("story status", () => {
  const st = (s: ReturnType<typeof story>, assignments: ReturnType<typeof assignment>[] = [], others: ReturnType<typeof story>[] = []) =>
    derive(state([s, ...others], assignments), AT).storyStatus(s.front.id);

  test("cancelled beats signoff", () => {
    expect(st(story({ id: "s-0001", cancelled: true, signoff: true }))).toBe("cancelled");
  });
  test("signoff gives done", () => {
    expect(st(story({ id: "s-0001", signoff: true }))).toBe("done");
  });
  test("no ready stamp gives draft", () => {
    expect(st(story({ id: "s-0001", ready: false }))).toBe("draft");
  });
  test("unknown or unfinished dependency gives blocked", () => {
    expect(st(story({ id: "s-0001", depends_on: ["s-ffff"] }))).toBe("blocked");
    expect(st(story({ id: "s-0001", depends_on: ["s-0002"] }), [], [story({ id: "s-0002" })])).toBe("blocked");
  });
  test("done dependency does not block", () => {
    expect(st(story({ id: "s-0001", depends_on: ["s-0002"] }), [], [story({ id: "s-0002", signoff: true })])).toBe("ready");
  });
  test("dependency done status is transitive through derived status", () => {
    const d = derive(state([story({ id: "s-0001", depends_on: ["s-0002"] }), story({ id: "s-0002", depends_on: ["s-0003"], signoff: true }), story({ id: "s-0003", ready: false })]), AT);
    expect(d.storyStatus("s-0001")).toBe("ready");
    expect(d.blockedByStories("s-0001")).toEqual([]);
  });
  test("assigned or inactive task gives in_progress", () => {
    const s = story({ id: "s-0001", tasks: [task("t1", { closed: closed() }), task("t2")] });
    expect(st(s, [assignment("s-0001", "t2")])).toBe("in_progress");
    expect(st(s, [assignment("s-0001", "t2", { expires_at: "2026-12-01T00:00:00Z" })])).toBe("in_progress");
  });
  test("all tasks done, dropped or in_review gives in_review", () => {
    const s = story({ id: "s-0001", tasks: [task("t1", { closed: closed() }), task("t2", { closed: closed("dropped") }), task("t3", { prs: [{ url: "p", merged_sha: null }] })] });
    expect(st(s)).toBe("in_review");
  });
  test("some tasks finished gives in_progress", () => {
    const s = story({ id: "s-0001", tasks: [task("t1", { closed: closed() }), task("t2")] });
    expect(st(s)).toBe("in_progress");
  });
  test("no task started, or no tasks, gives ready", () => {
    expect(st(story({ id: "s-0001", tasks: [task("t1"), task("t2", { blocked_by: ["t1"] })] }))).toBe("ready");
    expect(st(story({ id: "s-0001" }))).toBe("ready");
  });
  test("dependency cycles are blocked and terminate", () => {
    const a = story({ id: "s-0001", depends_on: ["s-0002"], tasks: [task("t1")] });
    const b = story({ id: "s-0002", depends_on: ["s-0003"] });
    const c = story({ id: "s-0003", depends_on: ["s-0001"] });
    const outside = story({ id: "s-0004", depends_on: ["s-0001"], tasks: [task("t1")] });
    const self = story({ id: "s-0005", depends_on: ["s-0005"] });
    const d = derive(state([a, b, c, outside, self]), AT);
    expect(d.storyStatus("s-0001")).toBe("blocked");
    expect(d.storyStatus("s-0002")).toBe("blocked");
    expect(d.storyStatus("s-0003")).toBe("blocked");
    expect(d.storyStatus("s-0004")).toBe("blocked");
    expect(d.storyStatus("s-0005")).toBe("blocked");
    expect(d.taskStatus("s-0001", "t1")).toBe("blocked");
    expect(d.blockedByStories("s-0001")).toEqual(["s-0002"]);
    expect(d.readyToStart()).toEqual([]);
  });
  test("cycle entered through a task lookup first still terminates", () => {
    const a = story({ id: "s-0001", depends_on: ["s-0002"], tasks: [task("t1")] });
    const b = story({ id: "s-0002", depends_on: ["s-0001"] });
    const d = derive(state([a, b]), AT);
    expect(d.taskStatus("s-0001", "t1")).toBe("blocked");
    expect(d.storyStatus("s-0002")).toBe("blocked");
  });
});

describe("ready to start and overlaps", () => {
  test("ordered by priority, then story ID, then task number", () => {
    const s1 = story({ id: "s-0002", priority: 1, tasks: [task("t10"), task("t2")] });
    const s2 = story({ id: "s-0001", priority: 3, tasks: [task("t1")] });
    const s3 = story({ id: "s-0003", priority: 1, tasks: [task("t1")] });
    const d = derive(state([s2, s3, s1]), AT);
    expect(d.readyToStart().map((r) => `${r.story.front.id}/${r.task.front.id}`)).toEqual(["s-0002/t2", "s-0002/t10", "s-0003/t1", "s-0001/t1"]);
  });
  test("only open tasks of ready, in_progress or in_review stories", () => {
    const draft = story({ id: "s-0001", ready: false, tasks: [task("t1")] });
    const prog = story({ id: "s-0002", tasks: [task("t1"), task("t2"), task("t3", { blocked_by: ["t2"] })] });
    const rev = story({ id: "s-0003", tasks: [task("t1", { prs: [{ url: "p", merged_sha: null }] })] });
    const done = story({ id: "s-0004", signoff: true, tasks: [task("t1")] });
    const d = derive(state([draft, prog, rev, done], [assignment("s-0002", "t1")]), AT);
    expect(d.readyToStart().map((r) => `${r.story.front.id}/${r.task.front.id}`)).toEqual(["s-0002/t2"]);
    expect(d.isReadyToStart("s-0004", "t1")).toBe(false);
    expect(d.isReadyToStart("s-0002", "t3")).toBe(false);
    expect(d.isReadyToStart("s-0003", "t1")).toBe(false);
  });
  test("a closed task has no overlaps", () => {
    const a = story({ id: "s-0001", tasks: [task("t1", { impacted_areas: ["api"] })] });
    const b = story({ id: "s-0002", tasks: [task("t1", { impacted_areas: ["api"], closed: closed() })] });
    const d = derive(state([a, b], [assignment("s-0001", "t1")]), AT);
    expect(d.overlapsFor("s-0002", "t1")).toEqual([]);
  });
  test("duplicate story and task IDs: first record wins everywhere", () => {
    const first = story({ id: "s-aaaa", tasks: [task("t1"), task("t1", { impacted_areas: ["api"] })] });
    const copy = story({ id: "s-aaaa", tasks: [task("t1"), task("t2", { impacted_areas: ["api"] })] });
    const d = derive(state([first, copy], [assignment("s-aaaa", "t2")]), AT);
    expect(d.stories).toHaveLength(1);
    expect(d.stories[0]?.tasks).toHaveLength(1);
    expect(d.readyToStart().map((r) => r.task.front.id)).toEqual(["t1"]);
    expect(d.overlapsFor("s-aaaa", "t1")).toEqual([]);
    expect(() => d.taskStatus("s-aaaa", "t2")).toThrow("t2");
  });
  test("overlaps across stories with assigned and inactive tasks only", () => {
    const a = story({ id: "s-0001", tasks: [task("t1", { impacted_areas: ["api", "web"] }), task("t2", { impacted_areas: ["api"] })] });
    const b = story({ id: "s-0002", tasks: [task("t1", { impacted_areas: ["api"] }), task("t2", { impacted_areas: ["web"] }), task("t3", { impacted_areas: ["docs"] })] });
    const d = derive(state([a, b], [assignment("s-0001", "t1", { driver: "x@acme.com" }), assignment("s-0002", "t2", { driver: "y@acme.com", expires_at: "2026-12-01T00:00:00Z" })]), AT);
    expect(d.overlapsFor("s-0002", "t1")).toEqual([{ area: "api", with: "s-0001/t1", driver: "x@acme.com" }]);
    expect(d.overlapsFor("s-0001", "t2")).toEqual([{ area: "api", with: "s-0001/t1", driver: "x@acme.com" }]);
    expect(d.overlapsFor("s-0001", "t1")).toEqual([{ area: "web", with: "s-0002/t2", driver: "y@acme.com" }]);
    expect(d.overlapsFor("s-0002", "t3")).toEqual([]);
    const ready = d.readyToStart().find((r) => r.story.front.id === "s-0002" && r.task.front.id === "t1");
    expect(ready?.overlaps).toHaveLength(1);
  });
});

describe("AC state and definitions", () => {
  test("verified by ci or human, reported by agent only, else none", () => {
    const s = story({
      id: "s-0001",
      acs: 4,
      evidence: [evidence("s-0001", "ac-1", "agent"), evidence("s-0001", "ac-1", "ci"), evidence("s-0001", "ac-2", "agent"), evidence("s-0001", "ac-3", "human")],
    });
    const d = derive(state([s]), AT);
    expect(d.acState("s-0001", "ac-1")).toBe("verified");
    expect(d.acState("s-0001", "ac-2")).toBe("reported");
    expect(d.acState("s-0001", "ac-3")).toBe("verified");
    expect(d.acState("s-0001", "ac-4")).toBe("none");
  });
  test("definition of ready", () => {
    const none = story({ id: "s-0001", acs: 0 });
    const ok = story({ id: "s-0002", acs: 2 });
    const d = derive(state([none, ok]), AT);
    expect(d.definitionOfReady("s-0001")).toEqual([
      { label: "At least one acceptance criterion", passed: false },
      { label: "Every acceptance criterion has a verify mode", passed: true },
    ]);
    expect(d.definitionOfReady("s-0002").every((c) => c.passed)).toBe(true);
  });
  test("definition of ready flags a missing verify mode", () => {
    const s = story({ id: "s-0001" });
    (s.front.acceptance[0] as { verify?: string }).verify = undefined;
    expect(derive(state([s]), AT).definitionOfReady("s-0001")[1]).toEqual({ label: "Every acceptance criterion has a verify mode", passed: false });
  });
  test("definition of done, each check", () => {
    const labels = ["Every task is closed", "Every pull request is merged", "Every acceptance criterion is verified after merge", "Signed off by a driver"];
    const open = story({ id: "s-0001", tasks: [task("t1")] });
    expect(derive(state([open]), AT).definitionOfDone("s-0001")).toEqual([
      { label: labels[0]!, passed: false },
      { label: labels[1]!, passed: true },
      { label: labels[2]!, passed: false },
      { label: labels[3]!, passed: false },
    ]);
    const unmerged = story({ id: "s-0002", tasks: [task("t1", { closed: closed(), prs: [{ url: "p", merged_sha: null }] })] });
    expect(derive(state([unmerged]), AT).definitionOfDone("s-0002").map((c) => c.passed)).toEqual([true, false, false, false]);
    const preMerge = story({ id: "s-0003", evidence: [evidence("s-0003", "ac-1", "ci"), evidence("s-0003", "ac-1", "agent", { stage: "post_merge" })] });
    expect(derive(state([preMerge]), AT).definitionOfDone("s-0003")[2]?.passed).toBe(false);
    const full = story({
      id: "s-0004",
      signoff: true,
      tasks: [task("t1", { closed: closed(), prs: [{ url: "p", merged_sha: "abc" }] })],
      evidence: [evidence("s-0004", "ac-1", "human", { stage: "post_merge" })],
    });
    expect(derive(state([full]), AT).definitionOfDone("s-0004").map((c) => c.passed)).toEqual([true, true, true, true]);
  });
});
