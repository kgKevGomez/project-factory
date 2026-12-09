import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PLANNING_TASK } from "@pf/schema";
import { git, gitOut } from "../git.ts";
import {
  AssignmentLostError,
  AssignmentTakenError,
  NotInactiveError,
  assignmentRef,
  clearBinding,
  finishAssignment,
  isInactive,
  listAssignments,
  readAssignment,
  readBinding,
  renewAssignment,
  startAssignment,
  takeOverAssignment,
  writeBinding,
} from "./index.ts";
import type { StartInput } from "./index.ts";

let root: string;
let remote: string;
let n = 0;
const savedNow = process.env.PF_NOW;
const savedHost = process.env.PF_HOST;

async function clone(): Promise<string> {
  const dir = join(root, `clone-${n++}`);
  await git(["clone", remote, dir], { cwd: root });
  return dir;
}

function input(task: string, driver: string, extra: Partial<StartInput> = {}): StartInput {
  return { story: "s-7f3a", task, driver, worktree: `/wt/${driver}`, lifetimeMinutes: 120, ...extra };
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "pf-assign-"));
  process.env.PF_HOST = "test-host";
  remote = join(root, "remote.git");
  await git(["init", "--bare", "-b", "main", remote], { cwd: root });
});

afterEach(() => {
  if (savedNow === undefined) delete process.env.PF_NOW;
  else process.env.PF_NOW = savedNow;
});

afterAll(async () => {
  if (savedHost === undefined) delete process.env.PF_HOST;
  else process.env.PF_HOST = savedHost;
  await rm(root, { recursive: true, force: true });
});

describe("assignments", () => {
  test("start, then a second start by another clone is taken", async () => {
    const a = await clone();
    const b = await clone();
    const mine = await startAssignment(a, input("t1", "a@x.com", { model: "m1" }));
    expect(mine.ref).toBe("refs/assignments/s-7f3a/t1");
    expect(mine.payload.host).toBe("test-host");
    expect(mine.payload.model).toBe("m1");
    expect(await gitOut(["rev-parse", mine.ref], { cwd: a })).toBe(mine.commit);
    expect(await gitOut(["show", "-s", "--format=%T", mine.commit], { cwd: a })).toBe("4b825dc642cb6eb9a060e54bf8d69288fbee4904");
    const err = await startAssignment(b, input("t1", "b@x.com")).catch((e) => e);
    expect(err).toBeInstanceOf(AssignmentTakenError);
    expect(err.current.commit).toBe(mine.commit);
    expect(err.current.payload.driver).toBe("a@x.com");
  });

  test("eight clones starting the same task: exactly one wins", async () => {
    const clones = await Promise.all(Array.from({ length: 8 }, clone));
    const results = await Promise.allSettled(clones.map((dir, i) => startAssignment(dir, input("t2", `d${i}@x.com`))));
    const won = results.filter((r) => r.status === "fulfilled");
    expect(won).toHaveLength(1);
    for (const r of results) if (r.status === "rejected") expect(r.reason).toBeInstanceOf(AssignmentTakenError);
    const winner = (won[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof startAssignment>>>).value;
    const seen = await readAssignment(clones[0] as string, "s-7f3a", "t2");
    expect(seen?.commit).toBe(winner.commit);
  });

  test("renew by the holder extends expiry; renew after takeover is lost", async () => {
    const a = await clone();
    const b = await clone();
    process.env.PF_NOW = "2026-12-09T10:00:00Z";
    const first = await startAssignment(a, input("t3", "a@x.com"));
    expect(first.payload.expires_at).toBe("2026-12-09T12:00:00Z");
    process.env.PF_NOW = "2026-12-09T11:00:00Z";
    const second = await renewAssignment(a, first, { lifetimeMinutes: 120, model: "m2" });
    expect(second.payload.expires_at).toBe("2026-12-09T13:00:00Z");
    expect(second.payload.model).toBe("m2");
    expect(second.payload.assigned_at).toBe(first.payload.assigned_at);
    expect(await gitOut(["rev-parse", `${second.commit}^`], { cwd: a })).toBe(first.commit);
    const kept = await renewAssignment(a, second, { lifetimeMinutes: 120 });
    expect(kept.payload.model).toBe("m2");

    process.env.PF_NOW = "2026-12-09T16:30:00Z";
    const taken = await takeOverAssignment(b, input("t3", "b@x.com"));
    expect(taken.payload.took_over_from).toBe("a@x.com");
    const err = await renewAssignment(a, kept, { lifetimeMinutes: 120 }).catch((e) => e);
    expect(err).toBeInstanceOf(AssignmentLostError);
  });

  test("take over of a live assignment is refused", async () => {
    const a = await clone();
    const b = await clone();
    const mine = await startAssignment(a, input("t4", "a@x.com"));
    const err = await takeOverAssignment(b, input("t4", "b@x.com")).catch((e) => e);
    expect(err).toBeInstanceOf(NotInactiveError);
    expect(err.current.commit).toBe(mine.commit);
  });

  test("take over after expiry sets took_over_from and parents the old commit", async () => {
    const a = await clone();
    const b = await clone();
    const old = await startAssignment(a, input("t5", "a@x.com"));
    expect(isInactive(old.payload, new Date(Date.now() + 3 * 3600_000))).toBe(true);
    process.env.PF_NOW = new Date(Date.now() + 3 * 3600_000).toISOString();
    const taken = await takeOverAssignment(b, input("t5", "b@x.com"));
    expect(taken.payload.driver).toBe("b@x.com");
    expect(taken.payload.took_over_from).toBe("a@x.com");
    expect(await gitOut(["rev-parse", `${taken.commit}^`], { cwd: b })).toBe(old.commit);
    const fresh = await readAssignment(a, "s-7f3a", "t5");
    expect(fresh?.commit).toBe(taken.commit);
  });

  test("take over with no assignment behaves like start", async () => {
    const a = await clone();
    const got = await takeOverAssignment(a, input("t6", "a@x.com"));
    expect(got.payload.took_over_from).toBeNull();
  });

  test("finish by a former holder is lost and leaves the ref; finish by the holder removes it", async () => {
    const a = await clone();
    const b = await clone();
    process.env.PF_NOW = "2026-12-09T10:00:00Z";
    const old = await startAssignment(a, input("t7", "a@x.com"));
    process.env.PF_NOW = "2026-12-09T20:00:00Z";
    const mine = await takeOverAssignment(b, input("t7", "b@x.com"));
    const err = await finishAssignment(a, old).catch((e) => e);
    expect(err).toBeInstanceOf(AssignmentLostError);
    expect((await readAssignment(a, "s-7f3a", "t7"))?.commit).toBe(mine.commit);
    await finishAssignment(b, mine);
    expect(await readAssignment(a, "s-7f3a", "t7")).toBeNull();
    expect(await gitOut(["ls-remote", remote, assignmentRef("s-7f3a", "t7")], { cwd: root })).toBe("");
    expect((await git(["rev-parse", "--verify", "-q", mine.ref], { cwd: b, allowFail: true })).code).not.toBe(0);
  });

  test("planning assignment on _plan is listed", async () => {
    const a = await clone();
    const plan = await startAssignment(a, input(PLANNING_TASK, "a@x.com", { lifetimeMinutes: 15 }));
    expect(plan.ref).toBe("refs/assignments/s-7f3a/_plan");
    const b = await clone();
    const all = await listAssignments(b);
    expect(all.some((x) => x.commit === plan.commit && x.payload.task === PLANNING_TASK)).toBe(true);
  });

  test("listAssignments skips a garbage payload and prunes finished refs", async () => {
    const a = await clone();
    const tree = await gitOut(["mktree"], { cwd: a, input: "" });
    const bad = await gitOut(["commit-tree", tree], {
      cwd: a,
      input: "not json",
      env: { GIT_AUTHOR_NAME: "x", GIT_AUTHOR_EMAIL: "x@x", GIT_COMMITTER_NAME: "x", GIT_COMMITTER_EMAIL: "x@x" },
    });
    await git(["push", "origin", `${bad}:refs/assignments/s-7f3a/t9`], { cwd: a });
    const good = await startAssignment(a, input("t10", "a@x.com"));
    const b = await clone();
    const all = await listAssignments(b);
    expect(all.some((x) => x.ref.endsWith("/t9"))).toBe(false);
    expect(all.some((x) => x.commit === good.commit)).toBe(true);
    await finishAssignment(a, good);
    const after = await listAssignments(b);
    expect(after.some((x) => x.commit === good.commit)).toBe(false);
  });

  test("concurrent listAssignments on one clone all succeed", async () => {
    const shared = await clone();
    const writer = await clone();
    for (let round = 0; round < 10; round++) {
      const started = startAssignment(writer, input(`t${20 + round}`, "w@x.com"));
      const lists = Array.from({ length: 6 }, () => listAssignments(shared));
      const settled = await Promise.allSettled([started, ...lists]);
      for (const s of settled) expect(s.status).toBe("fulfilled");
    }
  });

  test("start still succeeds when the local ref update fails", async () => {
    const a = await clone();
    const ref = assignmentRef("s-7f3a", "t40");
    await mkdir(join(a, ".git", "refs", "assignments", "s-7f3a"), { recursive: true });
    await writeFile(join(a, ".git", "refs", "assignments", "s-7f3a", "t40.lock"), "");
    const got = await startAssignment(a, input("t40", "a@x.com"));
    expect(got.ref).toBe(ref);
    expect(await gitOut(["ls-remote", remote, ref], { cwd: root })).toContain(got.commit);
    await rm(join(a, ".git", "refs", "assignments", "s-7f3a", "t40.lock"));
    expect((await readAssignment(a, "s-7f3a", "t40"))?.commit).toBe(got.commit);
  });

  test("binding round trip in a clone and a linked worktree", async () => {
    const a = await clone();
    const id = ["-c", "user.name=t", "-c", "user.email=t@x.com"];
    await git([...id, "commit", "--allow-empty", "-m", "init"], { cwd: a });
    const wt = join(root, "linked-wt");
    await git(["worktree", "add", "-b", "feat", wt], { cwd: a });
    const binding = { factory: remote, story: "s-7f3a", task: "t1", commit: "a".repeat(40), assigned_at: "2026-12-09T10:00:00Z" };
    const other = { ...binding, task: "t2" };

    expect(await readBinding(a)).toBeNull();
    await writeBinding(a, binding);
    await writeBinding(wt, other);
    expect(await readBinding(a)).toEqual(binding);
    expect(await readBinding(wt)).toEqual(other);
    const dir = await gitOut(["rev-parse", "--absolute-git-dir"], { cwd: wt });
    expect(dir).toContain("worktrees");
    await clearBinding(wt);
    expect(await readBinding(wt)).toBeNull();
    expect(await readBinding(a)).toEqual(binding);

    await writeFile(join(await gitOut(["rev-parse", "--absolute-git-dir"], { cwd: a }), "pf-assignment.json"), "{}");
    await expect(readBinding(a)).rejects.toThrow();
  });
});
