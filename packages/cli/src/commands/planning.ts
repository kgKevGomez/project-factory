import { existsSync } from "node:fs";
import { join } from "node:path";
import { AssignmentLostError, finishAssignment, iso, loadState, now, writeTask } from "@pf/core";
import type { Assignment, StoryRecord, TaskFront } from "@pf/schema";
import { AcId, TaskId, check } from "@pf/schema";
import type { Command } from "commander";
import { type Context, loadView, openContext, parseRef, parseTaskRef } from "../context.ts";
import { CliError, EXIT, print, warn } from "../output.ts";
import { withPlanningAssignment } from "../planning.ts";
import { collect, readBodyFile, requireStory } from "./stories.ts";

const taskNumber = (id: string): number => Number.parseInt(id.slice(1), 10);

function list(text: string | undefined): string[] {
  return (text ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function listOf(flag: string, text: string, schema: typeof AcId | typeof TaskId): string[] {
  const values = list(text);
  for (const v of values) if (!check(schema, v).ok) throw new CliError(`${flag}: ${v} is not a valid ${schema === AcId ? "acceptance criterion" : "task"} ID.`, EXIT.usage);
  return values;
}

function checkCovers(story: StoryRecord, covers: string[]): void {
  const known = new Set(story.front.acceptance.map((a) => a.id));
  for (const ac of covers) if (!known.has(ac)) throw new CliError(`Story ${story.front.id} has no acceptance criterion ${ac}.`);
}

function checkBlockedBy(story: StoryRecord, self: string, blockedBy: string[]): void {
  const known = new Set(story.tasks.map((t) => t.front.id));
  for (const t of blockedBy) {
    if (t === self) throw new CliError(`${self} cannot be blocked by itself.`);
    if (!known.has(t)) throw new CliError(`Story ${story.front.id} has no task ${t}.`);
  }
  const edges = (id: string): string[] => (id === self ? blockedBy : (story.tasks.find((x) => x.front.id === id)?.front.blocked_by ?? []));
  const seen = new Set<string>();
  const walk = (id: string, path: string[]): string[] | null => {
    if (id === self) return [...path, id];
    if (seen.has(id)) return null;
    seen.add(id);
    for (const next of edges(id)) {
      const found = walk(next, [...path, id]);
      if (found) return found;
    }
    return null;
  };
  for (const t of blockedBy) {
    const cycle = walk(t, [self]);
    if (cycle) throw new CliError(`Blocking ${self} by ${t} would make a dependency cycle: ${cycle.join(" -> ")}.`);
  }
}

function warnUnknownAreas(areas: string[], configured: { name: string }[]): void {
  const known = new Set(configured.map((a) => a.name));
  for (const a of areas) if (!known.has(a)) warn(`area ${a} is not listed in factory.yml.`);
}

interface AddOptions {
  title: string;
  covers?: string;
  blockedBy?: string;
  repo?: string;
  area: string[];
  bodyFile?: string;
}

interface EditOptions {
  title?: string;
  covers?: string;
  blockedBy?: string;
  repo?: string;
  area?: string[];
}

/** Run `change` on one task's record inside the planning assignment, keeping its handoff notes. */
async function editTask(
  ctx: Context,
  ref: string,
  message: (story: string, task: string) => string,
  change: (story: StoryRecord, front: TaskFront, areas: { name: string }[]) => TaskFront,
  refuseLive: boolean,
): Promise<{ story: string; task: string; released_inactive_assignment: boolean }> {
  const { story: storyId, task: taskId } = parseTaskRef(ref);
  let released = false;
  await withPlanningAssignment(ctx, storyId, async () => {
    const { state, derived } = await loadView(ctx);
    const story = requireStory(state, storyId);
    const record = story.tasks.find((t) => t.front.id === taskId);
    if (!record) throw new CliError(`Story ${storyId} has no task ${taskId}.`);
    let inactive: Assignment | undefined;
    if (refuseLive) {
      const status = derived.taskStatus(storyId, taskId);
      const holder = derived.assignmentFor(storyId, taskId);
      if (status === "assigned" && holder) throw new CliError(`${storyId}/${taskId} is assigned to ${holder.payload.driver}.`, EXIT.error, { held_by: holder.payload.driver });
      if (status === "inactive") inactive = holder;
    }
    await ctx.factory.write(message(storyId, taskId), ctx.driver, async (dir) => {
      const fresh = requireStory(await loadState(dir), storyId);
      const current = fresh.tasks.find((t) => t.front.id === taskId);
      if (!current) throw new CliError(`Story ${storyId} has no task ${taskId}.`);
      writeTask(dir, fresh.dir, change(fresh, current.front, state.config.areas), current.body);
    });
    if (inactive) {
      try {
        await finishAssignment(ctx.factory.dir, inactive);
        released = true;
      } catch (err) {
        if (!(err instanceof AssignmentLostError)) throw err;
      }
    }
  });
  return { story: storyId, task: taskId, released_inactive_assignment: released };
}

export function registerPlanning(program: Command): void {
  const task = program.command("task").description("Tasks: the work a story is split into.");

  task
    .command("add")
    .description("Add a task to a story.")
    .argument("<story>", "story, e.g. s-7f3a")
    .requiredOption("--title <text>", "title")
    .option("--covers <ac ids>", "acceptance criteria the task covers, comma-separated (default: none)")
    .option("--blocked-by <task ids>", "tasks that have to be closed first, comma-separated")
    .option("--repo <name>", "code repo the task changes")
    .option("--area <name>", "impacted area; repeatable", collect, [] as string[])
    .option("--body-file <path>", "Markdown file with the task's handoff notes")
    .action(async (ref: string, opts: AddOptions) => {
      const { story: storyId, task: extra } = parseRef(ref);
      if (extra) throw new CliError(`Expected a story like ${storyId}, got a task reference ${ref}.`, EXIT.usage);
      const covers = listOf("--covers", opts.covers ?? "", AcId);
      const blockedBy = listOf("--blocked-by", opts.blockedBy ?? "", TaskId);
      const body = opts.bodyFile ? await readBodyFile(opts.bodyFile) : "";
      const ctx = await openContext();
      const added = await withPlanningAssignment(ctx, storyId, async () => {
        const { state } = await loadView(ctx);
        const story = requireStory(state, storyId);
        const next = story.tasks.reduce((n, t) => Math.max(n, taskNumber(t.front.id)), 0) + 1;
        const id = `t${next}`;
        checkCovers(story, covers);
        checkBlockedBy(story, id, blockedBy);
        warnUnknownAreas(opts.area, state.config.areas);
        const front: TaskFront = {
          schema: 1,
          id,
          title: opts.title,
          covers,
          blocked_by: blockedBy,
          repo: opts.repo ?? null,
          impacted_areas: opts.area,
          prs: [],
          closed: null,
        };
        await ctx.factory.write(`pf(${storyId}/${id}): add task`, ctx.driver, (dir) => {
          if (existsSync(join(dir, "stories", story.dir, "tasks", `${id}.md`))) throw new CliError(`${storyId}/${id} already exists.`);
          writeTask(dir, story.dir, front, body);
        });
        return id;
      });
      print({ story: storyId, task: added }, `Added ${storyId}/${added}: ${opts.title}`);
    });

  task
    .command("edit")
    .description("Change a task's title, covered criteria, blockers, repo or impacted areas.")
    .argument("<task>", "task, e.g. s-7f3a/t1")
    .option("--title <text>", "new title")
    .option("--covers <ac ids>", "acceptance criteria the task covers, comma-separated")
    .option("--blocked-by <task ids>", "tasks that have to be closed first, comma-separated")
    .option("--repo <name>", "code repo the task changes")
    .option("--area <name>", "impacted area; repeatable, replaces the current list", collect, undefined as string[] | undefined)
    .action(async (ref: string, opts: EditOptions) => {
      if (opts.title === undefined && opts.covers === undefined && opts.blockedBy === undefined && opts.repo === undefined && opts.area === undefined) {
        throw new CliError("Nothing to change: give at least one of --title, --covers, --blocked-by, --repo, --area.", EXIT.usage);
      }
      const covers = opts.covers === undefined ? undefined : listOf("--covers", opts.covers, AcId);
      const blockedBy = opts.blockedBy === undefined ? undefined : listOf("--blocked-by", opts.blockedBy, TaskId);
      const ctx = await openContext();
      const done = await editTask(
        ctx,
        ref,
        (s, t) => `pf(${s}/${t}): edit task`,
        (story, front, areas) => {
          if (covers) checkCovers(story, covers);
          if (blockedBy) checkBlockedBy(story, front.id, blockedBy);
          if (opts.area) warnUnknownAreas(opts.area, areas);
          return {
            ...front,
            title: opts.title ?? front.title,
            covers: covers ?? front.covers,
            blocked_by: blockedBy ?? front.blocked_by,
            repo: opts.repo ?? front.repo,
            impacted_areas: opts.area ?? front.impacted_areas,
          };
        },
        false,
      );
      print({ story: done.story, task: done.task }, `Edited ${done.story}/${done.task}.`);
    });

  for (const [name, outcome, verb] of [
    ["drop", "dropped", "Dropped"],
    ["close", "done", "Closed"],
  ] as const) {
    task
      .command(name)
      .description(name === "drop" ? "Drop a task that will not be done." : "Close a task as done.")
      .argument("<task>", "task, e.g. s-7f3a/t1")
      .action(async (ref: string) => {
        const ctx = await openContext();
        const done = await editTask(
          ctx,
          ref,
          (s, t) => `pf(${s}/${t}): ${name} task`,
          (_story, front) => {
            if (front.closed) throw new CliError(`${front.id} is already closed (${front.closed.outcome}).`);
            return { ...front, closed: { at: iso(now()), by: ctx.driver, outcome } };
          },
          true,
        );
        print({ story: done.story, task: done.task, outcome, released_inactive_assignment: done.released_inactive_assignment }, `${verb} ${done.story}/${done.task}.`);
      });
  }
}
