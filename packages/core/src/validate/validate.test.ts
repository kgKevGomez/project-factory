import { afterAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git, identityEnv } from "../git.ts";
import { evidence, session, state, story, task } from "../derive/fixtures.ts";
import { checkWriteOnce, validateState } from "./index.ts";

const messages = (probs: { path: string; message: string; severity: string }[]) => probs.map((p) => `${p.severity} ${p.path}: ${p.message}`);

describe("validateState", () => {
  test("clean state has no problems and keeps state.problems", () => {
    const s = state([story({ id: "s-0001", tasks: [task("t1", { covers: ["ac-1"], impacted_areas: ["api"] })] })]);
    expect(validateState(s)).toEqual([]);
    s.problems = [{ path: "stories/x/story.md", message: "bad yaml", severity: "error" }];
    expect(validateState(s)).toEqual(s.problems);
  });

  test("unknown references", () => {
    const a = story({
      id: "s-0001",
      discovery: ["d-2026-01-01-nope"],
      depends_on: ["s-ffff"],
      tasks: [task("t1", { blocked_by: ["t9"], covers: ["ac-7"] })],
      sessions: [session("s-0001", "t5", "2026-12-05-aaaaaaaa")],
      evidence: [evidence("s-0001", "ac-9", "agent", { id: "ac-9-0001", confirms: "ac-1-ffff" })],
    });
    const out = validateState(state([a]));
    expect(messages(out)).toEqual([
      "error stories/s-0001-slug/story.md: Unknown discovery record d-2026-01-01-nope",
      "error stories/s-0001-slug/story.md: depends_on references unknown story s-ffff",
      "error stories/s-0001-slug/tasks/t1.md: blocked_by references unknown task t9",
      "error stories/s-0001-slug/tasks/t1.md: covers references unknown acceptance criterion ac-7",
      "error stories/s-0001-slug/sessions/2026-12-05-aaaaaaaa.json: Session references unknown task t5",
      "error stories/s-0001-slug/evidence/ac-9-0001.json: Evidence references unknown acceptance criterion ac-9",
      "error stories/s-0001-slug/evidence/ac-9-0001.json: Evidence confirms unknown evidence item ac-1-ffff",
    ]);
  });

  test("Features: unknown Feature on a story and duplicate ids", () => {
    const f = { front: { schema: 1 as const, id: "f-one", title: "One", target_date: null, author: "a@b.c", created: "2026-12-01" }, body: "" };
    const ok = state([story({ id: "s-0001", feature: "f-one" })]);
    ok.features = [f];
    expect(validateState(ok)).toEqual([]);
    const bad = state([story({ id: "s-0001", feature: "f-two" })]);
    bad.features = [f, f];
    expect(messages(validateState(bad))).toEqual([
      "error features/f-one.md: Duplicate Feature ID f-one",
      "error stories/s-0001-slug/story.md: Unknown Feature f-two; run pf feature list to see the Features",
    ]);
  });

  test("evidence and sessions naming another story", () => {
    const a = story({
      id: "s-0001",
      tasks: [task("t1")],
      sessions: [session("s-0002", "t1", "2026-12-05-aaaaaaaa"), session("s-aaaa", "t1", "2026-12-05-bbbbbbbb")],
      evidence: [evidence("s-0002", "ac-1", "agent", { id: "ac-1-0001" }), evidence("s-bbbb", "ac-1", "agent", { id: "ac-1-0002" })],
    });
    const b = story({ id: "s-0002", tasks: [task("t1")] });
    const out = messages(validateState(state([a, b])));
    expect(out).toContain("error stories/s-0001-slug/sessions/2026-12-05-aaaaaaaa.json: Session is filed under story s-0001 but names story s-0002");
    expect(out).toContain("error stories/s-0001-slug/sessions/2026-12-05-bbbbbbbb.json: Session references unknown story s-aaaa");
    expect(out).toContain("error stories/s-0001-slug/evidence/ac-1-0001.json: Evidence is filed under story s-0001 but names story s-0002");
    expect(out).toContain("error stories/s-0001-slug/evidence/ac-1-0002.json: Evidence references unknown story s-bbbb");
  });

  test("dependency cycles among stories and among tasks", () => {
    const a = story({ id: "s-0001", depends_on: ["s-0002"], tasks: [task("t1", { blocked_by: ["t2"] }), task("t2", { blocked_by: ["t1"] }), task("t3", { blocked_by: ["t3"] }), task("t4", { blocked_by: ["t1"] })] });
    const b = story({ id: "s-0002", depends_on: ["s-0001"] });
    const c = story({ id: "s-0003", depends_on: ["s-0001"] });
    const out = messages(validateState(state([a, b, c])));
    expect(out.filter((m) => m.includes("depends_on cycle")).map((m) => m.split(":")[0])).toEqual([
      "error stories/s-0001-slug/story.md",
      "error stories/s-0002-slug/story.md",
    ]);
    const taskCycles = out.filter((m) => m.includes("blocked_by cycle")).map((m) => m.split(":")[0]);
    expect(taskCycles.sort()).toEqual(["error stories/s-0001-slug/tasks/t1.md", "error stories/s-0001-slug/tasks/t2.md", "error stories/s-0001-slug/tasks/t3.md"]);
  });

  test("duplicate story, task, session and evidence IDs", () => {
    const a = story({
      id: "s-0001",
      tasks: [task("t1"), task("t1")],
      sessions: [session("s-0001", "t1", "2026-12-05-aaaaaaaa")],
      evidence: [evidence("s-0001", "ac-1", "agent", { id: "ac-1-0001" })],
    });
    const b = { ...story({ id: "s-0001", tasks: [task("t1")], sessions: [session("s-0001", "t1", "2026-12-05-aaaaaaaa")], evidence: [evidence("s-0001", "ac-1", "agent", { id: "ac-1-0001" })] }), dir: "s-0001-copy" };
    const out = messages(validateState(state([a, b])));
    expect(out).toContain("error stories/s-0001-copy/story.md: Duplicate story ID s-0001");
    expect(out).toContain("error stories/s-0001-slug/tasks/t1.md: Duplicate task ID t1 in story s-0001");
    expect(out.filter((m) => m.includes("Duplicate session ID"))).toHaveLength(2);
    expect(out.filter((m) => m.includes("Duplicate evidence ID"))).toHaveLength(2);
  });

  test("unknown impacted areas are warnings", () => {
    const a = story({ id: "s-0001", tasks: [task("t1", { impacted_areas: ["api", "billing"] })] });
    expect(validateState(state([a]))).toEqual([
      { path: "stories/s-0001-slug/tasks/t1.md", message: "Impacted area billing is not listed in factory.yml", severity: "warning" },
    ]);
  });
});

describe("checkWriteOnce", () => {
  const dirs: string[] = [];
  afterAll(async () => {
    for (const d of dirs) await rm(d, { recursive: true, force: true });
  });
  const env = identityEnv("dev@acme.com");

  async function repo(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), "pf-writeonce-"));
    dirs.push(dir);
    await git(["init", "-b", "main"], { cwd: dir, env });
    await mkdir(join(dir, "stories/s-0001-x/sessions"), { recursive: true });
    await mkdir(join(dir, "stories/s-0001-x/evidence"), { recursive: true });
    await writeFile(join(dir, "stories/s-0001-x/sessions/2026-12-05-aaaaaaaa.json"), '{"a":1}\n');
    await writeFile(join(dir, "stories/s-0001-x/sessions/2026-12-05-aaaaaaaa.rating.json"), '{"r":1}\n');
    await writeFile(join(dir, "stories/s-0001-x/evidence/ac-1-0001.json"), '{"e":1}\n');
    await commit(dir, "add");
    return dir;
  }
  async function commit(dir: string, msg: string): Promise<void> {
    await git(["add", "-A"], { cwd: dir, env });
    await git(["commit", "-m", msg], { cwd: dir, env });
  }

  test("clean history, ratings may change", async () => {
    const dir = await repo();
    await writeFile(join(dir, "stories/s-0001-x/sessions/2026-12-05-aaaaaaaa.rating.json"), '{"r":2}\n');
    await commit(dir, "rate");
    expect(await checkWriteOnce(dir)).toEqual([]);
  });

  test("modified session record and deleted evidence", async () => {
    const dir = await repo();
    await writeFile(join(dir, "stories/s-0001-x/sessions/2026-12-05-aaaaaaaa.json"), '{"a":2}\n');
    await commit(dir, "tamper");
    await rm(join(dir, "stories/s-0001-x/evidence/ac-1-0001.json"));
    await commit(dir, "delete");
    const out = await checkWriteOnce(dir);
    expect(out.map((p) => [p.path, p.severity])).toEqual([
      ["stories/s-0001-x/sessions/2026-12-05-aaaaaaaa.json", "error"],
      ["stories/s-0001-x/evidence/ac-1-0001.json", "error"],
    ]);
    expect(out[0]?.message).toContain("modified");
    expect(out[1]?.message).toContain("deleted");
  });

  test("a directory without commits has no problems", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pf-writeonce-"));
    dirs.push(dir);
    await git(["init", "-b", "main"], { cwd: dir, env });
    expect(await checkWriteOnce(dir)).toEqual([]);
  });
});
