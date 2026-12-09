// Work: tasks, start, renew, finish, assignments (SPEC.md sections 8, 10 and 11).
import { readFile } from "node:fs/promises";
import type { Command } from "commander";
import { captureSessions, liveModel } from "@pf/capture";
import {
  AssignmentLostError,
  AssignmentTakenError,
  NotInactiveError,
  clearBinding,
  finishAssignment,
  findStory,
  hostName,
  isInactive,
  iso,
  lifetimeMinutes,
  loadState,
  newEvidenceId,
  now,
  readBinding,
  renewAssignment,
  startAssignment,
  takeOverAssignment,
  writeBinding,
  writeEvidence,
  writePlan,
  writeSession,
  writeTask,
} from "@pf/core";
import {
  type AcceptedOverlap,
  type Assignment,
  type Evidence,
  EXPIRY_GRACE_MS,
  type ExportAssignment,
  type Overlap,
  PLANNING_TASK,
  type SessionOutcome,
} from "@pf/schema";
import { type Context, type View, loadView, openContext, parseRef, renewBound, worktreeRoot } from "../context.ts";
import { CliError, EXIT, canAsk, confirm, print, table, warn } from "../output.ts";
import { withPlanningAssignment } from "../planning.ts";
import {
  clearPending,
  codeFacts,
  allEvidenceIds,
  allSessionIds,
  boundWorktree,
  lostError,
  lookupHeld,
  parseOutcome,
  placeArtifact,
  readPending,
  readPendingPlan,
  requireStory,
  requireTask,
  sessionRecord,
  taskNumber,
  uniqueSessionId,
} from "../work/shared.ts";

interface TaskRow {
  story: string;
  task: string;
  title: string;
  status: string;
  priority: number;
  repo: string | null;
  impacted_areas: string[];
  ready_to_start: boolean;
  overlaps: Overlap[];
  assignment: { driver: string; model: string | null; expires_at: string } | null;
}

function taskRows(view: View, storyFilter: string | undefined): TaskRow[] {
  const { state, derived } = view;
  if (storyFilter !== undefined) requireStory(state, storyFilter);
  const stories = state.stories
    .filter((s) => storyFilter === undefined || s.front.id === storyFilter)
    .sort((a, b) => a.front.priority - b.front.priority || a.front.id.localeCompare(b.front.id));
  const rows: TaskRow[] = [];
  for (const s of stories) {
    const tasks = [...s.tasks].sort((a, b) => taskNumber(a.front.id) - taskNumber(b.front.id));
    for (const t of tasks) {
      const a = derived.assignmentFor(s.front.id, t.front.id);
      rows.push({
        story: s.front.id,
        task: t.front.id,
        title: t.front.title,
        status: derived.taskStatus(s.front.id, t.front.id),
        priority: s.front.priority,
        repo: t.front.repo,
        impacted_areas: t.front.impacted_areas,
        ready_to_start: derived.isReadyToStart(s.front.id, t.front.id),
        overlaps: derived.overlapsFor(s.front.id, t.front.id),
        assignment: a ? { driver: a.payload.driver, model: a.payload.model, expires_at: a.payload.expires_at } : null,
      });
    }
  }
  return rows;
}

function overlapMarks(overlaps: Overlap[]): string {
  const seen = new Set<string>();
  const marks: string[] = [];
  for (const o of overlaps) {
    const mark = `(overlaps ${o.with}, ${o.driver})`;
    if (!seen.has(mark)) {
      seen.add(mark);
      marks.push(mark);
    }
  }
  return marks.join(" ");
}

function tasksTable(rows: TaskRow[]): string {
  if (rows.length === 0) return "No tasks.";
  const header = ["TASK", "TITLE", "STATUS", "REPO", "IMPACTED AREAS", "DRIVER", "AGENT", ""];
  const body = rows.map((r) => [
    `${r.story}/${r.task}`,
    r.title,
    r.status,
    r.repo ?? "-",
    r.impacted_areas.join(",") || "-",
    r.assignment?.driver ?? "",
    r.assignment ? (r.assignment.model ?? "-") : "",
    overlapMarks(r.overlaps),
  ]);
  return table([header, ...body]);
}

async function tasksCommand(opts: { readyToStart?: boolean; story?: string }): Promise<void> {
  const ctx = await openContext();
  const view = await loadView(ctx);
  let rows = taskRows(view, opts.story);
  if (opts.readyToStart) {
    const order = new Map(view.derived.readyToStart().map((r, i) => [`${r.story.front.id}/${r.task.front.id}`, i]));
    rows = rows.filter((r) => r.ready_to_start).sort((a, b) => (order.get(`${a.story}/${a.task}`) ?? 0) - (order.get(`${b.story}/${b.task}`) ?? 0));
  }
  print({ tasks: rows }, () => tasksTable(rows));
}

function overlapLines(overlaps: Overlap[]): string {
  return overlaps.map((o) => `  ${o.area}: ${o.with} (${o.driver})`).join("\n");
}

function refuseUnstartable(view: View, storyId: string, taskId: string | null): void {
  const { state, derived } = view;
  const story = requireStory(state, storyId);
  switch (derived.storyStatus(storyId)) {
    case "draft":
      throw new CliError(`Story ${storyId} is not ready. Run \`pf story ready ${storyId}\` first.`);
    case "blocked":
      throw new CliError(`Story ${storyId} is blocked by ${derived.blockedByStories(storyId).join(", ")}.`);
    case "done":
      throw new CliError(`Story ${storyId} is done.`);
    case "cancelled":
      throw new CliError(`Story ${storyId} is cancelled.`);
    default:
      break;
  }
  if (taskId === null) return;
  const task = story.tasks.find((t) => t.front.id === taskId);
  if (!task) throw new CliError(`Story ${storyId} has no task ${taskId}.`);
  const status = derived.taskStatus(storyId, taskId);
  if (status === "done" || status === "dropped") throw new CliError(`Task ${storyId}/${taskId} is closed (${status}).`);
  if (status === "blocked") {
    const open = task.front.blocked_by.filter((id) => !story.tasks.find((t) => t.front.id === id)?.front.closed);
    throw new CliError(`Task ${storyId}/${taskId} is blocked by ${open.join(", ")}.`);
  }
}

async function createFirstTask(ctx: Context, storyId: string): Promise<void> {
  await withPlanningAssignment(ctx, storyId, async () => {
    const state = await ctx.factory.load();
    const story = requireStory(state, storyId);
    if (story.tasks.length > 0) return;
    await ctx.factory.write(`pf(${storyId}/t1): add task`, ctx.driver, (dir) => {
      writeTask(
        dir,
        story.dir,
        {
          schema: 1,
          id: "t1",
          title: story.front.title,
          covers: story.front.acceptance.map((ac) => ac.id),
          blocked_by: [],
          repo: null,
          impacted_areas: [],
          prs: [],
          closed: null,
        },
        "",
      );
    });
  });
}

interface StartResult {
  story: string;
  task: string;
  expires_at: string;
  model: string | null;
  took_over_from: string | null;
  accepted_overlaps: AcceptedOverlap[];
  already_started: boolean;
}

function startResult(a: Assignment, alreadyStarted: boolean): StartResult {
  const p = a.payload;
  return {
    story: p.story,
    task: p.task,
    expires_at: p.expires_at,
    model: p.model,
    took_over_from: p.took_over_from,
    accepted_overlaps: p.accepted_overlaps,
    already_started: alreadyStarted,
  };
}

/** Renew an assignment this worktree holds and (re)write its binding. */
async function renewAndBind(ctx: Context, worktree: string, held: Assignment, minutes: number, model: string | null): Promise<Assignment> {
  let renewed: Assignment;
  try {
    renewed = await renewAssignment(ctx.factory.dir, held, { lifetimeMinutes: minutes, model: model ?? undefined });
  } catch (err) {
    if (err instanceof AssignmentLostError) {
      throw new CliError(`This worktree's assignment on ${held.payload.story}/${held.payload.task} is no longer held.`, EXIT.lost);
    }
    throw err;
  }
  await writeBinding(worktree, {
    factory: ctx.remote,
    story: held.payload.story,
    task: held.payload.task,
    commit: renewed.commit,
    assigned_at: held.payload.assigned_at,
  });
  return renewed;
}

async function startCommand(ref: string, opts: { acceptOverlap?: boolean; takeOver?: boolean }): Promise<void> {
  const target = parseRef(ref);
  const ctx = await openContext();
  const worktree = await worktreeRoot(ctx.cwd);
  if (!worktree) throw new CliError("pf start must run inside a git worktree of the code repo.");
  let view = await loadView(ctx);
  let storyRecord = requireStory(view.state, target.story);
  let taskId = target.task;
  if (taskId === null) {
    if (storyRecord.tasks.length > 0) {
      const names = [...storyRecord.tasks].sort((a, b) => taskNumber(a.front.id) - taskNumber(b.front.id)).map((t) => `${target.story}/${t.front.id}`);
      throw new CliError(`Story ${target.story} has tasks; name one of them: ${names.join(", ")}.`, EXIT.usage);
    }
    taskId = "t1";
  }
  refuseUnstartable(view, target.story, storyRecord.tasks.length === 0 ? null : taskId);
  const name = `${target.story}/${taskId}`;
  const model = await liveModel(worktree);
  const minutes = lifetimeMinutes(view.state.config);

  const binding = await readBinding(worktree);
  if (binding) {
    if (binding.factory !== ctx.remote) {
      throw new CliError(`This worktree is bound to ${binding.story}/${binding.task} in another project factory (${binding.factory}).`);
    }
    const { held } = await lookupHeld(ctx, binding);
    if (!held) {
      await clearBinding(worktree);
      await clearPending(worktree);
    } else if (binding.story !== target.story || binding.task !== taskId) {
      throw new CliError(`This worktree is already bound to ${binding.story}/${binding.task}. Run \`pf finish\` there first.`);
    } else {
      const renewed = await renewAndBind(ctx, worktree, held, minutes, model);
      const result = startResult(renewed, true);
      print(result, `Already started ${name}; renewed until ${result.expires_at}.`);
      return;
    }
  }

  if (storyRecord.tasks.length === 0) {
    await createFirstTask(ctx, target.story);
    view = await loadView(ctx);
    storyRecord = requireStory(view.state, target.story);
    if (!storyRecord.tasks.some((t) => t.front.id === "t1")) {
      const names = storyRecord.tasks.map((t) => `${target.story}/${t.front.id}`);
      throw new CliError(`Story ${target.story} has tasks; name one of them: ${names.join(", ")}.`, EXIT.usage);
    }
    refuseUnstartable(view, target.story, taskId);
  }

  const existing = view.derived.assignmentFor(target.story, taskId);
  if (existing) {
    const mine = existing.payload;
    if (mine.driver === ctx.driver && mine.worktree === worktree && mine.host === hostName()) {
      const adopted = await renewAndBind(ctx, worktree, existing, minutes, model);
      const result = startResult(adopted, true);
      print(result, `Already started ${name}; renewed until ${result.expires_at}.`);
      return;
    }
    const holder = existing.payload.driver;
    if (!isInactive(existing.payload, view.at)) {
      throw new CliError(
        opts.takeOver
          ? `${name} is still live: held by ${holder} until ${existing.payload.expires_at}. Only an inactive assignment can be taken over.`
          : `${name} is held by ${holder} until ${existing.payload.expires_at}.`,
        EXIT.taken,
        { held_by: holder },
      );
    }
    if (!opts.takeOver) {
      throw new CliError(`${name} is inactive: ${holder}'s assignment expired at ${existing.payload.expires_at}. It can be taken over with --take-over.`, EXIT.taken, {
        held_by: holder,
      });
    }
  }

  const overlaps = view.derived.overlapsFor(target.story, taskId);
  let accepted: AcceptedOverlap[] = [];
  if (overlaps.length > 0) {
    let ok = Boolean(opts.acceptOverlap);
    if (!ok && canAsk()) {
      console.error(`${name} shares impacted areas with tasks in progress:\n${overlapLines(overlaps)}`);
      ok = await confirm("Start anyway?");
    }
    if (!ok) {
      throw new CliError(`${name} overlaps with tasks in progress:\n${overlapLines(overlaps)}\nThe driver decides: run again with --accept-overlap to start anyway.`, EXIT.driverDecision, {
        overlaps,
      });
    }
    accepted = overlaps.map((o) => ({ area: o.area, with: o.with, by: ctx.driver }));
  }

  const input = {
    story: target.story,
    task: taskId,
    driver: ctx.driver,
    worktree,
    lifetimeMinutes: minutes,
    model,
    acceptedOverlaps: accepted,
  };
  let assignment: Assignment;
  try {
    assignment = existing && opts.takeOver ? await takeOverAssignment(ctx.factory.dir, input) : await startAssignment(ctx.factory.dir, input);
  } catch (err) {
    if (err instanceof AssignmentTakenError || err instanceof NotInactiveError) {
      const holder = err.current?.payload.driver ?? null;
      throw new CliError(`${name} is held by ${holder ?? "someone else"}.`, EXIT.taken, { held_by: holder });
    }
    throw err;
  }
  await writeBinding(worktree, { factory: ctx.remote, story: target.story, task: taskId, commit: assignment.commit, assigned_at: assignment.payload.assigned_at });
  await clearPending(worktree);
  const result = startResult(assignment, false);
  print(result, () => {
    const lines = [`Started ${name} until ${result.expires_at}.`];
    if (result.took_over_from) lines.push(`Took over from ${result.took_over_from}.`);
    if (accepted.length > 0) lines.push(`Accepted overlaps:\n${overlapLines(accepted.map((o) => ({ ...o, driver: ctx.driver })))}`);
    return lines.join("\n");
  });
}

async function renewCommand(): Promise<void> {
  const ctx = await openContext();
  let renewed: Assignment | null;
  try {
    renewed = await renewBound(ctx);
  } catch (err) {
    if (err instanceof AssignmentLostError) throw new CliError("This worktree's assignment is no longer held.", EXIT.lost);
    throw err;
  }
  if (!renewed) throw new CliError("This worktree is not bound to a task in this project factory. Run `pf start <story>/<task>` first.");
  const p = renewed.payload;
  print({ story: p.story, task: p.task, expires_at: p.expires_at, model: p.model }, `Renewed ${p.story}/${p.task} until ${p.expires_at}.`);
}

/** Release the assignment (when still held), then clear the binding and the pending files. */
async function release(ctx: Context, worktree: string, name: string, held: Assignment | null): Promise<void> {
  if (held) {
    try {
      await finishAssignment(ctx.factory.dir, held);
    } catch (err) {
      if (!(err instanceof AssignmentLostError)) throw err;
      warn(`${name} was recorded, but its assignment was no longer held when it was released.`);
    }
  }
  await clearBinding(worktree);
  await clearPending(worktree);
}

async function finishCommand(opts: { outcome: string; notes?: string; notesFile?: string }): Promise<void> {
  const outcome: SessionOutcome = parseOutcome(opts.outcome);
  if (opts.notes !== undefined && opts.notesFile !== undefined) throw new CliError("Give --notes or --notes-file, not both.", EXIT.usage);
  const notes = opts.notesFile !== undefined ? (await readFile(opts.notesFile, "utf8")).trim() : (opts.notes ?? null);

  const ctx = await openContext();
  const { worktree, binding } = await boundWorktree(ctx);
  const { held, current } = await lookupHeld(ctx, binding);
  const view = await loadView(ctx);
  const { story, task } = requireTask(view.state, binding.story, binding.task);
  const name = `${binding.story}/${binding.task}`;

  const recorded = story.sessions.filter((x) => x.task === binding.task && x.driver === ctx.driver && x.assignment.assigned_at === binding.assigned_at);
  if (recorded.length > 0) {
    await release(ctx, worktree, name, held);
    const ids = recorded.map((x) => x.id);
    const evidence = story.evidence.filter((e) => e.produced_by.session !== null && ids.includes(e.produced_by.session)).map((e) => e.id);
    const missing = recorded.flatMap((x) => x.missing_report_acs);
    const closed = task.front.closed !== null;
    print(
      { story: binding.story, task: binding.task, sessions: ids, evidence, missing_report_acs: missing, task_closed: closed },
      `Finished ${name}: it was already recorded as ${ids.join(", ")}; released the assignment.`,
    );
    return;
  }
  if (!held) throw lostError(binding, current);
  const assignment = held;

  const finishedAt = now();
  const captured = await captureSessions(worktree, { from: new Date(binding.assigned_at), to: finishedAt });
  const plan = await readPendingPlan(worktree);
  const pending = await readPending(worktree);
  const prs = task.front.prs.map((p) => p.url);
  const code = await codeFacts(worktree, assignment.payload.assigned_at, ctx.repo, prs);

  const assignedDate = new Date(assignment.payload.assigned_at);
  const transcripts = captured.length > 0 ? captured : [null];
  const takenSessions = allSessionIds(view.state);
  const ids = transcripts.map((c) => uniqueSessionId(assignedDate, c?.transcriptId ?? null, takenSessions));
  const lastId = ids[ids.length - 1] as string;

  const reported = new Set([...story.evidence.filter((e) => e.produced_by.type === "agent").map((e) => e.ac), ...pending.map((p) => p.ac)]);
  const missing = task.front.covers.filter((ac) => !reported.has(ac));

  const taken = allEvidenceIds(view.state);
  const items: Evidence[] = pending.map((item) => {
    const id = newEvidenceId(item.ac, taken);
    taken.add(id);
    return { ...item, schema: 1, id, produced_by: { type: "agent", session: lastId, who: ctx.driver }, created_at: iso(finishedAt) };
  });

  const sessions = transcripts.map((c, i) =>
    sessionRecord(
      {
        id: ids[i] as string,
        story: binding.story,
        task: binding.task,
        driver: ctx.driver,
        outcome,
        notes,
        assignment: {
          assigned_at: assignment.payload.assigned_at,
          finished_at: iso(finishedAt),
          took_over_from: assignment.payload.took_over_from,
          accepted_overlaps: assignment.payload.accepted_overlaps,
        },
        code,
        plan: plan !== null && i === transcripts.length - 1 ? `${lastId}.plan.md` : null,
        missing: i === transcripts.length - 1 ? missing : [],
      },
      c,
    ),
  );

  let taskClosed = false;
  await ctx.factory.write(`pf(${name}): finish task (${outcome})`, ctx.driver, async (dir) => {
    for (const s of sessions) writeSession(dir, story.dir, s);
    if (plan !== null) writePlan(dir, story.dir, lastId, plan);
    for (const e of items) writeEvidence(dir, story.dir, { ...e, artifact: await placeArtifact(dir, story.dir, e.id, e.artifact) });
    if (outcome !== "completed") return;
    const fresh = findStory(await loadState(dir), binding.story)?.tasks.find((t) => t.front.id === binding.task);
    if (fresh && !fresh.front.closed && fresh.front.prs.every((p) => p.merged_sha !== null)) {
      writeTask(dir, story.dir, { ...fresh.front, closed: { at: iso(finishedAt), by: ctx.driver, outcome: "done" } }, fresh.body);
      taskClosed = true;
    }
  });

  await release(ctx, worktree, name, assignment);

  const result = {
    story: binding.story,
    task: binding.task,
    sessions: ids,
    evidence: items.map((e) => e.id),
    missing_report_acs: missing,
    task_closed: taskClosed,
  };
  print(result, () => {
    const lines = [
      `Finished ${name} (${outcome}): ${ids.length} session record${ids.length === 1 ? "" : "s"}, ${items.length} evidence item${items.length === 1 ? "" : "s"}.`,
    ];
    if (missing.length > 0) lines.push(`The agent completion report has no item for: ${missing.join(", ")}.`);
    lines.push(taskClosed ? `Task ${name} is closed.` : `Task ${name} stays open.`);
    return lines.join("\n");
  });
}

function exportAssignment(a: Assignment, at: Date): ExportAssignment {
  const p = a.payload;
  return {
    story: p.story,
    task: p.task,
    planning: p.task === PLANNING_TASK,
    driver: p.driver,
    host: p.host,
    model: p.model,
    assigned_at: p.assigned_at,
    expires_at: p.expires_at,
    inactive: at.getTime() > Date.parse(p.expires_at) + EXPIRY_GRACE_MS,
    took_over_from: p.took_over_from,
    accepted_overlaps: p.accepted_overlaps,
  };
}

async function assignmentsCommand(): Promise<void> {
  const ctx = await openContext();
  const view = await loadView(ctx);
  const list = view.state.assignments
    .map((a) => exportAssignment(a, view.at))
    .sort((a, b) => a.story.localeCompare(b.story) || a.task.localeCompare(b.task));
  print({ assignments: list }, () => {
    if (list.length === 0) return "No assignments.";
    const rows = list.map((a) => [
      `${a.story}/${a.task}`,
      a.inactive ? "inactive" : "live",
      a.driver,
      a.host,
      a.model ?? "-",
      `until ${a.expires_at}`,
      a.planning ? "(planning)" : "",
    ]);
    return table([["TASK", "STATE", "DRIVER", "HOST", "AGENT", "EXPIRES", ""], ...rows]);
  });
}

export function registerWork(program: Command): void {
  program
    .command("tasks")
    .description("List every task with its status; --ready-to-start lists only tasks that can be started now, by story priority.")
    .option("--ready-to-start", "only tasks that can be started now")
    .option("--story <story>", "only the tasks of this story")
    .action(tasksCommand);

  program
    .command("start")
    .description("Take a task: hold its assignment and bind this worktree to it. A story with no tasks gets t1 covering every acceptance criterion.")
    .argument("<ref>", "story (s-7f3a) or task (s-7f3a/t1)")
    .option("--accept-overlap", "start although the task shares impacted areas with a task in progress")
    .option("--take-over", "take over an inactive assignment; the driver decides this, never the agent")
    .action(startCommand);

  program.command("renew").description("Extend this worktree's assignment.").action(renewCommand);

  program
    .command("finish")
    .description("Record the session, file the plan and the agent completion report, and release the assignment.")
    .requiredOption("--outcome <outcome>", "completed, handed_off, abandoned or failed")
    .option("--notes <text>", "session notes: what slowed you down")
    .option("--notes-file <path>", "read the session notes from a file")
    .action(finishCommand);

  program.command("assignments").description("List live and inactive assignments.").action(assignmentsCommand);
}
