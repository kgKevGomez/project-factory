import type { FeatureSummary, ProjectExport, StorySummary, StoryStatus, TaskSummary } from "@pf/schema";
import { effectiveTaskStatus, type TaskState } from "./time.ts";

export interface Edge {
  from: string;
  to: string;
}

export interface GraphTaskNode {
  /** `<story>/<task>` */
  id: string;
  story: string;
  task: TaskSummary;
}

export interface GraphStoryNode {
  id: string;
  story: StorySummary;
  tasks: GraphTaskNode[];
  /** Edges between this story's tasks, from the task that blocks to the task it blocks. */
  taskEdges: Edge[];
  /** A done story shown because the selected story depends on it: a compact node with no tasks. */
  done: boolean;
}

export interface GraphModel {
  stories: GraphStoryNode[];
  /** `depends_on`: from the story that must be done first to the story that waits. */
  storyEdges: Edge[];
  /** Node IDs: a story ID, or `<story>/<task>`. */
  upstream(id: string): Set<string>;
  downstream(id: string): Set<string>;
  /** Cancelled stories in the project, shown or not. */
  cancelled: number;
}

export function taskNodeId(story: string, task: string): string {
  return `${story}/${task}`;
}

export interface GraphOptions {
  showCancelled: boolean;
  /** The selected story: the done stories it depends on, directly or through other done stories, are shown too. */
  reveal?: string | null;
}

/** The done stories `id` depends on, directly and through other done stories. */
export function donePrerequisites(stories: readonly StorySummary[], id: string): string[] {
  const byId = new Map(stories.map((s) => [s.id, s]));
  const out: string[] = [];
  const seen = new Set<string>();
  const visit = (sid: string) => {
    for (const d of byId.get(sid)?.depends_on ?? []) {
      const dep = byId.get(d);
      if (!dep || dep.status !== "done" || seen.has(d)) continue;
      seen.add(d);
      out.push(d);
      visit(d);
    }
  };
  visit(id);
  return out;
}

/** The stories on the canvas: not done and not cancelled unless `showCancelled`. */
export function visibleStories(stories: StorySummary[], opts: GraphOptions): StorySummary[] {
  return stories.filter((s) => (s.status === "cancelled" ? opts.showCancelled : s.status !== "done"));
}

function closure(start: string, next: Map<string, string[]>): Set<string> {
  const seen = new Set<string>();
  const stack = [...(next.get(start) ?? [])];
  while (stack.length > 0) {
    const n = stack.pop();
    if (n === undefined || seen.has(n)) continue;
    seen.add(n);
    stack.push(...(next.get(n) ?? []));
  }
  return seen;
}

export function buildGraph(project: Pick<ProjectExport, "stories">, opts: GraphOptions): GraphModel {
  const active = visibleStories(project.stories, opts);
  const revealed = opts.reveal && active.some((s) => s.id === opts.reveal) ? new Set(donePrerequisites(project.stories, opts.reveal)) : new Set<string>();
  const shown = project.stories.filter((s) => (s.status === "done" ? revealed.has(s.id) : active.includes(s)));
  const ids = new Set(shown.map((s) => s.id));
  const stories: GraphStoryNode[] = shown.map((story) => {
    if (story.status === "done") return { id: story.id, story, tasks: [], taskEdges: [], done: true };
    const tasks = story.tasks.map((task) => ({ id: taskNodeId(story.id, task.id), story: story.id, task }));
    const known = new Set(story.tasks.map((t) => t.id));
    const taskEdges: Edge[] = [];
    for (const t of story.tasks) {
      for (const b of t.blocked_by) if (known.has(b)) taskEdges.push({ from: taskNodeId(story.id, b), to: taskNodeId(story.id, t.id) });
    }
    return { id: story.id, story, tasks, taskEdges, done: false };
  });
  const storyEdges: Edge[] = [];
  // A shown done story only leads into the selected story or another shown done story.
  for (const s of shown) {
    for (const d of s.depends_on) {
      if (!ids.has(d)) continue;
      if (revealed.has(d) && s.id !== opts.reveal && !revealed.has(s.id)) continue;
      storyEdges.push({ from: d, to: s.id });
    }
  }

  const waitsOn = new Map<string, string[]>();
  const waitedBy = new Map<string, string[]>();
  const link = (e: Edge) => {
    waitsOn.set(e.to, [...(waitsOn.get(e.to) ?? []), e.from]);
    waitedBy.set(e.from, [...(waitedBy.get(e.from) ?? []), e.to]);
  };
  for (const e of storyEdges) link(e);
  for (const s of stories) for (const e of s.taskEdges) link(e);
  const owner = new Map<string, string>();
  for (const s of stories) for (const t of s.tasks) owner.set(t.id, s.id);

  // A task also waits on whatever its story waits on, and whatever waits on its story waits on it.
  const reach = (id: string, edges: Map<string, string[]>): Set<string> => {
    const out = closure(id, edges);
    const story = owner.get(id);
    if (story) for (const n of closure(story, edges)) out.add(n);
    return out;
  };
  return {
    stories,
    storyEdges,
    upstream: (id) => reach(id, waitsOn),
    downstream: (id) => reach(id, waitedBy),
    cancelled: project.stories.filter((s) => s.status === "cancelled").length,
  };
}

/** Everything lit when `id` is selected: the node itself, what it waits on, what waits on it, and the story that holds a task. */
export function relatedNodes(model: GraphModel, id: string): Set<string> {
  const out = new Set<string>([id, ...model.upstream(id), ...model.downstream(id)]);
  const slash = id.indexOf("/");
  if (slash !== -1) out.add(id.slice(0, slash));
  return out;
}

const FINISHED = new Set(["done", "cancelled"]);

/** True when work on the story is still to do. */
export function isUnfinished(story: Pick<StorySummary, "status">): boolean {
  return !FINISHED.has(story.status);
}

/** How many unfinished stories wait on this one, directly or through others. Zero once the story itself is finished. */
export function blocksCount(model: GraphModel, id: string): number {
  const self = model.stories.find((s) => s.id === id);
  if (!self || !isUnfinished(self.story)) return 0;
  const open = new Set(model.stories.filter((s) => isUnfinished(s.story)).map((s) => s.id));
  let n = 0;
  for (const d of model.downstream(id)) if (open.has(d)) n++;
  return n;
}

/**
 * The longest chain of unfinished stories linked by dependencies, first to last, or an empty list when no two
 * unfinished stories depend on each other. Ties go to the chain that starts with the lowest story ID.
 */
export function criticalChain(model: GraphModel): string[] {
  const open = new Set(model.stories.filter((s) => isUnfinished(s.story)).map((s) => s.id));
  const next = new Map<string, string[]>();
  for (const e of model.storyEdges) {
    if (open.has(e.from) && open.has(e.to)) next.set(e.from, [...(next.get(e.from) ?? []), e.to]);
  }
  const best = new Map<string, string[]>();
  const visiting = new Set<string>();
  const longest = (id: string): string[] => {
    const known = best.get(id);
    if (known) return known;
    if (visiting.has(id)) return [id];
    visiting.add(id);
    let tail: string[] = [];
    for (const n of [...(next.get(id) ?? [])].sort()) {
      const c = longest(n);
      if (c.length > tail.length) tail = c;
    }
    visiting.delete(id);
    const chain = [id, ...tail];
    best.set(id, chain);
    return chain;
  };
  let out: string[] = [];
  for (const id of [...open].sort()) {
    const c = longest(id);
    if (c.length > out.length) out = c;
  }
  return out.length >= 2 ? out : [];
}

/** `from>to` keys of the edges along `chain`. */
export function chainEdgeKeys(chain: readonly string[]): Set<string> {
  const keys = new Set<string>();
  for (let i = 1; i < chain.length; i++) keys.add(`${chain[i - 1]}>${chain[i]}`);
  return keys;
}

export interface TaskSegment {
  /** `draft` stands for tasks with no state worth showing (their story is a draft). */
  status: TaskState | "draft";
  count: number;
}

const TASK_ORDER: readonly TaskSegment["status"][] = ["done", "in_review", "assigned", "inactive", "ready_to_start", "blocked", "dropped", "draft"];

/** Task counts by effective state, in the order the task bar draws them. States with no task are left out. */
export function taskSegments(tasks: readonly TaskSummary[], nowMs: number): TaskSegment[] {
  const counts = new Map<TaskSegment["status"], number>();
  for (const t of tasks) {
    const s = effectiveTaskStatus(t, nowMs) ?? "draft";
    counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  return TASK_ORDER.flatMap((status) => {
    const count = counts.get(status) ?? 0;
    return count > 0 ? [{ status, count }] : [];
  });
}

/** Tasks that are finished for good: done or dropped. */
export function closedTasks(tasks: readonly TaskSummary[]): number {
  return tasks.filter((t) => t.status === "done" || t.status === "dropped").length;
}

// ---- collapsed and expanded stories ----

/** Every story starts collapsed; the query holds the ones opened. Stories with no tasks never open. */
export function openStories(model: GraphModel, openRaw: string | undefined): Set<string> {
  const asked = new Set((openRaw ?? "").split(",").filter(Boolean));
  return new Set(model.stories.filter((s) => s.tasks.length > 0 && asked.has(s.id)).map((s) => s.id));
}

/** The `open` query value for the stories in `want`. */
export function openValue(want: Iterable<string>): string | null {
  return [...want].join(",") || null;
}

// ---- groups: frames on the canvas ----

export type GroupMode = "feature" | "state";
export type FeatureState = "done" | "active" | "blocked" | "ready" | "draft" | "empty";
export type StateKey = "done" | "active" | "ready" | "blocked" | "draft" | "cancelled";

/**
 * A Feature's state, from its stories: done when every story that is not cancelled is done; active when any is in
 * progress or in review; blocked when none is under way and one is blocked; ready when one is ready; otherwise draft.
 * No stories at all is empty.
 */
export function featureState(stories: readonly Pick<StorySummary, "status">[]): FeatureState {
  const live = stories.filter((s) => s.status !== "cancelled");
  if (stories.length === 0) return "empty";
  if (live.length === 0) return "draft";
  if (live.every((s) => s.status === "done")) return "done";
  const has = (...st: StoryStatus[]) => live.some((s) => st.includes(s.status));
  if (has("in_progress", "in_review")) return "active";
  if (has("blocked")) return "blocked";
  if (has("ready")) return "ready";
  return "draft";
}

export const STATE_LABELS: Record<FeatureState, string> = {
  done: "Done",
  active: "Active",
  blocked: "Blocked",
  ready: "Ready to start",
  draft: "Draft",
  empty: "Empty",
};

/** The `st-<status>` tone class that draws a state's mark. */
export function stateTone(state: FeatureState | StateKey): string {
  if (state === "active") return "st-in_progress";
  if (state === "empty") return "tone-neutral";
  return `st-${state}`;
}

export function storyStateKey(status: StoryStatus): StateKey {
  return status === "in_progress" || status === "in_review" ? "active" : status;
}

export interface GraphGroup {
  /** The test id suffix: a Feature ID, `none`, or a state key. */
  id: string;
  /** The value of the `sel` query when the frame is selected. */
  sel: string;
  title: string;
  state: FeatureState | StateKey;
  /** Shown stories, in project order. */
  stories: string[];
  feature: FeatureSummary | null;
  /** Feature frames: stories that are not cancelled, and how many of them are done. */
  total: number;
  done: number;
  /** Story counts by status for the progress bar. */
  segments: { status: StoryStatus; count: number }[];
}

const STORY_ORDER: readonly StoryStatus[] = ["done", "in_review", "in_progress", "ready", "blocked", "draft", "cancelled"];

function segmentsOf(stories: readonly Pick<StorySummary, "status">[]): GraphGroup["segments"] {
  return STORY_ORDER.flatMap((status) => {
    const count = stories.filter((s) => s.status === status).length;
    return count > 0 ? [{ status, count }] : [];
  });
}

const STATE_ORDER: readonly StateKey[] = ["done", "active", "ready", "blocked", "draft", "cancelled"];
const STATE_TITLES: Record<StateKey, string> = { done: "Done", active: "Active", ready: "Ready to start", blocked: "Blocked", draft: "Draft", cancelled: "Cancelled" };

/**
 * The frames of the canvas. By Feature: one per Feature that has no stories at all or at least one shown, in the order
 * of `features`, then "No Feature" when a shown story has none. By state: Active, Ready to start, Blocked, Draft,
 * Cancelled, leaving out the empty ones (done stories are not on the canvas).
 */
export function groupStories(model: GraphModel, project: Pick<ProjectExport, "stories" | "features">, mode: GroupMode): GraphGroup[] {
  const shown = model.stories.map((n) => n.story);
  if (mode === "state") {
    return STATE_ORDER.flatMap((key) => {
      const stories = shown.filter((s) => storyStateKey(s.status) === key);
      if (stories.length === 0) return [];
      return [{ id: key, sel: `group:${key}`, title: STATE_TITLES[key], state: key, stories: stories.map((s) => s.id), feature: null, total: stories.length, done: 0, segments: [] }];
    });
  }
  const known = new Set(project.features.map((f) => f.id));
  const groups: GraphGroup[] = [];
  for (const f of project.features) {
    const all = project.stories.filter((s) => s.feature === f.id);
    const mine = shown.filter((s) => s.feature === f.id);
    if (all.length > 0 && mine.length === 0) continue;
    const live = all.filter((s) => s.status !== "cancelled");
    groups.push({
      id: f.id,
      sel: `group:${f.id}`,
      title: f.title,
      state: featureState(all),
      stories: mine.map((s) => s.id),
      feature: f,
      total: live.length,
      done: live.filter((s) => s.status === "done").length,
      segments: segmentsOf(live),
    });
  }
  const none = shown.filter((s) => s.feature === null || !known.has(s.feature));
  if (none.length > 0) {
    const live = none.filter((s) => s.status !== "cancelled");
    groups.push({
      id: "none",
      sel: "group:none",
      title: "No Feature",
      state: featureState(none),
      stories: none.map((s) => s.id),
      feature: null,
      total: live.length,
      done: live.filter((s) => s.status === "done").length,
      segments: segmentsOf(live),
    });
  }
  return groups;
}

const DAY_MS = 86_400_000;

/** "due 2026-12-19, in 10 days"; `late` when the date has passed and the Feature is not done. */
export function dueText(targetDate: string, nowMs: number, state: FeatureState): { text: string; late: boolean } {
  const days = Math.round((Date.parse(`${targetDate}T00:00:00Z`) - Math.floor(nowMs / DAY_MS) * DAY_MS) / DAY_MS);
  const n = Math.abs(days);
  const when = days === 0 ? "today" : days === 1 ? "tomorrow" : days === -1 ? "yesterday" : days > 0 ? `in ${n} days` : `${n} days ago`;
  return { text: `due ${targetDate}, ${when}`, late: days < 0 && state !== "done" };
}
