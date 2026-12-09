import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Session, check } from "@pf/schema";
import { allEvidenceIds, allSessionIds, uniqueSessionId } from "../work/shared.ts";
import type { FactoryState, Session as SessionRecord, StoryRecord } from "@pf/schema";
import { ANA, BEN, type Run, type World, at, commitAll, installTranscript, makeWorld, must } from "./testkit-work.ts";

setDefaultTimeout(120_000);

let world: World;

beforeAll(async () => {
  world = await makeWorld();
  await world.seed(
    [
      { id: "s-a001", title: "Draft story", priority: 1, ready: false, tasks: [{ id: "t1" }] },
      {
        id: "s-b002",
        title: "Export CSV",
        acs: 2,
        tasks: [
          { id: "t1", areas: ["database-schema"], covers: ["ac-1"], repo: "api" },
          { id: "t2", areas: ["database-schema", "api"], covers: ["ac-2"] },
          { id: "t3", blocked_by: ["t1"] },
          { id: "t4", closed: true },
        ],
      },
      { id: "s-c003", title: "Needs the export", priority: 1, depends_on: ["s-b002"], tasks: [{ id: "t1" }] },
      { id: "s-d004", title: "Reports", priority: 3, acs: 2 },
      { id: "s-e005", title: "Billing fix", priority: 1, tasks: [{ id: "t1", areas: ["billing"] }] },
    ],
    { areas: [{ name: "database-schema" }, { name: "api" }, { name: "billing" }] },
  );
});

afterAll(() => rm(world.root, { recursive: true, force: true }));

function get(value: unknown, path: string): unknown {
  let v: unknown = value;
  for (const key of path.split(".")) {
    if (typeof v !== "object" || v === null) return undefined;
    v = (v as Record<string, unknown>)[key];
  }
  return v;
}

function story(state: FactoryState, id: string): StoryRecord {
  const s = state.stories.find((x) => x.front.id === id);
  if (!s) throw new Error(`no story ${id}`);
  return s;
}

function exit(r: Run, code: number): void {
  expect(`${r.code}\n${r.stdout}\n${r.stderr}`).toStartWith(`${code}\n`);
}

async function refsOnRemote(pattern: string): Promise<string[]> {
  const out = await must(["git", "ls-remote", world.remote, pattern], world.root);
  return out.split("\n").filter(Boolean);
}

async function bindingFile(worktree: string): Promise<string> {
  return join(await must(["git", "rev-parse", "--absolute-git-dir"], worktree), "pf-assignment.json");
}

async function boundTask(worktree: string): Promise<string | null> {
  const path = await bindingFile(worktree);
  if (!existsSync(path)) return null;
  const b = JSON.parse(await readFile(path, "utf8")) as { story: string; task: string };
  return `${b.story}/${b.task}`;
}

describe("tasks", () => {
  test("lists every task with its status and the ready ones by story priority", async () => {
    const code = await world.codeRepo("tasks");
    const all = await world.run(["tasks"], { cwd: code });
    exit(all, 0);
    const rows = get(all.json, "tasks") as { story: string; task: string; status: string; priority: number; impacted_areas: string[]; ready_to_start: boolean }[];
    expect(rows.map((r) => `${r.story}/${r.task}:${r.status}`)).toEqual([
      "s-a001/t1:open",
      "s-c003/t1:blocked",
      "s-e005/t1:open",
      "s-b002/t1:open",
      "s-b002/t2:open",
      "s-b002/t3:blocked",
      "s-b002/t4:done",
    ]);
    expect(rows.find((r) => r.task === "t2")?.impacted_areas).toEqual(["database-schema", "api"]);

    const ready = await world.run(["tasks", "--ready-to-start"], { cwd: code });
    exit(ready, 0);
    const refs = (get(ready.json, "tasks") as { story: string; task: string }[]).map((r) => `${r.story}/${r.task}`);
    expect(refs).toEqual(["s-e005/t1", "s-b002/t1", "s-b002/t2"]);

    const one = await world.run(["tasks", "--story", "s-b002"], { cwd: code });
    expect((get(one.json, "tasks") as unknown[]).length).toBe(4);
    exit(await world.run(["tasks", "--story", "s-ffff"], { cwd: code }), 1);

    const human = await world.run(["tasks"], { cwd: code, json: false });
    exit(human, 0);
    expect(human.stdout).toContain("s-b002/t1");
    expect(human.stdout).toContain("database-schema,api");
  });
});

describe("start", () => {
  test("refuses a draft story, a blocked story, a blocked task and a closed task", async () => {
    const code = await world.codeRepo("refuse");
    exit(await world.run(["start", "s-a001/t1"], { cwd: code }), 1);
    exit(await world.run(["start", "s-c003/t1"], { cwd: code }), 1);
    const blocked = await world.run(["start", "s-b002/t3"], { cwd: code });
    exit(blocked, 1);
    expect(get(blocked.json, "error")).toContain("blocked");
    const closed = await world.run(["start", "s-b002/t4"], { cwd: code });
    exit(closed, 1);
    expect(get(closed.json, "error")).toContain("closed");
    exit(await world.run(["start", "not-a-ref"], { cwd: code }), 2);
    exit(await world.run(["start", "s-b002/t9"], { cwd: code }), 1);
    expect(await refsOnRemote("refs/assignments/*")).toEqual([]);
  });

  test("must run inside a git worktree", async () => {
    const plain = await world.dir("plain");
    const r = await world.run(["start", "s-e005/t1"], { cwd: plain, env: { PF_FACTORY: world.remote } });
    exit(r, 1);
    expect(r.stdout + r.stderr).toContain("git worktree");
  });

  test("one holder per task, binding, re-start, renew", async () => {
    await world.seed([{ id: "s-0a01", tasks: [{ id: "t1" }, { id: "t2" }] }]);
    const a = await world.codeRepo("ana");
    const b = await world.codeRepo("ben");

    const first = await world.run(["start", "s-0a01/t1"], { cwd: a });
    exit(first, 0);
    expect(first.json).toMatchObject({ story: "s-0a01", task: "t1", expires_at: at(120), model: null, took_over_from: null, accepted_overlaps: [], already_started: false });
    expect(await boundTask(a)).toBe("s-0a01/t1");
    const refs = await refsOnRemote("refs/assignments/s-0a01/*");
    expect(refs.length).toBe(1);

    const wt2 = join(world.root, "wt2");
    await must(["git", "worktree", "add", "-q", "-b", "wt2", wt2], a);
    const sameCache = await world.run(["start", "s-0a01/t1"], { cwd: wt2, minute: 1 });
    exit(sameCache, 4);
    expect(sameCache.json).toMatchObject({ held_by: ANA });
    expect(await boundTask(wt2)).toBeNull();

    const other = await world.run(["start", "s-0a01/t1"], { cwd: b, driver: BEN, minute: 1 });
    exit(other, 4);
    expect(other.json).toMatchObject({ held_by: ANA });
    expect(String(get(other.json, "error"))).toContain(ANA);
    exit(await world.run(["start", "s-0a01/t1", "--take-over"], { cwd: b, driver: BEN, minute: 2 }), 4);

    const again = await world.run(["start", "s-0a01/t1"], { cwd: a, minute: 3 });
    exit(again, 0);
    expect(again.json).toMatchObject({ already_started: true, expires_at: at(123) });

    exit(await world.run(["start", "s-0a01/t2"], { cwd: a, minute: 4 }), 1);
    expect(await boundTask(a)).toBe("s-0a01/t1");

    const renewed = await world.run(["renew"], { cwd: a, minute: 10 });
    exit(renewed, 0);
    expect(renewed.json).toMatchObject({ story: "s-0a01", task: "t1", expires_at: at(130) });
    exit(await world.run(["renew"], { cwd: b, driver: BEN, minute: 10 }), 1);

    const listed = await world.run(["assignments"], { cwd: b, driver: BEN, minute: 11 });
    exit(listed, 0);
    expect(get(listed.json, "assignments.0")).toMatchObject({ story: "s-0a01", task: "t1", driver: ANA, planning: false, inactive: false, expires_at: at(130) });
    const tasks = await world.run(["tasks", "--story", "s-0a01"], { cwd: b, driver: BEN, minute: 11 });
    expect(get(tasks.json, "tasks.0")).toMatchObject({ status: "assigned", assignment: { driver: ANA, expires_at: at(130) } });
    expect(get(tasks.json, "tasks.1.ready_to_start")).toBe(true);
  });

  test("an overlap stops the start until the driver accepts it", async () => {
    await world.seed([
      {
        id: "s-0a02",
        tasks: [
          { id: "t1", areas: ["database-schema"] },
          { id: "t2", areas: ["database-schema", "api"] },
        ],
      },
    ]);
    const a = await world.codeRepo("ana");
    const b = await world.codeRepo("ben");
    exit(await world.run(["start", "s-0a02/t1"], { cwd: a }), 0);

    const stopped = await world.run(["start", "s-0a02/t2"], { cwd: b, driver: BEN, minute: 5 });
    exit(stopped, 3);
    expect(get(stopped.json, "overlaps")).toEqual([{ area: "database-schema", with: "s-0a02/t1", driver: ANA }]);
    expect(await boundTask(b)).toBeNull();

    const tasks = await world.run(["tasks", "--story", "s-0a02"], { cwd: b, driver: BEN, minute: 5 });
    expect(get(tasks.json, "tasks.1.overlaps")).toEqual([{ area: "database-schema", with: "s-0a02/t1", driver: ANA }]);
    const human = await world.run(["tasks", "--story", "s-0a02"], { cwd: b, driver: BEN, minute: 5, json: false });
    expect(human.stdout).toContain(`(overlaps s-0a02/t1, ${ANA})`);

    const accepted = await world.run(["start", "s-0a02/t2", "--accept-overlap"], { cwd: b, driver: BEN, minute: 6 });
    exit(accepted, 0);
    expect(get(accepted.json, "accepted_overlaps")).toEqual([{ area: "database-schema", with: "s-0a02/t1", by: BEN }]);
    const held = (await world.state()).assignments.find((x) => x.payload.story === "s-0a02" && x.payload.task === "t2");
    expect(held?.payload.accepted_overlaps).toEqual([{ area: "database-schema", with: "s-0a02/t1", by: BEN }]);
  });

  test("an inactive assignment needs --take-over; the previous holder's binding goes stale", async () => {
    await world.seed([{ id: "s-0a03", tasks: [{ id: "t1", covers: ["ac-1"] }, { id: "t2" }] }]);
    const a = await world.codeRepo("ana");
    const b = await world.codeRepo("ben");
    exit(await world.run(["start", "s-0a03/t1"], { cwd: a }), 0);

    const plain = await world.run(["start", "s-0a03/t1"], { cwd: b, driver: BEN, minute: 180 });
    exit(plain, 4);
    expect(String(get(plain.json, "error"))).toContain("inactive");
    expect(String(get(plain.json, "error"))).toContain("--take-over");
    expect(plain.json).toMatchObject({ held_by: ANA });

    const taken = await world.run(["start", "s-0a03/t1", "--take-over"], { cwd: b, driver: BEN, minute: 180 });
    exit(taken, 0);
    expect(taken.json).toMatchObject({ took_over_from: ANA, expires_at: at(300) });

    await writeFile(join(a, "plan.md"), "# Plan\n");
    exit(await world.run(["renew"], { cwd: a, minute: 181 }), 5);
    exit(await world.run(["plan", "attach", "plan.md"], { cwd: a, minute: 181 }), 5);
    exit(await world.run(["evidence", "add", "s-0a03", "--ac", "ac-1", "--kind", "test", "--statement", "x"], { cwd: a, minute: 181 }), 5);
    const lost = await world.run(["finish", "--outcome", "completed"], { cwd: a, minute: 181 });
    exit(lost, 5);
    expect(lost.json).toMatchObject({ held_by: BEN });
    expect(await boundTask(a)).toBe("s-0a03/t1");

    const restarted = await world.run(["start", "s-0a03/t2"], { cwd: a, minute: 182 });
    exit(restarted, 0);
    expect(restarted.json).toMatchObject({ task: "t2", already_started: false });
    expect(await boundTask(a)).toBe("s-0a03/t2");

    const done = await world.run(["finish", "--outcome", "handed_off"], { cwd: b, driver: BEN, minute: 190 });
    exit(done, 0);
    const sessions = story(await world.state(), "s-0a03").sessions.filter((s) => s.task === "t1");
    expect(sessions.length).toBe(1);
    expect(sessions[0]?.assignment.took_over_from).toBe(ANA);
    expect(sessions[0]?.driver).toBe(BEN);
  });

  test("a story with no tasks gets t1 covering every acceptance criterion; one with tasks is a usage error", async () => {
    await world.seed([{ id: "s-0a04", title: "Fresh story", acs: 2 }]);
    const a = await world.codeRepo("ana");
    const r = await world.run(["start", "s-0a04"], { cwd: a });
    exit(r, 0);
    expect(r.json).toMatchObject({ story: "s-0a04", task: "t1" });
    const state = await world.state();
    const task = story(state, "s-0a04").tasks[0];
    expect(story(state, "s-0a04").tasks.length).toBe(1);
    expect(task?.front).toMatchObject({ id: "t1", title: "Fresh story", covers: ["ac-1", "ac-2"], closed: null });
    expect(state.assignments.filter((x) => x.payload.story === "s-0a04").map((x) => x.payload.task)).toEqual(["t1"]);

    const b = await world.codeRepo("ben");
    const usage = await world.run(["start", "s-0a02"], { cwd: b, driver: BEN });
    exit(usage, 2);
    expect(String(get(usage.json, "error"))).toContain("s-0a02/t1");
  });
});

describe("finish", () => {
  test("without transcripts writes one human session record, with the code facts, and releases the task", async () => {
    await world.seed([{ id: "s-0a05", tasks: [{ id: "t1", covers: ["ac-1"] }] }]);
    const a = await world.codeRepo("ana");
    exit(await world.run(["start", "s-0a05/t1"], { cwd: a }), 0);
    const base = await must(["git", "rev-parse", "--short", "HEAD"], a);
    await must(["git", "checkout", "-q", "-b", "s-0a05/t1"], a);
    await writeFile(join(a, "feature.txt"), "one\n");
    await commitAll(a, "before", "2026-12-09T09:00:00Z");
    await writeFile(join(a, "feature.txt"), "two\n");
    await commitAll(a, "feature", "2026-12-09T10:20:00Z");
    await writeFile(join(a, "feature.txt"), "three\n");
    await commitAll(a, "more", "2026-12-09T10:25:00Z");
    const [first, second] = (await must(["git", "log", "--reverse", "--format=%h", "-n", "3"], a)).split("\n").slice(-2);
    expect(first).toBeDefined();

    const notes = join(world.root, "notes.txt");
    await writeFile(notes, "Fixture data was missing.\n");
    const r = await world.run(["finish", "--outcome", "completed", "--notes-file", notes], { cwd: a, minute: 30 });
    exit(r, 0);
    const ids = get(r.json, "sessions") as string[];
    expect(ids.length).toBe(1);
    expect(ids[0]).toMatch(/^2026-12-09-[0-9a-f]{8}$/);
    expect(r.json).toMatchObject({ story: "s-0a05", task: "t1", evidence: [], missing_report_acs: ["ac-1"], task_closed: true });

    const state = await world.state();
    expect(state.problems).toEqual([]);
    const s = story(state, "s-0a05");
    expect(s.sessions.length).toBe(1);
    const rec = s.sessions[0] as SessionRecord;
    expect(check(Session, rec).ok).toBe(true);
    expect(rec).toMatchObject({
      id: ids[0],
      driver: ANA,
      model: null,
      models: [],
      transcript: null,
      outcome: "completed",
      plan: null,
      session_notes: "Fixture data was missing.",
      missing_report_acs: ["ac-1"],
      assignment: { assigned_at: at(0), finished_at: at(30), took_over_from: null, accepted_overlaps: [] },
      code: { repo: "api", branch: "s-0a05/t1", prs: [] },
    });
    expect(rec.code.commits.length).toBe(2);
    expect(rec.code.commits[0]).toBe(first as string);
    expect(rec.code.commits[1]).toBe(second as string);
    expect(rec.code.base).toBe((await must(["git", "rev-parse", "--short", "HEAD~2"], a)));
    expect(rec.code.base).not.toBe(base);
    expect(s.tasks[0]?.front.closed).toMatchObject({ by: ANA, outcome: "done" });
    expect(await refsOnRemote("refs/assignments/s-0a05/*")).toEqual([]);
    expect(await boundTask(a)).toBeNull();
    exit(await world.run(["renew"], { cwd: a, minute: 31 }), 1);
    exit(await world.run(["finish", "--outcome", "completed"], { cwd: a, minute: 31 }), 1);
  });

  test("a transcript gives the session its model and token counts", async () => {
    await world.seed([{ id: "s-0a06", tasks: [{ id: "t1" }] }]);
    const a = await world.codeRepo("ana");
    exit(await world.run(["start", "s-0a06/t1"], { cwd: a }), 0);
    await installTranscript(world, a, "abcd1234-0000-4000-8000-000000000001", [
      { minute: 5, model: "claude-sonnet-5-5", input: 1000, output: 100 },
      { minute: 10, model: "claude-sonnet-5-5", input: 2000, output: 200 },
      { minute: 15, model: "claude-opus-5-5", input: 500, output: 50 },
    ]);
    const r = await world.run(["finish", "--outcome", "handed_off"], { cwd: a, minute: 30 });
    exit(r, 0);
    expect(get(r.json, "task_closed")).toBe(false);
    const rec = story(await world.state(), "s-0a06").sessions[0] as SessionRecord;
    expect(rec.id).toBe("2026-12-09-abcd1234");
    expect(r.json).toMatchObject({ sessions: ["2026-12-09-abcd1234"] });
    expect(rec.model).toBe("claude-sonnet-5-5");
    expect(rec.transcript).toMatchObject({ id: "abcd1234-0000-4000-8000-000000000001" });
    expect(rec.models.find((m) => m.model === "claude-sonnet-5-5")).toMatchObject({ requests: 2, input: 3000, output: 300 });
    expect(rec.models.find((m) => m.model === "claude-opus-5-5")).toMatchObject({ requests: 1, input: 500, output: 50 });
    expect(rec.started_at).not.toBeNull();
    expect(check(Session, rec).ok).toBe(true);
  });

  test("files the plan and the agent completion report; a task with an open PR stays open until pr sync", async () => {
    await world.seed([
      {
        id: "s-0a07",
        acs: 2,
        tasks: [
          { id: "t1", covers: ["ac-1", "ac-2"] },
          { id: "t2", covers: ["ac-1"] },
        ],
      },
    ]);
    const a = await world.codeRepo("ana");
    exit(await world.run(["start", "s-0a07/t1"], { cwd: a }), 0);
    await writeFile(join(a, "plan.md"), "# Plan\n\n1. Do it.\n");
    await writeFile(join(a, "shot.txt"), "screenshot bytes\n");
    exit(await world.run(["plan", "attach", "plan.md"], { cwd: a, minute: 1 }), 0);
    const ev = await world.run(
      ["evidence", "add", "s-0a07", "--ac", "ac-1", "--kind", "test", "--statement", "Endpoint returns every row", "--command", "bun test", "--exit-code", "0", "--artifact", "shot.txt"],
      { cwd: a, minute: 2 },
    );
    exit(ev, 0);
    expect(ev.json).toEqual({ pending: true, ac: "ac-1" });
    exit(await world.run(["evidence", "add", "s-0a07", "--ac", "ac-9", "--kind", "test", "--statement", "x"], { cwd: a, minute: 2 }), 1);
    exit(await world.run(["pr", "link", "https://github.com/acme/api/pull/7"], { cwd: a, minute: 3 }), 0);
    const dup = await world.run(["pr", "link", "https://github.com/acme/api/pull/7", "s-0a07/t1"], { cwd: a, minute: 3 });
    exit(dup, 0);
    expect(dup.json).toMatchObject({ linked: false });
    expect(story(await world.state(), "s-0a07").tasks[0]?.front.prs).toEqual([{ url: "https://github.com/acme/api/pull/7", merged_sha: null }]);

    const fin = await world.run(["finish", "--outcome", "completed", "--notes", "ok"], { cwd: a, minute: 40 });
    exit(fin, 0);
    expect(fin.json).toMatchObject({ missing_report_acs: ["ac-2"], task_closed: false });
    const sessionId = (get(fin.json, "sessions") as string[])[0] as string;
    const evidenceId = (get(fin.json, "evidence") as string[])[0] as string;
    expect(evidenceId).toMatch(/^ac-1-[0-9a-f]{4,}$/);

    const state = await world.state();
    expect(state.problems).toEqual([]);
    const s = story(state, "s-0a07");
    expect(s.evidence.length).toBe(1);
    const item = s.evidence[0];
    expect(item).toMatchObject({
      id: evidenceId,
      ac: "ac-1",
      kind: "test",
      stage: "pre_merge",
      command: "bun test",
      exit_code: 0,
      repo: "api",
      produced_by: { type: "agent", session: sessionId, who: ANA },
      artifact: `evidence/files/${evidenceId}-shot.txt`,
    });
    const clone = await world.clone();
    expect(await readFile(join(clone, "stories", s.dir, "evidence", "files", `${evidenceId}-shot.txt`), "utf8")).toBe("screenshot bytes\n");
    const rec = s.sessions[0] as SessionRecord;
    expect(rec).toMatchObject({ plan: `${sessionId}.plan.md`, missing_report_acs: ["ac-2"], code: { prs: ["https://github.com/acme/api/pull/7"] } });
    expect(s.plans[sessionId]).toContain("1. Do it.");
    expect(s.tasks[0]?.front.closed).toBeNull();
    expect(await refsOnRemote("refs/assignments/s-0a07/*")).toEqual([]);
    expect(await boundTask(a)).toBeNull();
    expect(existsSync(join(await must(["git", "rev-parse", "--absolute-git-dir"], a), "pf-evidence.jsonl"))).toBe(false);
    expect(existsSync(join(await must(["git", "rev-parse", "--absolute-git-dir"], a), "pf-plan.md"))).toBe(false);

    exit(await world.run(["start", "s-0a07/t2"], { cwd: a, minute: 50 }), 0);
    exit(await world.run(["pr", "link", "https://github.com/acme/api/pull/8"], { cwd: a, minute: 51 }), 0);
    exit(await world.run(["finish", "--outcome", "handed_off"], { cwd: a, minute: 60 }), 0);

    const states = join(world.root, "pr-states.json");
    await writeFile(
      states,
      JSON.stringify({
        "https://github.com/acme/api/pull/7": { state: "merged", merged_sha: "4e7d8f4a1b2c" },
        "https://github.com/acme/api/pull/8": { state: "merged", merged_sha: "9f1c2ab77d00" },
      }),
    );
    const sync = await world.run(["pr", "sync"], { cwd: a, minute: 70, env: { PF_PR_STATES_FILE: states } });
    exit(sync, 0);
    expect(get(sync.json, "merged")).toEqual([
      { story: "s-0a07", task: "t1", url: "https://github.com/acme/api/pull/7", merged_sha: "4e7d8f4a1b2c" },
      { story: "s-0a07", task: "t2", url: "https://github.com/acme/api/pull/8", merged_sha: "9f1c2ab77d00" },
    ]);
    expect(get(sync.json, "closed")).toEqual(["s-0a07/t1"]);
    const after = story(await world.state(), "s-0a07");
    expect(after.tasks[0]?.front.prs[0]?.merged_sha).toBe("4e7d8f4a1b2c");
    expect(after.tasks[0]?.front.closed).toMatchObject({ outcome: "done" });
    expect(after.tasks[1]?.front.closed).toBeNull();

    const again = await world.run(["pr", "sync"], { cwd: a, minute: 71, env: { PF_PR_STATES_FILE: states } });
    exit(again, 0);
    expect(again.json).toEqual({ merged: [], closed: [] });
  });
});

describe("finish and start robustness", () => {
  test("one transcript covering several tasks never makes finish fail on a duplicate session ID", async () => {
    await world.seed([
      { id: "s-0b01", tasks: [{ id: "t1" }, { id: "t2" }] },
      { id: "s-0b02", tasks: [{ id: "t1" }] },
    ]);
    const a = await world.codeRepo("ana");
    exit(await world.run(["start", "s-0b01/t1"], { cwd: a }), 0);
    await installTranscript(world, a, "beef0001-0000-4000-8000-000000000001", [
      { minute: 5, model: "claude-sonnet-5-5", input: 10, output: 1 },
      { minute: 25, model: "claude-sonnet-5-5", input: 20, output: 2 },
      { minute: 45, model: "claude-sonnet-5-5", input: 30, output: 3 },
    ]);
    const ids: string[] = [];
    const first = await world.run(["finish", "--outcome", "completed"], { cwd: a, minute: 20 });
    exit(first, 0);
    ids.push(...(get(first.json, "sessions") as string[]));
    exit(await world.run(["start", "s-0b01/t2"], { cwd: a, minute: 21 }), 0);
    const second = await world.run(["finish", "--outcome", "completed"], { cwd: a, minute: 40 });
    exit(second, 0);
    ids.push(...(get(second.json, "sessions") as string[]));
    exit(await world.run(["start", "s-0b02/t1"], { cwd: a, minute: 41 }), 0);
    const third = await world.run(["finish", "--outcome", "completed"], { cwd: a, minute: 60 });
    exit(third, 0);
    ids.push(...(get(third.json, "sessions") as string[]));
    expect(ids[0]).toBe("2026-12-09-beef0001");
    expect(new Set(ids).size).toBe(3);
    expect(await boundTask(a)).toBeNull();
    const state = await world.state();
    expect(state.problems).toEqual([]);
    expect(state.stories.flatMap((st) => st.sessions.map((x) => x.id)).filter((id) => ids.includes(id)).length).toBe(3);

    const taken = new Set(["2026-12-09-beef0001"]);
    const next = uniqueSessionId(new Date("2026-12-09T10:00:00Z"), "beef0001-x", taken);
    expect(next).not.toBe("2026-12-09-beef0001");
    expect(taken.has(next)).toBe(true);
  });

  test("a finish whose release did not complete can be retried without writing anything twice", async () => {
    await world.seed([{ id: "s-0b03", tasks: [{ id: "t1", covers: ["ac-1"] }] }]);
    const a = await world.codeRepo("ana");
    exit(await world.run(["start", "s-0b03/t1"], { cwd: a }), 0);
    exit(await world.run(["evidence", "add", "s-0b03", "--ac", "ac-1", "--kind", "test", "--statement", "Works"], { cwd: a, minute: 1 }), 0);
    const gitDir = await must(["git", "rev-parse", "--absolute-git-dir"], a);
    const bindingBefore = await readFile(join(gitDir, "pf-assignment.json"), "utf8");
    const pendingBefore = await readFile(join(gitDir, "pf-evidence.jsonl"), "utf8");

    const fin = await world.run(["finish", "--outcome", "completed"], { cwd: a, minute: 10 });
    exit(fin, 0);
    expect(await boundTask(a)).toBeNull();

    await writeFile(join(gitDir, "pf-assignment.json"), bindingBefore);
    await writeFile(join(gitDir, "pf-evidence.jsonl"), pendingBefore);
    const retry = await world.run(["finish", "--outcome", "completed"], { cwd: a, minute: 11 });
    exit(retry, 0);
    expect(retry.json).toEqual(fin.json);
    expect(await boundTask(a)).toBeNull();
    expect(existsSync(join(gitDir, "pf-evidence.jsonl"))).toBe(false);
    const s = story(await world.state(), "s-0b03");
    expect(s.sessions.length).toBe(1);
    expect(s.evidence.length).toBe(1);
  });

  test("start adopts an assignment this worktree took but never bound", async () => {
    await world.seed([{ id: "s-0b04", tasks: [{ id: "t1" }] }]);
    const a = await world.codeRepo("ana");
    exit(await world.run(["start", "s-0b04/t1"], { cwd: a }), 0);
    await rm(await bindingFile(a));
    expect(await boundTask(a)).toBeNull();

    const adopted = await world.run(["start", "s-0b04/t1"], { cwd: a, minute: 5 });
    exit(adopted, 0);
    expect(adopted.json).toMatchObject({ already_started: true, expires_at: at(125) });
    expect(await boundTask(a)).toBe("s-0b04/t1");
    exit(await world.run(["finish", "--outcome", "abandoned"], { cwd: a, minute: 6 }), 0);

    await world.seed([{ id: "s-0b05", tasks: [{ id: "t1" }] }]);
    const other = await world.codeRepo("ana2");
    exit(await world.run(["start", "s-0b05/t1"], { cwd: a }), 0);
    const foreign = await world.run(["start", "s-0b05/t1"], { cwd: other, minute: 1 });
    exit(foreign, 4);
    expect(await boundTask(other)).toBeNull();
  });

  test("evidence IDs are unique across every story", async () => {
    await world.seed([
      { id: "s-0b06", tasks: [{ id: "t1" }] },
      { id: "s-0b07", tasks: [{ id: "t1" }] },
    ]);
    const code = await world.codeRepo("ana");
    for (const id of ["s-0b06", "s-0b07", "s-0b06", "s-0b07"]) {
      exit(await world.run(["evidence", "add", id, "--ac", "ac-1", "--kind", "manual_check", "--statement", "Checked"], { cwd: code }), 0);
    }
    const state = await world.state();
    const all = state.stories.flatMap((st) => st.evidence.map((e) => e.id));
    expect(new Set(all).size).toBe(all.length);
    const mine = ["s-0b06", "s-0b07"].flatMap((id) => story(state, id).evidence.map((e) => e.id));
    expect(mine.length).toBe(4);
    for (const id of mine) expect(allEvidenceIds(state).has(id)).toBe(true);
    expect(allSessionIds(state).size).toBe(state.stories.flatMap((st) => st.sessions).length);
  });
});

describe("sessions", () => {
  test("import writes a record from a transcript; rate writes the rating file", async () => {
    await world.seed([{ id: "s-0a09", tasks: [{ id: "t1" }] }]);
    const code = await world.codeRepo("ben");
    const one = await installTranscript(world, join(world.root, "gone"), "feed0001-0000-4000-8000-000000000001", [
      { minute: 5, model: "claude-sonnet-5-5", input: 700, output: 70 },
      { minute: 25, model: "claude-sonnet-5-5", input: 300, output: 30 },
    ]);
    const imported = await world.run(["session", "import", one, "s-0a09/t1", "--outcome", "failed", "--notes", "crashed"], { cwd: code, driver: BEN });
    exit(imported, 0);
    const id = get(imported.json, "session") as string;
    expect(id).toBe("2026-12-09-feed0001");
    let s = story(await world.state(), "s-0a09");
    const rec = s.sessions[0] as SessionRecord;
    expect(rec).toMatchObject({ driver: BEN, outcome: "failed", session_notes: "crashed", model: "claude-sonnet-5-5" });
    expect(rec.assignment.assigned_at).toBe(rec.started_at as string);
    expect(rec.assignment.finished_at).toBe(rec.ended_at as string);
    expect(rec.models[0]).toMatchObject({ requests: 2, input: 1000, output: 100 });
    expect(rec.code).toMatchObject({ repo: "api", branch: null, commits: [] });
    exit(await world.run(["session", "import", one, "s-0a09/t1"], { cwd: code, driver: BEN }), 1);

    const two = await installTranscript(world, join(world.root, "gone"), "feed0002-0000-4000-8000-000000000001", [{ minute: 5, model: "claude-sonnet-5-5", input: 1, output: 1 }]);
    const def = await world.run(["session", "import", two, "s-0a09/t1"], { cwd: code, driver: BEN });
    exit(def, 0);
    s = story(await world.state(), "s-0a09");
    expect(s.sessions.find((x) => x.id === get(def.json, "session"))?.outcome).toBe("abandoned");

    exit(await world.run(["session", "rate", id, "--rating", "7"], { cwd: code, driver: BEN }), 2);
    exit(await world.run(["session", "rate", "2026-12-09-00000000", "--rating", "3"], { cwd: code, driver: BEN }), 1);
    const rated = await world.run(["session", "rate", id, "--rating", "4", "--note", "Smooth"], { cwd: code, driver: BEN, minute: 5 });
    exit(rated, 0);
    expect(rated.json).toEqual({ session: id });
    const after = story(await world.state(), "s-0a09");
    expect(after.ratings).toEqual([{ schema: 1, session: id, human_rating: 4, human_note: "Smooth", by: BEN, at: at(5) }]);
  });
});

describe("evidence", () => {
  test("a human item is written immediately; unknown references are rejected", async () => {
    await world.seed([{ id: "s-0a0a", acs: 2, tasks: [{ id: "t1" }] }]);
    const code = await world.codeRepo("ana");
    const head = await must(["git", "rev-parse", "--short", "HEAD"], code);
    const out = join(world.root, "out.txt");
    await writeFile(out, "42 passed\n");

    const added = await world.run(["evidence", "add", "s-0a0a", "--ac", "ac-1", "--kind", "manual_check", "--statement", "Checked by hand", "--stage", "post_merge", "--output-file", out], { cwd: code, minute: 5 });
    exit(added, 0);
    const id = get(added.json, "id") as string;
    expect(id).toMatch(/^ac-1-[0-9a-f]{4,}$/);
    const item = story(await world.state(), "s-0a0a").evidence.find((e) => e.id === id);
    expect(item).toMatchObject({
      story: "s-0a0a",
      ac: "ac-1",
      kind: "manual_check",
      stage: "post_merge",
      commit: head,
      repo: "api",
      produced_by: { type: "human", session: null, who: ANA },
      output_sha256: createHash("sha256").update("42 passed\n").digest("hex"),
      created_at: at(5),
    });

    const confirm = await world.run(["evidence", "add", "s-0a0a", "--ac", "ac-1", "--kind", "review", "--statement", "Re-ran it", "--as", "ci", "--confirms", id], { cwd: code, minute: 6 });
    exit(confirm, 0);
    expect(story(await world.state(), "s-0a0a").evidence.find((e) => e.id === get(confirm.json, "id"))).toMatchObject({ confirms: id, produced_by: { type: "ci", who: ANA } });

    const base = ["evidence", "add", "s-0a0a", "--kind", "test", "--statement", "x"];
    exit(await world.run([...base, "--ac", "ac-9"], { cwd: code }), 1);
    exit(await world.run(["evidence", "add", "s-ffff", "--ac", "ac-1", "--kind", "test", "--statement", "x"], { cwd: code }), 1);
    exit(await world.run([...base, "--ac", "ac-1", "--confirms", "ac-1-dead"], { cwd: code }), 1);
    exit(await world.run(["evidence", "add", "s-0a0a", "--ac", "ac-1", "--kind", "bogus", "--statement", "x"], { cwd: code }), 2);
    exit(await world.run([...base, "--ac", "ac-1", "--as", "agent"], { cwd: code }), 1);
    expect(story(await world.state(), "s-0a0a").evidence.length).toBe(2);
  });

  test("verify writes a post-merge ci item for a passing command and nothing for a failing one", async () => {
    await world.seed([{ id: "s-0a0b", acs: 2, tasks: [{ id: "t1" }] }]);
    const code = await world.codeRepo("verify", {
      verify: [
        { story: "s-0a0b", ac: "ac-1", command: "echo ok" },
        { story: "s-0a0b", ac: "ac-2", command: "exit 3" },
      ],
    });
    const head = await must(["git", "rev-parse", "--short", "HEAD"], code);
    const r = await world.run(["evidence", "verify"], { cwd: code, minute: 9 });
    exit(r, 1);
    expect(get(r.json, "failed")).toEqual([{ story: "s-0a0b", ac: "ac-2", exit_code: 3 }]);
    const verified = get(r.json, "verified") as { story: string; ac: string; id: string }[];
    expect(verified.length).toBe(1);
    const items = story(await world.state(), "s-0a0b").evidence;
    expect(items.length).toBe(1);
    expect(items[0]).toMatchObject({
      id: verified[0]?.id,
      ac: "ac-1",
      kind: "ci_run",
      stage: "post_merge",
      commit: head,
      command: "echo ok",
      exit_code: 0,
      statement: "Passed after merge: echo ok",
      produced_by: { type: "ci", session: null, who: ANA },
      output_sha256: createHash("sha256").update("ok\n").digest("hex"),
    });

    const passing = await world.codeRepo("verify-ok", { verify: [{ story: "s-0a0b", ac: "ac-2", command: "true" }] });
    const ok = await world.run(["evidence", "verify"], { cwd: passing, minute: 10 });
    exit(ok, 0);
    expect(get(ok.json, "failed")).toEqual([]);
    expect(story(await world.state(), "s-0a0b").evidence.length).toBe(2);
  });
});
