import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DiscoveryExport, ProjectExport, StoryExport, check } from "@pf/schema";
import type { FactoryState, ModelUsage } from "@pf/schema";
import { AT, assignment, closed, evidence, session, state, story, task } from "../derive/fixtures.ts";
import { buildExport, exportFiles, loadPrStates, writeExport } from "./index.ts";

const usage = (model: string, n: Partial<ModelUsage>): ModelUsage => ({ model, requests: 1, input: 0, output: 0, cache_read: 0, cache_write: 0, reasoning: 0, ...n });

function rich(): FactoryState {
  const s1 = story({
    id: "s-0001",
    priority: 1,
    signoff: true,
    acs: 2,
    discovery: ["d-2026-12-01-interview", "d-2026-12-02-plain"],
    tasks: [task("t1", { covers: ["ac-1", "ac-2"], closed: closed("done", "2026-12-08T10:00:00Z"), prs: [{ url: "https://gh/pr/1", merged_sha: "abc1234" }] })],
    sessions: [
      session("s-0001", "t1", "2026-12-05-aaaaaaaa", {
        models: [usage("model-a", { requests: 4, input: 100, output: 50, cache_read: 1000, cache_write: 10, reasoning: 20 }), usage("model-b", { requests: 1, input: 5, output: 5 })],
        active_seconds: 1200,
      }),
    ],
    evidence: [
      evidence("s-0001", "ac-1", "agent", { id: "ac-1-0001", created_at: "2026-12-05T08:30:00Z" }),
      evidence("s-0001", "ac-1", "ci", { id: "ac-1-0002", stage: "post_merge", confirms: "ac-1-0001", created_at: "2026-12-07T08:30:00Z" }),
      evidence("s-0001", "ac-2", "human", { id: "ac-2-0001", stage: "post_merge", produced_by: { type: "human", session: null, who: "pm@acme.com" }, created_at: "2026-12-07T09:30:00Z" }),
    ],
  });
  s1.ratings = [{ schema: 1, session: "2026-12-05-aaaaaaaa", human_rating: 4, human_note: "good", by: "pm@acme.com", at: "2026-12-06T00:00:00Z" }];
  s1.plans = { "2026-12-05-aaaaaaaa": "# Plan\n" };

  const s2 = story({
    id: "s-0002",
    depends_on: ["s-0001"],
    tasks: [task("t1", { impacted_areas: ["api"], repo: "api" }), task("t2", { blocked_by: ["t1"] })],
    sessions: [
      session("s-0002", "t1", "2026-12-06-bbbbbbbb", {
        driver: "other@acme.com",
        outcome: "handed_off",
        models: [usage("model-a", { requests: 2, input: 200, output: 100, reasoning: 30 })],
        active_seconds: 300,
        ended_at: "2026-12-06T09:00:00Z",
        friction: { human_turns: 2, interruptions: 1, tool_errors: 3, permission_denials: 0, compactions: 0, fail_loops: 1 },
      }),
    ],
    evidence: [evidence("s-0002", "ac-1", "agent", { id: "ac-1-0003" })],
  });

  const s3 = story({
    id: "s-0003",
    priority: 0,
    depends_on: ["s-0001"],
    discovery: ["d-2026-12-01-interview"],
    tasks: [
      task("t1", { impacted_areas: ["api"] }),
      task("t2", { prs: [{ url: "https://gh/pr/2", merged_sha: null }] }),
      task("t3", { impacted_areas: ["api", "web"] }),
    ],
    sessions: [session("s-0003", "t1", "2026-12-07-cccccccc", { models: [usage("model-a", { input: 10, output: 10 })], outcome: "completed" })],
  });

  const st = state(
    [s2, s3, s1],
    [
      assignment("s-0002", "t1", { driver: "other@acme.com", expires_at: "2026-12-09T14:00:00Z" }),
      assignment("s-0003", "t1", { expires_at: "2026-12-09T11:00:00Z" }),
      assignment("s-0003", "_plan", { expires_at: "2026-12-09T11:00:00Z" }),
    ],
  );
  st.discovery = [
    { front: { schema: 1, id: "d-2026-12-01-interview", date: "2026-12-01", kind: "interview", author: "pm@acme.com", stakeholders: [{ name: "Ann", role: "finance" }] }, body: "Intro\n\n## Billing interview\ntext" },
    { front: { schema: 1, id: "d-2026-12-02-plain", date: "2026-12-02", kind: "research", author: "pm@acme.com", stakeholders: [] }, body: "no heading" },
  ];
  st.activity = [{ at: "2026-12-08T10:00:00Z", author: "dev", subject: "pf: close", commit: "abc" }];
  return st;
}

const prStates = { "https://gh/pr/2": { state: "open" as const, merged_sha: null } };

describe("Features in the export", () => {
  const feature = (id: string, title: string, target_date: string | null) => ({
    front: { schema: 1 as const, id, title, target_date, author: "pm@acme.com", created: "2026-12-01" },
    body: "",
  });

  test("features are sorted by target date with none last, then title, and stories carry their Feature", () => {
    const st = state([story({ id: "s-0001", feature: "f-b" }), story({ id: "s-0002" }), story({ id: "s-0003", feature: "f-gone" })]);
    st.features = [feature("f-z", "Zed", null), feature("f-a", "Alpha", null), feature("f-late", "Late", "2026-12-20"), feature("f-b", "Bravo", "2026-12-01"), feature("f-c", "Charlie", "2026-12-20")];
    const b = buildExport(st, { at: AT });
    expect(b.project.features.map((f) => [f.id, f.target_date])).toEqual([
      ["f-b", "2026-12-01"],
      ["f-c", "2026-12-20"],
      ["f-late", "2026-12-20"],
      ["f-a", null],
      ["f-z", null],
    ]);
    expect(b.project.stories.map((s) => [s.id, s.feature])).toEqual([
      ["s-0001", "f-b"],
      ["s-0002", null],
      ["s-0003", null],
    ]);
    expect(b.stories["s-0001"]!.feature).toBe("f-b");
    expect(b.stories["s-0002"]!.feature).toBeNull();
    expect(check(ProjectExport, b.project).ok).toBe(true);
    expect(check(StoryExport, b.stories["s-0001"]).ok).toBe(true);
  });
});

describe("buildExport", () => {
  const bundle = buildExport(rich(), { at: AT, prStates });

  test("all three parts satisfy the export schemas", () => {
    const p = check(ProjectExport, bundle.project);
    expect(p.ok ? [] : p.errors).toEqual([]);
    for (const s of Object.values(bundle.stories)) {
      const r = check(StoryExport, s);
      expect(r.ok ? [] : r.errors).toEqual([]);
    }
    const dres = check(DiscoveryExport, bundle.discovery);
    expect(dres.ok ? [] : dres.errors).toEqual([]);
    expect(Object.keys(bundle.stories).sort()).toEqual(["s-0001", "s-0002", "s-0003"]);
  });

  test("stories ordered by priority then id, with statuses", () => {
    expect(bundle.project.stories.map((s) => [s.id, s.status])).toEqual([
      ["s-0003", "in_progress"],
      ["s-0001", "done"],
      ["s-0002", "in_progress"],
    ]);
    expect(bundle.project.generated_at).toBe("2026-12-09T12:00:00Z");
    expect(bundle.project.factory_commit).toBe("deadbeef");
    expect(bundle.project.project).toEqual({ name: "acme", repos: ["api", "web"], areas: [{ name: "api" }, { name: "web" }] });
  });

  test("token totals exclude reasoning and sum across models", () => {
    const s1 = bundle.project.stories.find((s) => s.id === "s-0001")!;
    expect(s1.tokens).toEqual({ input: 105, output: 55, cache_read: 1000, cache_write: 10, reasoning: 20, total: 1170 });
    expect(s1.session_count).toBe(1);
    expect(s1.active_seconds).toBe(1200);
    expect(bundle.project.stories.find((s) => s.id === "s-0002")!.tokens.total).toBe(300);
    expect(bundle.project.stories.find((s) => s.id === "s-0003")!.tokens.total).toBe(20);
  });

  test("metrics", () => {
    const m = bundle.project.metrics;
    expect(m.tokens_by_model).toEqual([
      usage("model-a", { requests: 7, input: 310, output: 160, cache_read: 1000, cache_write: 10, reasoning: 50 }),
      usage("model-b", { requests: 1, input: 5, output: 5 }),
    ]);
    expect(m.tokens_by_story).toEqual([
      { story: "s-0003", total: 20 },
      { story: "s-0001", total: 1170 },
      { story: "s-0002", total: 300 },
    ]);
    expect(m.tokens_by_driver).toEqual([
      { driver: "dev@acme.com", total: 1190 },
      { driver: "other@acme.com", total: 300 },
    ]);
    expect(m.ready_to_done_seconds).toEqual([{ story: "s-0001", seconds: 6 * 86400 }]);
    expect(m.sessions_by_outcome).toEqual({ completed: 2, handed_off: 1 });
    expect(m.stories_with_unverified_acs).toEqual(["s-0002"]);
    expect(m.inactive_assignments).toBe(1);
    expect(m.sessions.map((f) => f.session)).toEqual(["2026-12-05-aaaaaaaa", "2026-12-07-cccccccc", "2026-12-06-bbbbbbbb"]);
    expect(m.sessions.find((f) => f.session === "2026-12-06-bbbbbbbb")?.friction.tool_errors).toBe(3);
    const known = m.sessions.find((f) => f.session === "2026-12-06-bbbbbbbb");
    expect(known?.tokens).toBe(300);
    expect(known?.driver).toBe("other@acme.com");
    expect(known?.outcome).toBe("handed_off");
    expect(known?.active_seconds).toBe(300);
    expect(known?.task).toBe("t1");
  });

  test("assignments flag planning and inactive", () => {
    expect(bundle.project.assignments.map((a) => [a.story, a.task, a.planning, a.inactive])).toEqual([
      ["s-0002", "t1", false, false],
      ["s-0003", "_plan", true, true],
      ["s-0003", "t1", false, true],
    ]);
  });

  test("task summaries: ready to start, overlaps and PR states", () => {
    const s3 = bundle.project.stories.find((s) => s.id === "s-0003")!;
    const t = (id: string) => s3.tasks.find((x) => x.id === id)!;
    expect(t("t1").status).toBe("inactive");
    expect(t("t1").assignment?.inactive).toBe(true);
    expect(t("t2").status).toBe("in_review");
    expect(t("t2").prs).toEqual([{ url: "https://gh/pr/2", state: "open", merged_sha: null }]);
    expect(t("t3").ready_to_start).toBe(true);
    expect(t("t3").overlaps).toEqual([
      { area: "api", with: "s-0002/t1", driver: "other@acme.com" },
      { area: "api", with: "s-0003/t1", driver: "dev@acme.com" },
    ]);
    const s1 = bundle.project.stories.find((s) => s.id === "s-0001")!;
    expect(s1.tasks[0]?.prs).toEqual([{ url: "https://gh/pr/1", state: "merged", merged_sha: "abc1234" }]);
    expect(bundle.project.stories.find((s) => s.id === "s-0002")!.tasks[1]?.status).toBe("blocked");
  });

  test("unknown PR state without a source", () => {
    const b = buildExport(rich(), { at: AT });
    expect(b.project.stories.find((s) => s.id === "s-0003")!.tasks[1]?.prs[0]?.state).toBe("unknown");
  });

  test("ac states, last activity and unverified", () => {
    const s1 = bundle.project.stories.find((s) => s.id === "s-0001")!;
    expect(s1.ac_states).toEqual({ none: 0, reported: 0, verified: 2 });
    expect(s1.last_activity).toBe("2026-12-08T10:00:00Z");
    expect(bundle.project.stories.find((s) => s.id === "s-0002")!.ac_states).toEqual({ none: 0, reported: 1, verified: 0 });
    expect(bundle.project.stories.find((s) => s.id === "s-0002")!.last_activity).toBe("2026-12-05T10:00:00Z");
    const bare = buildExport(state([story({ id: "s-0009", ready: false })]), { at: AT });
    expect(bare.project.stories[0]?.last_activity).toBeNull();
  });

  test("story export: timeline, sessions, discovery, checks", () => {
    const s1 = bundle.stories["s-0001"]!;
    expect(s1.timeline.map((e) => e.kind)).toEqual(["created", "ready", "session_assigned", "evidence", "session_finished", "evidence", "evidence", "signoff", "task_closed"]);
    expect(s1.timeline.map((e) => e.at)).toEqual([...s1.timeline.map((e) => e.at)].sort());
    expect(s1.timeline.find((e) => e.kind === "session_finished")?.text).toContain("model-a");
    expect(s1.timeline.find((e) => e.kind === "session_finished")?.text).toContain("completed");
    expect(s1.timeline.filter((e) => e.kind === "evidence").map((e) => e.text.includes("(ci)") || e.text.includes("(agent)") || e.text.includes("(human)"))).toEqual([true, true, true]);
    expect(s1.sessions[0]).toMatchObject({ plan_text: "# Plan\n", human_rating: 4, human_note: "good" });
    expect(s1.discovery).toEqual([
      { id: "d-2026-12-01-interview", title: "Billing interview", date: "2026-12-01", kind: "interview" },
      { id: "d-2026-12-02-plain", title: "d-2026-12-02-plain", date: "2026-12-02", kind: "research" },
    ]);
    expect(s1.definition_of_done.map((c) => c.passed)).toEqual([true, true, true, true]);
    expect(s1.acceptance[0]?.state).toBe("verified");
    expect(s1.acceptance[0]?.evidence.map((e) => e.id)).toEqual(["ac-1-0001", "ac-1-0002"]);
    expect(s1.tasks[0]?.closed?.outcome).toBe("done");
    expect(bundle.stories["s-0002"]!.blocked_by_stories).toEqual([]);
  });

  test("cancelled story records a cancelled timeline entry", () => {
    const b = buildExport(state([story({ id: "s-0001", cancelled: true })]), { at: AT });
    expect(b.stories["s-0001"]!.timeline.map((e) => e.kind)).toEqual(["created", "ready", "cancelled"]);
    expect(b.stories["s-0001"]!.status).toBe("cancelled");
  });

  test("discovery export", () => {
    expect(bundle.discovery.records.map((r) => [r.id, r.title, r.stories])).toEqual([
      ["d-2026-12-01-interview", "Billing interview", ["s-0001", "s-0003"]],
      ["d-2026-12-02-plain", "d-2026-12-02-plain", ["s-0001"]],
    ]);
  });

  test("problems come from validateState", () => {
    const st = rich();
    st.stories[0]!.front.depends_on = ["s-ffff"];
    const b = buildExport(st, { at: AT });
    expect(b.project.problems.map((p) => p.message)).toEqual(["depends_on references unknown story s-ffff"]);
  });
});

describe("duplicate IDs", () => {
  test("export keeps the first record, validates, and reports the duplicates", () => {
    const first = story({ id: "s-aaaa", tasks: [task("t1"), task("t1", { title: "copy" })] });
    const copy = { ...story({ id: "s-aaaa", tasks: [task("t1"), task("t2", { impacted_areas: ["api"] })] }), dir: "s-aaaa-copy" };
    const st = state([first, copy], [assignment("s-aaaa", "t2")]);
    st.discovery = [rich().discovery[0]!, rich().discovery[0]!];
    const b = buildExport(st, { at: AT });
    expect(check(ProjectExport, b.project).ok).toBe(true);
    for (const s of Object.values(b.stories)) expect(check(StoryExport, s).ok).toBe(true);
    expect(check(DiscoveryExport, b.discovery).ok).toBe(true);
    expect(b.project.stories.map((s) => s.id)).toEqual(["s-aaaa"]);
    expect(b.project.stories[0]?.tasks.map((t) => t.id)).toEqual(["t1"]);
    expect(b.discovery.records).toHaveLength(1);
    const msgs = b.project.problems.map((p) => p.message);
    expect(msgs).toContain("Duplicate story ID s-aaaa");
    expect(msgs).toContain("Duplicate task ID t1 in story s-aaaa");
  });
});

describe("files", () => {
  const dirs: string[] = [];
  afterAll(async () => {
    for (const d of dirs) await rm(d, { recursive: true, force: true });
  });

  test("exportFiles is stable pretty JSON; writeExport writes every file", async () => {
    const files = exportFiles(buildExport(rich(), { at: AT, prStates }));
    expect(Object.keys(files)).toEqual(["project.json", "stories/s-0001.json", "stories/s-0002.json", "stories/s-0003.json", "discovery.json"]);
    expect(files["discovery.json"]!.endsWith("}\n")).toBe(true);
    expect(files["discovery.json"]!.split("\n")[1]).toStartWith('  "schema_version"');
    expect(exportFiles(buildExport(rich(), { at: AT, prStates }))).toEqual(files);
    const out = await mkdtemp(join(tmpdir(), "pf-export-"));
    dirs.push(out);
    await writeExport(buildExport(rich(), { at: AT, prStates }), join(out, "dist"));
    for (const [rel, text] of Object.entries(files)) expect(await readFile(join(out, "dist", rel), "utf8")).toBe(text);
  });

  test("loadPrStates reads PF_PR_STATES_FILE, empty when unset, rejects bad states", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pf-prs-"));
    dirs.push(dir);
    const file = join(dir, "prs.json");
    const saved = process.env.PF_PR_STATES_FILE;
    try {
      delete process.env.PF_PR_STATES_FILE;
      expect(await loadPrStates()).toEqual({});
      process.env.PF_PR_STATES_FILE = file;
      await writeFile(file, JSON.stringify({ "https://gh/pr/1": { state: "merged", merged_sha: "abc" }, "https://gh/pr/2": { state: "draft", merged_sha: null } }));
      expect(await loadPrStates()).toEqual({ "https://gh/pr/1": { state: "merged", merged_sha: "abc" }, "https://gh/pr/2": { state: "draft", merged_sha: null } });
      await writeFile(file, JSON.stringify({ x: { state: "weird" } }));
      await expect(loadPrStates()).rejects.toThrow("invalid state");
    } finally {
      if (saved === undefined) delete process.env.PF_PR_STATES_FILE;
      else process.env.PF_PR_STATES_FILE = saved;
    }
  });
});
