// What a command needs to know about where it runs: the project factory, the driver, and this worktree's assignment.
import { liveModel } from "@pf/capture";
import {
  type Derived,
  Factory,
  derive,
  driverIdentity,
  git,
  lifetimeMinutes,
  now,
  readAssignment,
  readBinding,
  renewAssignment,
  resolveFactoryRemote,
  writeBinding,
} from "@pf/core";
import type { Assignment, FactoryState, WorktreeBinding } from "@pf/schema";
import { CliError, EXIT } from "./output.ts";

export interface Context {
  cwd: string;
  /** Project factory remote URL. */
  remote: string;
  /** This code repo's name in the project factory, when run from a linked repo. */
  repo: string | null;
  factory: Factory;
  driver: string;
}

export interface View {
  state: FactoryState;
  derived: Derived;
  at: Date;
}

let context: Promise<Context> | undefined;

/** The project factory for the current directory. Opened once per process. */
export function openContext(): Promise<Context> {
  context ??= (async () => {
    const cwd = process.cwd();
    const { remote, repo } = await resolveFactoryRemote(cwd);
    const [factory, driver] = await Promise.all([Factory.open(remote), driverIdentity(cwd)]);
    return { cwd, remote, repo, factory, driver };
  })();
  return context;
}

/** Fresh state from the remote, with everything derived from it. */
export async function loadView(ctx: Context): Promise<View> {
  const state = await ctx.factory.load();
  const at = now();
  return { state, derived: derive(state, at), at };
}

/** Root of the git worktree containing `cwd`, or null outside a git repo. */
export async function worktreeRoot(cwd: string): Promise<string | null> {
  const r = await git(["rev-parse", "--show-toplevel"], { cwd, allowFail: true });
  return r.code === 0 ? r.stdout.trim() : null;
}

export interface Bound {
  worktree: string;
  binding: WorktreeBinding;
}

/** The assignment this worktree is bound to, if any. */
export async function currentBinding(cwd: string): Promise<Bound | null> {
  const worktree = await worktreeRoot(cwd);
  if (!worktree) return null;
  const binding = await readBinding(worktree);
  return binding ? { worktree, binding } : null;
}

const STORY_REF = /^s-[0-9a-f]{4,}$/;
const TASK_REF = /^(s-[0-9a-f]{4,})\/(t[1-9][0-9]*)$/;

/** Parse `s-7f3a` or `s-7f3a/t1`. */
export function parseRef(ref: string): { story: string; task: string | null } {
  if (STORY_REF.test(ref)) return { story: ref, task: null };
  const m = TASK_REF.exec(ref);
  if (m?.[1] && m[2]) return { story: m[1], task: m[2] };
  throw new CliError(`Not a story or task reference: ${ref} (expected s-7f3a or s-7f3a/t1)`, EXIT.usage);
}

/** Parse `s-7f3a/t1`; a bare story ID is an error. */
export function parseTaskRef(ref: string): { story: string; task: string } {
  const { story, task } = parseRef(ref);
  if (!task) throw new CliError(`Expected a task reference like ${story}/t1, got ${ref}`, EXIT.usage);
  return { story, task };
}

/**
 * Renew the assignment this worktree is bound to, refreshing its model from the live transcript.
 * Returns null when the worktree is not bound to this project factory.
 */
export async function renewBound(ctx: Context): Promise<Assignment | null> {
  const bound = await currentBinding(ctx.cwd);
  if (!bound || bound.binding.factory !== ctx.remote) return null;
  const { worktree, binding } = bound;
  const name = `${binding.story}/${binding.task}`;
  const current = await readAssignment(ctx.factory.dir, binding.story, binding.task);
  if (!current) throw new CliError(`This worktree's assignment on ${name} no longer exists.`, EXIT.lost);
  if (current.commit !== binding.commit) {
    throw new CliError(`This worktree's assignment on ${name} is now held by ${current.payload.driver}.`, EXIT.lost, {
      held_by: current.payload.driver,
    });
  }
  const state = await ctx.factory.load();
  const model = await liveModel(worktree);
  const renewed = await renewAssignment(ctx.factory.dir, current, {
    lifetimeMinutes: lifetimeMinutes(state.config),
    model: model ?? undefined,
  });
  await writeBinding(worktree, { ...binding, commit: renewed.commit });
  return renewed;
}
