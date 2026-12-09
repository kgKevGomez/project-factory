import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Evidence, Session } from "@pf/schema";
import { git, gitOut } from "../git.ts";
import {
  findStory,
  formatFrontMatter,
  initFactory,
  loadState,
  newEvidenceId,
  newSessionId,
  newStoryId,
  parseFrontMatter,
  slugify,
  storyDirName,
  writeConfig,
  writeEvidence,
  writeFeature,
  writePlan,
  writeRating,
  writeSession,
  writeStory,
  writeTask,
} from "./index.ts";
import { DRIVER, storyFront, taskFront, tempDir } from "./fixtures.ts";

const session = (id = "2026-12-09-00263458"): Session => ({
  schema: 1,
  id,
  story: "s-7f3a",
  task: "t1",
  driver: DRIVER,
  model: "m",
  assignment: { assigned_at: "2026-12-09T10:00:00Z", finished_at: "2026-12-09T11:00:00Z", took_over_from: null, accepted_overlaps: [] },
  started_at: null,
  ended_at: null,
  active_seconds: 0,
  outcome: "completed",
  models: [],
  plan: null,
  skills: [],
  tools: {},
  subagents: 0,
  code: { repo: null, branch: null, base: null, commits: [], prs: [] },
  friction: { human_turns: 0, interruptions: 0, tool_errors: 0, permission_denials: 0, compactions: 0, fail_loops: 0 },
  session_notes: null,
  missing_report_acs: [],
  transcript: null,
});

const evidence = (): Evidence => ({
  schema: 1,
  id: "ac-1-9c2e",
  story: "s-7f3a",
  ac: "ac-1",
  kind: "test",
  statement: "passes",
  repo: null,
  commit: null,
  stage: "pre_merge",
  produced_by: { type: "agent", session: null, who: null },
  command: null,
  exit_code: null,
  output_sha256: null,
  artifact: null,
  confirms: null,
  created_at: "2026-12-09T10:00:00Z",
});

describe("text formats", () => {
  test("front matter round trip keeps dates as strings and key order", () => {
    const front = { zeta: 1, alpha: "2026-12-01", at: "2026-12-09T10:05:00Z", list: ["b", "a"], nested: { y: null, x: true } };
    const text = formatFrontMatter(front, "Body line\n\nSecond paragraph");
    expect(text.endsWith("\n")).toBe(true);
    const parsed = parseFrontMatter(text);
    expect(parsed.front).toEqual(front);
    expect(Object.keys(parsed.front as object)).toEqual(["zeta", "alpha", "at", "list", "nested"]);
    expect(typeof (parsed.front as { alpha: unknown }).alpha).toBe("string");
    expect(parsed.body).toBe("Body line\n\nSecond paragraph\n");
    expect(formatFrontMatter(parsed.front as object, parsed.body)).toBe(text);
  });

  test("an unquoted date in a hand-written file stays a string", () => {
    const { front } = parseFrontMatter("---\ncreated: 2026-12-01\n---\n\nhi\n");
    expect(front).toEqual({ created: "2026-12-01" });
  });

  test("a file without front matter is rejected", () => {
    expect(() => parseFrontMatter("just text")).toThrow();
    expect(() => parseFrontMatter("---\na: 1\n")).toThrow();
  });

  test("slugify and ids", () => {
    expect(slugify("Export Invoices (CSV)!")).toBe("export-invoices-csv");
    expect(slugify("x".repeat(60)).length).toBe(40);
    expect(slugify("a".repeat(39) + " b")).toBe("a".repeat(39));
    expect(storyDirName("s-7f3a", "Export invoices")).toBe("s-7f3a-export-invoices");
    expect(newStoryId([])).toMatch(/^s-[0-9a-f]{4}$/);
    expect(newEvidenceId("ac-2", [])).toMatch(/^ac-2-[0-9a-f]{4}$/);
    expect(newSessionId(new Date("2026-12-09T23:00:00Z"), "00263458-AAAA-bbbb")).toBe("2026-12-09-00263458");
    expect(newSessionId(new Date("2026-12-09T23:00:00Z"), null)).toMatch(/^2026-12-09-[0-9a-f]{8}$/);
  });

  test("story IDs lengthen when every short ID is taken", () => {
    const all = new Set<string>();
    for (let i = 0; i < 0x10000; i++) all.add(`s-${i.toString(16).padStart(4, "0")}`);
    expect(newStoryId(all)).toMatch(/^s-[0-9a-f]{5,}$/);
  });
});

describe("loadState and writers", () => {
  test("round trip through the writers", async () => {
    const dir = await tempDir();
    writeConfig(dir, { schema: 1, project: "demo", repos: [{ name: "api" }], areas: [{ name: "billing" }] });
    const sd = storyDirName("s-7f3a", "Export invoices");
    writeStory(dir, sd, storyFront(), "Why we need it.");
    writeTask(dir, sd, taskFront("t2"), "second");
    writeTask(dir, sd, taskFront("t10"), "tenth");
    writeTask(dir, sd, taskFront("t1"), "first");
    writeSession(dir, sd, session());
    writePlan(dir, sd, "2026-12-09-00263458", "# Plan");
    writeRating(dir, sd, { schema: 1, session: "2026-12-09-00263458", human_rating: 4, human_note: null, by: DRIVER, at: "2026-12-09T12:00:00Z" });
    writeEvidence(dir, sd, evidence());
    await mkdir(join(dir, "stories", sd, "evidence", "files"), { recursive: true });
    await writeFile(join(dir, "stories", sd, "evidence", "files", "shot.json"), "not a record");

    const state = await loadState(dir);
    expect(state.problems).toEqual([]);
    expect(state.config.project).toBe("demo");
    expect(state.commit).toBe("");
    expect(state.activity).toEqual([]);
    const story = findStory(state, "s-7f3a")!;
    expect(story.dir).toBe(sd);
    expect(story.body).toBe("Why we need it.\n");
    expect(story.tasks.map((t) => t.front.id)).toEqual(["t1", "t2", "t10"]);
    expect(story.sessions).toHaveLength(1);
    expect(story.plans["2026-12-09-00263458"]).toBe("# Plan\n");
    expect(story.ratings[0]?.human_rating).toBe(4);
    expect(story.evidence).toHaveLength(1);
    expect(findStory(state, "s-0000")).toBeUndefined();
    expect((await readFile(join(dir, "stories", sd, "sessions", "2026-12-09-00263458.json"), "utf8")).endsWith("}\n")).toBe(true);
  });

  test("Features round trip, and a file whose name differs from its id is a problem", async () => {
    const dir = await tempDir();
    const front = { schema: 1 as const, id: "f-invoice-export", title: "Invoice export", target_date: "2026-12-31", author: DRIVER, created: "2026-12-01" };
    writeFeature(dir, { front, body: "Why.\n" });
    writeFeature(dir, { front: { ...front, id: "f-a", title: "A", target_date: null }, body: "" });
    writeStory(dir, "s-7f3a", { ...storyFront(), feature: "f-a" }, "");
    await writeFile(join(dir, "features", "f-wrong.md"), await readFile(join(dir, "features", "f-a.md"), "utf8"));
    expect(() => writeFeature(dir, { front: { ...front, id: "nope" }, body: "" })).toThrow();
    const state = await loadState(dir);
    expect(state.features.map((f) => f.front.id)).toEqual(["f-a", "f-invoice-export"]);
    expect(state.features[1]).toEqual({ front, body: "Why.\n" });
    expect(findStory(state, "s-7f3a")!.front.feature).toBe("f-a");
    expect(state.problems.map((p) => p.path).filter((p) => p !== "factory.yml")).toEqual(["features/f-wrong.md"]);
  });

  test("one invalid task file is one problem and the rest still loads", async () => {
    const dir = await tempDir();
    writeConfig(dir, { schema: 1, project: "demo", repos: [], areas: [] });
    const sd = storyDirName("s-7f3a", "Export invoices");
    writeStory(dir, sd, storyFront(), "");
    writeTask(dir, sd, taskFront("t1"), "");
    writeTask(dir, sd, taskFront("t2"), "");
    await writeFile(join(dir, "stories", sd, "tasks", "t3.md"), "---\nschema: 1\nid: t3\ntitle: 5\n---\n");
    const state = await loadState(dir);
    expect(state.problems).toHaveLength(1);
    expect(state.problems[0]).toMatchObject({ path: `stories/${sd}/tasks/t3.md`, severity: "error" });
    expect(state.stories[0]?.tasks.map((t) => t.front.id)).toEqual(["t1", "t2"]);
  });

  test("a missing factory.yml is a problem and the config falls back", async () => {
    const dir = await tempDir();
    const state = await loadState(dir);
    expect(state.config).toEqual({ schema: 1, project: "", repos: [], areas: [] });
    expect(state.problems.map((p) => p.path)).toEqual(["factory.yml"]);
  });

  test("a story whose directory does not start with its id is reported", async () => {
    const dir = await tempDir();
    writeConfig(dir, { schema: 1, project: "demo", repos: [], areas: [] });
    writeStory(dir, "s-aaaa-other", storyFront("s-7f3a"), "");
    const state = await loadState(dir);
    expect(state.stories).toEqual([]);
    expect(state.problems.some((p) => p.path === "stories/s-aaaa-other/story.md")).toBe(true);
  });

  test("session and evidence records are write-once; writers reject invalid records", async () => {
    const dir = await tempDir();
    const sd = "s-7f3a-x";
    writeSession(dir, sd, session());
    expect(() => writeSession(dir, sd, { ...session(), outcome: "failed" })).toThrow(/write-once/);
    expect(JSON.parse(await readFile(join(dir, "stories", sd, "sessions", "2026-12-09-00263458.json"), "utf8")).outcome).toBe("completed");
    writeEvidence(dir, sd, evidence());
    expect(() => writeEvidence(dir, sd, evidence())).toThrow(/write-once/);
    expect(() => writeSession(dir, sd, { ...session("2026-12-10-aaaaaaaa"), outcome: "nope" as never })).toThrow(/invalid/);
    expect(existsSync(join(dir, "stories", sd, "sessions", "2026-12-10-aaaaaaaa.json"))).toBe(false);
    expect(() => writeStory(dir, sd, { ...storyFront(), id: "bad" }, "")).toThrow(/invalid/);
    expect(() => writeStory(dir, "../escape", storyFront(), "")).toThrow();
  });

  test("initFactory makes one commit and loadState reads activity from git", async () => {
    const dir = await tempDir();
    await initFactory(dir, { project: "demo", driver: DRIVER });
    expect(await gitOut(["branch", "--show-current"], { cwd: dir })).toBe("main");
    const workflow = await readFile(join(dir, ".github", "workflows", "validate.yml"), "utf8");
    expect(workflow).toContain("pf validate");
    expect(workflow).toContain("push");
    const state = await loadState(dir);
    expect(state.problems).toEqual([]);
    expect(state.config.project).toBe("demo");
    expect(state.commit).toBe(await gitOut(["rev-parse", "HEAD"], { cwd: dir }));
    expect(state.activity).toHaveLength(1);
    expect(state.activity[0]).toMatchObject({ author: DRIVER, subject: "pf: init project factory", commit: state.commit });
    expect(state.activity[0]?.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    await git(["status", "--porcelain"], { cwd: dir });
    expect(await gitOut(["status", "--porcelain"], { cwd: dir })).toBe("");
  });
});
