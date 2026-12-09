import type { ExportAssignment, ProjectExport, StorySummary, TaskSummary } from "@pf/schema";
import { effectiveTaskStatus, isInactiveAt, parseTime } from "./time.ts";

/** An assignment this close to its expiry is worth a look. */
export const EXPIRING_SOON_MS = 15 * 60 * 1000;

/**
 * What resolves an item, as a line to copy. The agent runs `pf` itself (start, take over, plan, evidence, finish), so
 * for those steps the line is what the driver tells the agent; only the steps a driver does in a terminal are commands.
 */
export interface AttentionAction {
  by: "agent" | "driver";
  text: string;
}

/** Marking a story ready is the driver's call; the agent runs the step when told to. */
export function readyPrompt(story: string): string {
  return `Mark story ${story} as ready.`;
}

/** What a driver tells an agent to have it take a task; the agent starts it through `pf` before touching code. */
export function startPrompt(story: string, task: string): string {
  return `Work on task ${story}/${task}.`;
}

/** The agent may take over an assignment only when the driver says so, so the line says so. */
export function takeOverPrompt(story: string, task: string): string {
  return `Take over task ${story}/${task} and continue it. I am the driver and I ask for this take over.`;
}

/** In ranking order: what a driver should look at first comes first. */
export const ATTENTION_KINDS = ["inactive", "error", "expiring", "signoff", "review", "unverified", "questions", "warning"] as const;
export type AttentionKind = (typeof ATTENTION_KINDS)[number];
export type AttentionTone = "danger" | "warn" | "review" | "ok" | "info";

/** One thing that waits on a driver, derived from the project export alone. */
export interface AttentionItem {
  /** Stable across exports, for list keys. */
  key: string;
  kind: AttentionKind;
  tone: AttentionTone;
  /** What it is, e.g. "Inactive assignment". */
  title: string;
  story: string | null;
  task: string | null;
  /** The story or task title, or the file a problem is in. */
  subject: string;
  /** One more line of context. */
  detail: string;
  /** What resolves it, when one line does. */
  action: AttentionAction | null;
  /** The driver it concerns most, when there is one. */
  driver: string | null;
  /** When it started (for "inactive for 3h") or is due (for an expiry). */
  at: string | null;
  link: { label: string; url: string } | null;
}

const TONE: Record<AttentionKind, AttentionTone> = {
  inactive: "danger",
  error: "danger",
  expiring: "warn",
  signoff: "ok",
  review: "review",
  unverified: "warn",
  questions: "warn",
  warning: "warn",
};

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

function prLabel(url: string): string {
  const m = /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(url);
  return m ? `${m[1]}#${m[2]}` : url;
}

const CLOSED = new Set<TaskSummary["status"]>(["done", "dropped"]);

/** A story whose work is finished and verified, and that only lacks the driver's sign-off. */
export function awaitsSignoff(story: StorySummary): boolean {
  const acs = story.ac_states;
  return (
    story.status === "in_review" &&
    story.tasks.length > 0 &&
    story.tasks.every((t) => CLOSED.has(t.status)) &&
    acs.verified > 0 &&
    acs.none + acs.reported === 0
  );
}

export function attentionItems(project: ProjectExport, nowMs: number): AttentionItem[] {
  const items: AttentionItem[] = [];
  const stories = new Map(project.stories.map((s) => [s.id, s]));
  const add = (item: Omit<AttentionItem, "tone">) => items.push({ ...item, tone: TONE[item.kind] });

  for (const a of project.assignments) {
    const story = stories.get(a.story);
    const task = story?.tasks.find((t) => t.id === a.task);
    const subject = a.planning ? `Planning ${story?.title ?? a.story}` : (task?.title ?? a.task);
    const who = `${a.driver}, ${a.model ?? "agent not seen yet"}, on ${a.host}`;
    if (isInactiveAt(a, nowMs)) {
      add({
        key: `inactive:${a.story}/${a.task}`,
        kind: "inactive",
        title: "Inactive assignment",
        story: a.story,
        task: a.planning ? null : a.task,
        subject,
        detail: who,
        action: a.planning ? null : { by: "agent", text: takeOverPrompt(a.story, a.task) },
        driver: a.driver,
        at: a.expires_at,
        link: null,
      });
    } else if (parseTime(a.expires_at) - nowMs <= EXPIRING_SOON_MS) {
      add({
        key: `expiring:${a.story}/${a.task}`,
        kind: "expiring",
        title: "Assignment about to expire",
        story: a.story,
        task: a.planning ? null : a.task,
        subject,
        detail: `${who}. Any pf step from its worktree renews it`,
        action: null,
        driver: a.driver,
        at: a.expires_at,
        link: null,
      });
    }
  }

  for (const p of project.problems) {
    add({
      key: `${p.severity}:${p.path}:${p.message}`,
      kind: p.severity,
      title: p.severity === "error" ? "Error in the project factory" : "Warning in the project factory",
      story: null,
      task: null,
      subject: p.path,
      detail: p.message,
      action: { by: "driver", text: "pf validate" },
      driver: null,
      at: null,
      link: null,
    });
  }

  for (const story of project.stories) {
    if (story.status === "cancelled" || story.status === "done") continue;
    if (awaitsSignoff(story)) {
      add({
        key: `signoff:${story.id}`,
        kind: "signoff",
        title: "Ready for sign-off",
        story: story.id,
        task: null,
        subject: story.title,
        detail: "Every task is closed and every acceptance criterion is verified",
        action: { by: "driver", text: `pf story signoff ${story.id}` },
        driver: null,
        at: story.last_activity,
        link: null,
      });
    }
    for (const task of story.tasks) {
      if (effectiveTaskStatus(task, nowMs) !== "in_review") continue;
      const waiting = task.prs.filter((p) => p.merged_sha === null && p.state !== "merged" && p.state !== "closed");
      const first = waiting[0];
      add({
        key: `review:${story.id}/${task.id}`,
        kind: "review",
        title: waiting.length > 1 ? "Pull requests waiting for review" : "Pull request waiting for review",
        story: story.id,
        task: task.id,
        subject: task.title,
        detail: waiting.length > 0 ? waiting.map((p) => `${prLabel(p.url)}, ${p.state === "unknown" ? "state unknown" : p.state}`).join("; ") : "Run pf pr sync once its pull requests are merged",
        action: waiting.length > 0 ? null : { by: "driver", text: "pf pr sync" },
        driver: task.assignment?.driver ?? null,
        at: null,
        link: first ? { label: prLabel(first.url), url: first.url } : null,
      });
    }
    if (story.ac_states.reported > 0) {
      const n = story.ac_states.reported;
      add({
        key: `unverified:${story.id}`,
        kind: "unverified",
        title: "Reported, not verified",
        story: story.id,
        task: null,
        subject: story.title,
        detail: `${plural(n, "acceptance criterion has", "acceptance criteria have")} an agent completion report and no verified evidence`,
        action: null,
        driver: null,
        at: null,
        link: null,
      });
    }
    if (story.open_questions > 0 && story.status !== "draft") {
      add({
        key: `questions:${story.id}`,
        kind: "questions",
        title: plural(story.open_questions, "open question", "open questions"),
        story: story.id,
        task: null,
        subject: story.title,
        detail:
          story.status === "ready"
            ? "The story is ready to start with questions unanswered"
            : story.status === "blocked"
              ? "The story is blocked, and has questions unanswered"
              : "Work is under way with questions unanswered",
        action: null,
        driver: null,
        at: null,
        link: null,
      });
    }
  }

  const rank = (i: AttentionItem) => ATTENTION_KINDS.indexOf(i.kind);
  const priority = (i: AttentionItem) => (i.story ? (stories.get(i.story)?.priority ?? 99) : 0);
  return items.sort((a, b) => rank(a) - rank(b) || priority(a) - priority(b) || a.key.localeCompare(b.key));
}

/** Assignments somebody is working under right now, the one expiring first on top. */
export function liveAssignments(project: Pick<ProjectExport, "assignments">, nowMs: number): ExportAssignment[] {
  return project.assignments.filter((a) => !isInactiveAt(a, nowMs)).sort((a, b) => parseTime(a.expires_at) - parseTime(b.expires_at));
}

export interface ReadyTask {
  story: StorySummary;
  task: TaskSummary;
  /** Tasks of the same story that wait on this one. */
  unblocks: string[];
}

/** Tasks an agent can be given now: by story priority, then by how much each unblocks. */
export function readyTasks(project: Pick<ProjectExport, "stories">): ReadyTask[] {
  const out: ReadyTask[] = [];
  for (const story of project.stories) {
    for (const task of story.tasks) {
      if (!task.ready_to_start) continue;
      out.push({ story, task, unblocks: story.tasks.filter((t) => t.blocked_by.includes(task.id) && !CLOSED.has(t.status)).map((t) => t.id) });
    }
  }
  return out.sort(
    (a, b) => a.story.priority - b.story.priority || b.unblocks.length - a.unblocks.length || a.story.id.localeCompare(b.story.id) || a.task.id.localeCompare(b.task.id),
  );
}

/** Every driver the export knows: holders of assignments and drivers with recorded sessions. */
export function driversOf(project: ProjectExport): string[] {
  const set = new Set<string>();
  for (const a of project.assignments) set.add(a.driver);
  for (const d of project.metrics.tokens_by_driver) set.add(d.driver);
  for (const s of project.metrics.sessions) set.add(s.driver);
  return [...set].sort();
}
