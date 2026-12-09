// The planning assignment: held briefly while a story's task list changes (SPEC section 8).
import {
  AssignmentLostError,
  AssignmentTakenError,
  finishAssignment,
  isInactive,
  now,
  startAssignment,
  takeOverAssignment,
} from "@pf/core";
import { type Assignment, PLANNING_TASK } from "@pf/schema";
import type { Context } from "./context.ts";
import { CliError, EXIT } from "./output.ts";

/** Long enough for one command; short enough that a crashed one does not block planning for long. */
const PLANNING_LIFETIME_MINUTES = 5;

/**
 * Run `fn` while holding the planning assignment of `story`, releasing it afterwards even when `fn` throws.
 * A planning assignment left behind by a dead process is replaced once it is inactive.
 */
export async function withPlanningAssignment<T>(ctx: Context, story: string, fn: () => Promise<T>): Promise<T> {
  const input = { story, task: PLANNING_TASK, driver: ctx.driver, worktree: ctx.cwd, lifetimeMinutes: PLANNING_LIFETIME_MINUTES };
  let held: Assignment;
  try {
    held = await startAssignment(ctx.factory.dir, input);
  } catch (err) {
    if (!(err instanceof AssignmentTakenError)) throw err;
    const current = err.current;
    if (!current || !isInactive(current.payload, now())) {
      const who = current?.payload.driver ?? "Someone";
      throw new CliError(`${who} is changing the tasks of ${story} right now. Try again in a moment.`, EXIT.taken, {
        held_by: current?.payload.driver ?? null,
      });
    }
    held = await takeOverAssignment(ctx.factory.dir, input);
  }
  try {
    return await fn();
  } finally {
    try {
      await finishAssignment(ctx.factory.dir, held);
    } catch (err) {
      if (!(err instanceof AssignmentLostError)) throw err;
    }
  }
}
