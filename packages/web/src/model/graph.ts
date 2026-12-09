import type { ProjectExport, StorySummary, TaskSummary } from "@pf/schema";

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
