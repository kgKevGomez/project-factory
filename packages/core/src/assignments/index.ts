import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  ASSIGNMENT_REF_PREFIX,
  AssignmentPayload,
  DEFAULT_ASSIGNMENT_LIFETIME_MINUTES,
  EXPIRY_GRACE_MS,
  SCHEMA_VERSION,
  WorktreeBinding,
  check,
  parse,
} from "@pf/schema";
import type { AcceptedOverlap, Assignment, FactoryConfig } from "@pf/schema";
import { hostName, iso, now } from "../env.ts";
import { GitError, git, gitOut, identityEnv } from "../git.ts";
import type { GitResult } from "../git.ts";

const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

export class AssignmentTakenError extends Error {
  constructor(
    message: string,
    readonly current: Assignment | null,
  ) {
    super(message);
    this.name = "AssignmentTakenError";
  }
}

export class AssignmentLostError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AssignmentLostError";
  }
}

export class NotInactiveError extends Error {
  constructor(
    message: string,
    readonly current: Assignment,
  ) {
    super(message);
    this.name = "NotInactiveError";
  }
}

export interface StartInput {
  story: string;
  task: string;
  driver: string;
  worktree: string;
  lifetimeMinutes: number;
  model?: string | null;
  acceptedOverlaps?: AcceptedOverlap[];
}

export function assignmentRef(story: string, task: string): string {
  return `${ASSIGNMENT_REF_PREFIX}${story}/${task}`;
}

export function isInactive(payload: AssignmentPayload, at: Date): boolean {
  return at.getTime() > new Date(payload.expires_at).getTime() + EXPIRY_GRACE_MS;
}

export function lifetimeMinutes(config: FactoryConfig): number {
  return config.assignment_lifetime_minutes ?? DEFAULT_ASSIGNMENT_LIFETIME_MINUTES;
}

function isRejection(r: GitResult): boolean {
  return /stale info|\[rejected\]|\[remote rejected\]|rejected/.test(r.stderr);
}

async function hasObject(repoDir: string, sha: string): Promise<boolean> {
  return (await git(["cat-file", "-e", `${sha}^{commit}`], { cwd: repoDir, allowFail: true })).code === 0;
}

async function readPayload(repoDir: string, commit: string): Promise<AssignmentPayload | null> {
  const r = await git(["cat-file", "commit", commit], { cwd: repoDir, allowFail: true });
  if (r.code !== 0) return null;
  const sep = r.stdout.indexOf("\n\n");
  if (sep < 0) return null;
  let json: unknown;
  try {
    json = JSON.parse(r.stdout.slice(sep + 2));
  } catch {
    return null;
  }
  const c = check(AssignmentPayload, json);
  return c.ok ? c.value : null;
}

async function readCommit(repoDir: string, ref: string, commit: string): Promise<Assignment | null> {
  const payload = await readPayload(repoDir, commit);
  return payload ? { ref, commit, payload } : null;
}

const LOCK_ERROR = /cannot lock ref|unable to lock|unable to update local ref|\.lock/;
const FETCH_ATTEMPTS = 8;

async function fetchRetrying(repoDir: string, args: string[]): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const r = await git(["fetch", "origin", ...args], { cwd: repoDir, allowFail: true });
    if (r.code === 0) return;
    if (attempt >= FETCH_ATTEMPTS || !LOCK_ERROR.test(r.stderr)) throw new GitError(["fetch", "origin", ...args], r);
    await sleep(20 + Math.random() * 80 * attempt);
  }
}

export async function listAssignments(repoDir: string): Promise<Assignment[]> {
  await fetchRetrying(repoDir, [`+${ASSIGNMENT_REF_PREFIX}*:${ASSIGNMENT_REF_PREFIX}*`, "--prune"]);
  const out = await gitOut(["for-each-ref", "--format=%(objectname) %(refname)", ASSIGNMENT_REF_PREFIX], { cwd: repoDir });
  if (!out) return [];
  const found = await Promise.all(
    out.split("\n").map((line) => {
      const [commit = "", ref = ""] = line.split(" ");
      return readCommit(repoDir, ref, commit);
    }),
  );
  return found.filter((a): a is Assignment => a !== null);
}

async function remoteCommit(repoDir: string, ref: string): Promise<string | null> {
  const out = await gitOut(["ls-remote", "origin", ref], { cwd: repoDir });
  for (const line of out.split("\n")) {
    const [sha, name] = line.split(/\s+/);
    if (name === ref && sha) return sha;
  }
  return null;
}

async function ensureCommit(repoDir: string, ref: string, sha: string): Promise<void> {
  if (await hasObject(repoDir, sha)) return;
  await fetchRetrying(repoDir, [`+${ref}:${ref}`]);
}

export async function readAssignment(repoDir: string, story: string, task: string): Promise<Assignment | null> {
  const ref = assignmentRef(story, task);
  const sha = await remoteCommit(repoDir, ref);
  if (!sha) {
    await git(["update-ref", "-d", ref], { cwd: repoDir, allowFail: true });
    return null;
  }
  await ensureCommit(repoDir, ref, sha);
  return readCommit(repoDir, ref, sha);
}

async function commitPayload(repoDir: string, payload: AssignmentPayload, parent: string | null): Promise<string> {
  await gitOut(["mktree"], { cwd: repoDir, input: "" });
  const args = ["commit-tree", EMPTY_TREE];
  if (parent) args.push("-p", parent);
  return gitOut(args, { cwd: repoDir, input: `${JSON.stringify(payload)}\n`, env: identityEnv(payload.driver) });
}

function expiry(minutes: number): string {
  return iso(new Date(now().getTime() + minutes * 60_000));
}

async function push(repoDir: string, commit: string, ref: string, expected: string): Promise<boolean> {
  const r = await git(["push", "origin", `${commit}:${ref}`, `--force-with-lease=${ref}:${expected}`], { cwd: repoDir, allowFail: true });
  if (r.code === 0) {
    await git(["update-ref", ref, commit], { cwd: repoDir, allowFail: true }).catch(() => undefined);
    return true;
  }
  if (isRejection(r)) return false;
  throw new GitError(["push", "origin", `${commit}:${ref}`], r);
}

function freshPayload(input: StartInput, tookOverFrom: string | null): AssignmentPayload {
  const at = now();
  return {
    schema: SCHEMA_VERSION,
    story: input.story,
    task: input.task,
    driver: input.driver,
    host: hostName(),
    worktree: input.worktree,
    assigned_at: iso(at),
    expires_at: expiry(input.lifetimeMinutes),
    model: input.model ?? null,
    took_over_from: tookOverFrom,
    accepted_overlaps: input.acceptedOverlaps ?? [],
  };
}

export async function startAssignment(repoDir: string, input: StartInput): Promise<Assignment> {
  const ref = assignmentRef(input.story, input.task);
  const payload = freshPayload(input, null);
  const commit = await commitPayload(repoDir, payload, null);
  if (!(await push(repoDir, commit, ref, ""))) {
    const current = await readAssignment(repoDir, input.story, input.task);
    throw new AssignmentTakenError(`${ref} is already assigned${current ? ` to ${current.payload.driver}` : ""}`, current);
  }
  return { ref, commit, payload };
}

export async function renewAssignment(
  repoDir: string,
  current: Assignment,
  opts: { lifetimeMinutes: number; model?: string | null },
): Promise<Assignment> {
  const payload: AssignmentPayload = {
    ...current.payload,
    expires_at: expiry(opts.lifetimeMinutes),
    model: opts.model === undefined ? current.payload.model : opts.model,
  };
  await ensureCommit(repoDir, current.ref, current.commit);
  const commit = await commitPayload(repoDir, payload, current.commit);
  if (!(await push(repoDir, commit, current.ref, current.commit))) {
    throw new AssignmentLostError(`${current.ref} no longer points at ${current.commit}`);
  }
  return { ref: current.ref, commit, payload };
}

export async function takeOverAssignment(repoDir: string, input: StartInput): Promise<Assignment> {
  const old = await readAssignment(repoDir, input.story, input.task);
  if (!old) return startAssignment(repoDir, input);
  if (!isInactive(old.payload, now())) {
    throw new NotInactiveError(`${old.ref} is still live: held by ${old.payload.driver} until ${old.payload.expires_at}`, old);
  }
  const payload = freshPayload(input, old.payload.driver);
  const commit = await commitPayload(repoDir, payload, old.commit);
  if (!(await push(repoDir, commit, old.ref, old.commit))) {
    const current = await readAssignment(repoDir, input.story, input.task);
    throw new AssignmentTakenError(`${old.ref} was taken by someone else first`, current);
  }
  return { ref: old.ref, commit, payload };
}

export async function finishAssignment(repoDir: string, current: Assignment): Promise<void> {
  const r = await git(["push", "origin", `:${current.ref}`, `--force-with-lease=${current.ref}:${current.commit}`], {
    cwd: repoDir,
    allowFail: true,
  });
  if (r.code !== 0) {
    if (isRejection(r)) throw new AssignmentLostError(`${current.ref} no longer points at ${current.commit}`);
    throw new GitError(["push", "origin", `:${current.ref}`], r);
  }
  await git(["update-ref", "-d", current.ref], { cwd: repoDir, allowFail: true }).catch(() => undefined);
}

async function bindingPath(worktree: string): Promise<string> {
  const dir = await gitOut(["rev-parse", "--absolute-git-dir"], { cwd: worktree });
  return join(dir, "pf-assignment.json");
}

export async function readBinding(worktree: string): Promise<WorktreeBinding | null> {
  const path = await bindingPath(worktree);
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`${path} is not valid JSON`);
  }
  return parse(WorktreeBinding, json, path);
}

export async function writeBinding(worktree: string, binding: WorktreeBinding): Promise<void> {
  const path = await bindingPath(worktree);
  parse(WorktreeBinding, binding, "worktree binding");
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, `${JSON.stringify(binding, null, 2)}\n`);
}

export async function clearBinding(worktree: string): Promise<void> {
  await rm(await bindingPath(worktree), { force: true });
}
