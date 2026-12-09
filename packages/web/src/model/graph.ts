import type { ProjectExport, StorySummary, TaskStatus, TaskSummary } from "@pf/schema";
import { effectiveTaskStatus } from "./time.ts";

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
}

export interface GraphModel {
  stories: GraphStoryNode[];
  /** `depends_on`: from the story that must be done first to the story that waits. */
  storyEdges: Edge[];
  /** Node IDs: a story ID, or `<story>/<task>`. */
  upstream(id: string): Set<string>;
  downstream(id: string): Set<string>;
  hiddenDone: number;
}

export function taskNodeId(story: string, task: string): string {
  return `${story}/${task}`;
}

/** Done stories with nothing waiting on them, and cancelled stories, leave the graph unless `showDone`. */
export function visibleStories(stories: StorySummary[], showDone: boolean): StorySummary[] {
  if (showDone) return stories;
  const waiting = new Set<string>();
  for (const s of stories) {
    if (s.status === "done" || s.status === "cancelled") continue;
    for (const d of s.depends_on) waiting.add(d);
  }
  return stories.filter((s) => {
    if (s.status === "cancelled") return false;
    return !(s.status === "done" && !waiting.has(s.id));
  });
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

export function buildGraph(project: Pick<ProjectExport, "stories">, showDone: boolean): GraphModel {
  const shown = visibleStories(project.stories, showDone);
  const ids = new Set(shown.map((s) => s.id));
  const stories: GraphStoryNode[] = shown.map((story) => {
    const tasks = story.tasks.map((task) => ({ id: taskNodeId(story.id, task.id), story: story.id, task }));
    const known = new Set(story.tasks.map((t) => t.id));
    const taskEdges: Edge[] = [];
    for (const t of story.tasks) {
      for (const b of t.blocked_by) if (known.has(b)) taskEdges.push({ from: taskNodeId(story.id, b), to: taskNodeId(story.id, t.id) });
    }
    return { id: story.id, story, tasks, taskEdges };
  });
  const storyEdges: Edge[] = [];
  for (const s of shown) for (const d of s.depends_on) if (ids.has(d)) storyEdges.push({ from: d, to: s.id });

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
    hiddenDone: project.stories.length - shown.length,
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

/** Stories that have no dependency edge in either direction among the shown stories. */
export function unconnectedStories(model: GraphModel): GraphStoryNode[] {
  const linked = new Set<string>();
  for (const e of model.storyEdges) {
    linked.add(e.from);
    linked.add(e.to);
  }
  return model.stories.filter((s) => !linked.has(s.id));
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
  status: TaskStatus;
  count: number;
}

const TASK_ORDER: readonly TaskStatus[] = ["done", "in_review", "assigned", "inactive", "open", "blocked", "dropped"];

/** Task counts by effective status, in the order the task bar draws them. Statuses with no task are left out. */
export function taskSegments(tasks: readonly TaskSummary[], nowMs: number): TaskSegment[] {
  const counts = new Map<TaskStatus, number>();
  for (const t of tasks) {
    const s = effectiveTaskStatus(t, nowMs);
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
