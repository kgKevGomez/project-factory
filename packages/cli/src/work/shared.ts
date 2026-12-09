// Helpers shared by the Work and Records command groups.
import { createHash } from "node:crypto";
import { type Stats, existsSync } from "node:fs";
import { appendFile, copyFile, mkdir, readFile, rm, stat } from "node:fs/promises";
import { basename, isAbsolute, join, resolve } from "node:path";
import type { CapturedSession } from "@pf/capture";
import { findStory, git, gitOut, loadState, newSessionId, readAssignment, writeTask } from "@pf/core";
import {
  type Assignment,
  Evidence,
  type FactoryState,
  type Session,
  type SessionOutcome,
  type StoryRecord,
  type TaskFront,
  type TaskRecord,
  type WorktreeBinding,
  check,
} from "@pf/schema";
import { type Context, currentBinding } from "../context.ts";
import { CliError, EXIT } from "../output.ts";

export const PLAN_FILE = "pf-plan.md";
export const EVIDENCE_FILE = "pf-evidence.jsonl";
/** Artifacts up to this size are copied into the project factory. */
export const MAX_ARTIFACT_BYTES = 500 * 1024;

export const OUTCOMES: readonly SessionOutcome[] = ["completed", "handed_off", "abandoned", "failed"];

export function parseOutcome(value: string): SessionOutcome {
  const found = OUTCOMES.find((o) => o === value);
  if (!found) throw new CliError(`--outcome must be one of ${OUTCOMES.join(", ")}`, EXIT.usage);
  return found;
}

export const taskNumber = (id: string): number => Number.parseInt(id.slice(1), 10);

export async function gitDir(worktree: string): Promise<string> {
  return gitOut(["rev-parse", "--absolute-git-dir"], { cwd: worktree });
}

export async function clearPending(worktree: string): Promise<void> {
  const dir = await gitDir(worktree);
  await rm(join(dir, PLAN_FILE), { force: true });
  await rm(join(dir, EVIDENCE_FILE), { force: true });
}

export function requireStory(state: FactoryState, storyId: string): StoryRecord {
  const story = findStory(state, storyId);
  if (!story) throw new CliError(`There is no story ${storyId}.`);
  return story;
}

export function requireTask(state: FactoryState, storyId: string, taskId: string): { story: StoryRecord; task: TaskRecord } {
  const story = requireStory(state, storyId);
  const task = story.tasks.find((t) => t.front.id === taskId);
  if (!task) throw new CliError(`Story ${storyId} has no task ${taskId}.`);
  return { story, task };
}

export interface LookedUp {
  /** The binding's assignment, when this worktree still holds it. */
  held: Assignment | null;
  /** Whatever the ref points at now. */
  current: Assignment | null;
}

export async function lookupHeld(ctx: Context, binding: WorktreeBinding): Promise<LookedUp> {
  const current = await readAssignment(ctx.factory.dir, binding.story, binding.task);
  return { held: current && current.commit === binding.commit ? current : null, current };
}

export interface Bound {
  worktree: string;
  binding: WorktreeBinding;
}

/** The binding of this worktree in this project factory: exit 1 when unbound or bound elsewhere. */
export async function boundWorktree(ctx: Context): Promise<Bound> {
  const bound = await currentBinding(ctx.cwd);
  if (!bound) throw new CliError("This worktree is not bound to a task. Run `pf start <story>/<task>` first.", EXIT.error);
  const { binding } = bound;
  if (binding.factory !== ctx.remote) {
    throw new CliError(`This worktree is bound to ${binding.story}/${binding.task} in another project factory (${binding.factory}).`, EXIT.error);
  }
  return bound;
}

/** Exit 5: this worktree's assignment is gone or held by someone else. */
export function lostError(binding: WorktreeBinding, current: Assignment | null): CliError {
  const name = `${binding.story}/${binding.task}`;
  if (!current) return new CliError(`This worktree's assignment on ${name} no longer exists.`, EXIT.lost);
  return new CliError(`This worktree's assignment on ${name} is now held by ${current.payload.driver}.`, EXIT.lost, { held_by: current.payload.driver });
}

export interface HeldBinding extends Bound {
  assignment: Assignment;
}

/** The binding of this worktree, whose assignment must still be held: exit 1 when unbound, exit 5 when stale. */
export async function heldBinding(ctx: Context): Promise<HeldBinding> {
  const { worktree, binding } = await boundWorktree(ctx);
  const { held, current } = await lookupHeld(ctx, binding);
  if (held) return { worktree, binding, assignment: held };
  throw lostError(binding, current);
}

export function allSessionIds(state: FactoryState): Set<string> {
  return new Set(state.stories.flatMap((s) => s.sessions.map((x) => x.id)));
}

export function allEvidenceIds(state: FactoryState): Set<string> {
  return new Set(state.stories.flatMap((s) => s.evidence.map((e) => e.id)));
}

/** A session ID not in `taken` (which gains it): the transcript's, else a random one. */
export function uniqueSessionId(date: Date, transcriptId: string | null, taken: Set<string>): string {
  let id = newSessionId(date, transcriptId);
  while (taken.has(id)) id = newSessionId(date, null);
  taken.add(id);
  return id;
}

/** An agent completion report item as given by the agent: an `Evidence` record before it has an ID, a producer and a time. */
export type PendingEvidence = Omit<Evidence, "id" | "created_at" | "produced_by">;

const PLACEHOLDER = { created_at: "2000-01-01T00:00:00Z", produced_by: { type: "agent", session: null, who: null } } as const;

export function validatePending(item: PendingEvidence): PendingEvidence {
  const r = check(Evidence, { ...item, id: `${item.ac}-0000`, ...PLACEHOLDER });
  if (!r.ok) throw new CliError(`Invalid evidence:\n  ${r.errors.join("\n  ")}`);
  return item;
}

export async function appendPending(worktree: string, item: PendingEvidence): Promise<void> {
  await appendFile(join(await gitDir(worktree), EVIDENCE_FILE), `${JSON.stringify(validatePending(item))}\n`);
}

export async function readPending(worktree: string): Promise<PendingEvidence[]> {
  const path = join(await gitDir(worktree), EVIDENCE_FILE);
  if (!existsSync(path)) return [];
  const out: PendingEvidence[] = [];
  const lines = (await readFile(path, "utf8")).split("\n").filter((l) => l.trim() !== "");
  for (const [i, line] of lines.entries()) {
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      throw new CliError(`${path} line ${i + 1} is not valid JSON`);
    }
    if (typeof value !== "object" || value === null || !("ac" in value) || typeof value.ac !== "string") {
      throw new CliError(`${path} line ${i + 1} has no acceptance criterion`);
    }
    const r = check(Evidence, { ...value, id: `${value.ac}-0000`, ...PLACEHOLDER });
    if (!r.ok) throw new CliError(`${path} line ${i + 1} is invalid:\n  ${r.errors.join("\n  ")}`);
    const { id: _id, created_at: _at, produced_by: _by, ...item } = r.value;
    out.push(item);
  }
  return out;
}

export async function readPendingPlan(worktree: string): Promise<string | null> {
  const path = join(await gitDir(worktree), PLAN_FILE);
  return existsSync(path) ? readFile(path, "utf8") : null;
}

export async function sha256File(path: string): Promise<string> {
  return createHash("sha256").update(await readFile(path)).digest("hex");
}

/** An `--artifact` value as stored while pending: a URL stays, an existing local file becomes an absolute path. */
export function artifactReference(value: string, cwd: string): string {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return value;
  const abs = isAbsolute(value) ? value : resolve(cwd, value);
  return existsSync(abs) ? abs : value;
}

/** Copy a local artifact of at most 500 KB into the story's `evidence/files/` and return the reference to store. */
export async function placeArtifact(dir: string, storyDir: string, evidenceId: string, artifact: string | null): Promise<string | null> {
  if (artifact === null || !isAbsolute(artifact)) return artifact;
  let info: Stats;
  try {
    info = await stat(artifact);
  } catch {
    return artifact;
  }
  if (!info.isFile() || info.size > MAX_ARTIFACT_BYTES) return artifact;
  const rel = `evidence/files/${evidenceId}-${basename(artifact)}`;
  const dest = join(dir, "stories", storyDir, rel);
  await mkdir(join(dest, ".."), { recursive: true });
  await copyFile(artifact, dest);
  return rel;
}

export async function headCommit(cwd: string): Promise<string | null> {
  const r = await git(["rev-parse", "--short", "HEAD"], { cwd, allowFail: true });
  return r.code === 0 && r.stdout.trim() ? r.stdout.trim() : null;
}

/** Branch, commits since `assignedAt` (oldest first) and the commit before them, read from the code worktree. */
export async function codeFacts(worktree: string, assignedAt: string, repo: string | null, prs: string[]): Promise<Session["code"]> {
  const head = await git(["rev-parse", "--abbrev-ref", "HEAD"], { cwd: worktree, allowFail: true });
  const name = head.stdout.trim();
  const branch = head.code === 0 && name && name !== "HEAD" ? name : null;
  const since = Date.parse(assignedAt);
  const log = await git(["log", `--since=${assignedAt}`, "--reverse", "--format=%H %h %ct", "HEAD"], { cwd: worktree, allowFail: true });
  const made: { full: string; short: string }[] = [];
  if (log.code === 0) {
    for (const line of log.stdout.split("\n")) {
      const [full, short, seconds] = line.trim().split(" ");
      if (full && short && seconds && Number(seconds) * 1000 >= since) made.push({ full, short });
    }
  }
  const first = made[0];
  let base: string | null;
  if (first) {
    const parent = await git(["rev-parse", "--short", `${first.full}^`], { cwd: worktree, allowFail: true });
    base = parent.code === 0 ? parent.stdout.trim() : null;
  } else {
    base = await headCommit(worktree);
  }
  return { repo, branch, base, commits: made.map((c) => c.short), prs };
}

const ZERO_FRICTION = { human_turns: 0, interruptions: 0, tool_errors: 0, permission_denials: 0, compactions: 0, fail_loops: 0 };

export interface SessionInput {
  id: string;
  story: string;
  task: string;
  driver: string;
  outcome: SessionOutcome;
  notes: string | null;
  assignment: Session["assignment"];
  code: Session["code"];
  plan: string | null;
  missing: string[];
}

/** The session record for one captured transcript, or for work with no transcript when `captured` is null. */
export function sessionRecord(input: SessionInput, captured: CapturedSession | null): Session {
  return {
    schema: 1,
    id: input.id,
    story: input.story,
    task: input.task,
    driver: input.driver,
    model: captured?.model ?? null,
    assignment: input.assignment,
    started_at: captured?.started_at ?? null,
    ended_at: captured?.ended_at ?? null,
    active_seconds: captured?.active_seconds ?? 0,
    outcome: input.outcome,
    models: captured?.models ?? [],
    plan: input.plan,
    skills: captured?.skills ?? [],
    tools: captured?.tools ?? {},
    subagents: captured?.subagents ?? 0,
    code: input.code,
    friction: captured?.friction ?? ZERO_FRICTION,
    session_notes: input.notes,
    missing_report_acs: input.missing,
    transcript: captured ? { id: captured.transcriptId, sha256: captured.sha256, bytes: captured.bytes } : null,
  };
}

/** Rewrite one task's front matter inside a `factory.write`, reading the task fresh from `dir`. */
export async function rewriteTask(dir: string, storyId: string, taskId: string, change: (front: TaskFront) => TaskFront): Promise<void> {
  const state = await loadState(dir);
  const story = findStory(state, storyId);
  const task = story?.tasks.find((t) => t.front.id === taskId);
  if (!story || !task) throw new CliError(`Story ${storyId} has no task ${taskId}.`);
  writeTask(dir, story.dir, change(task.front), task.body);
}

export function latestSession(story: StoryRecord, taskId: string): Session | undefined {
  return story.sessions
    .filter((s) => s.task === taskId)
    .sort((a, b) => a.assignment.finished_at.localeCompare(b.assignment.finished_at) || a.id.localeCompare(b.id))
    .at(-1);
}
