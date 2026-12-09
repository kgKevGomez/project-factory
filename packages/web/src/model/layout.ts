import dagre from "@dagrejs/dagre";
import type { Edge, GraphModel } from "./graph.ts";

export interface Point {
  x: number;
  y: number;
}

export interface Box extends Point {
  w: number;
  h: number;
}

export type Direction = "LR" | "TB";

export const STORY_W = 232;
export const TASK_W = 208;
export const TASK_H = 60;
/** Space around the tasks inside an expanded story. */
export const PAD = 12;
const LINE = 16;

/** Height of an expanded story's header (id row and title) above its tasks. */
export function headerHeight(titleLines: number): number {
  return 52 + (Math.max(1, titleLines) - 1) * LINE;
}

/** Height of a collapsed story node: id row, title, task bar and its caption. */
export function storyHeight(titleLines: number): number {
  return 88 + (Math.max(1, titleLines) - 1) * LINE;
}

export interface TaskLayout {
  boxes: Map<string, Box>;
  edges: { edge: Edge; points: Point[] }[];
  width: number;
  height: number;
}

/**
 * Compact layout of task nodes: tasks with dependencies in layers top to bottom (dagre), the others in a grid under
 * them as wide as the layers. Positions are top-left corners.
 */
export function layoutTasks(ids: string[], edges: Edge[]): TaskLayout {
  if (ids.length === 0) return { boxes: new Map(), edges: [], width: 0, height: 0 };
  const linked = new Set<string>();
  for (const e of edges) {
    linked.add(e.from);
    linked.add(e.to);
  }
  const chain = ids.filter((id) => linked.has(id));
  const loose = ids.filter((id) => !linked.has(id));
  const boxes = new Map<string, Box>();
  let laidOut: { edge: Edge; points: Point[] }[] = [];
  let width = 0;
  let height = 0;
  if (chain.length > 0) {
    const g = new dagre.graphlib.Graph({ multigraph: false });
    g.setGraph({ rankdir: "TB", nodesep: 8, ranksep: 16, marginx: 0, marginy: 0 });
    g.setDefaultEdgeLabel(() => ({}));
    for (const id of chain) g.setNode(id, { width: TASK_W, height: TASK_H });
    for (const e of edges) g.setEdge(e.from, e.to);
    dagre.layout(g);
    for (const id of chain) {
      const n = g.node(id);
      boxes.set(id, { x: n.x - TASK_W / 2, y: n.y - TASK_H / 2, w: TASK_W, h: TASK_H });
    }
    laidOut = edges.map((edge) => ({ edge, points: (g.edge(edge.from, edge.to)?.points ?? []) as Point[] }));
    width = g.graph().width ?? TASK_W;
    height = g.graph().height ?? TASK_H;
  }
  if (loose.length > 0) {
    const cols = chain.length > 0 ? Math.max(1, Math.round((width + 8) / (TASK_W + 8))) : Math.min(2, loose.length);
    const top = chain.length > 0 ? height + 16 : 0;
    loose.forEach((id, i) => {
      boxes.set(id, { x: (i % cols) * (TASK_W + 8), y: top + Math.floor(i / cols) * (TASK_H + 8), w: TASK_W, h: TASK_H });
    });
    const rows = Math.ceil(loose.length / cols);
    width = Math.max(width, Math.min(cols, loose.length) * (TASK_W + 8) - 8);
    height = top + rows * (TASK_H + 8) - 8;
  }
  return { boxes, edges: laidOut, width, height };
}

export interface StoryLayout {
  box: Box;
  /** Present only for an expanded story; positions are relative to the story box. */
  tasks: TaskLayout | null;
}

export interface GraphLayout {
  direction: Direction;
  stories: Map<string, StoryLayout>;
  edges: { edge: Edge; points: Point[] }[];
  width: number;
  height: number;
}

/**
 * Layered layout of the stories that have dependencies. Each story is one box sized to its content (`titleLines` gives
 * the number of title lines, 1 or 2); the ones in `expanded` grow to hold their task nodes. Stories without any
 * dependency are not laid out (the view lists them aside). Boxes of one rank are aligned on the rank's leading edge.
 */
export function layoutGraph(
  model: GraphModel,
  expanded: ReadonlySet<string>,
  direction: Direction = "LR",
  titleLines: (id: string) => number = () => 2,
): GraphLayout {
  const linked = new Set<string>();
  for (const e of model.storyEdges) {
    linked.add(e.from);
    linked.add(e.to);
  }
  const g = new dagre.graphlib.Graph({ multigraph: false });
  g.setGraph({ rankdir: direction, nodesep: 20, ranksep: direction === "LR" ? 44 : 36, marginx: 0, marginy: 0 });
  g.setDefaultEdgeLabel(() => ({}));
  const inner = new Map<string, TaskLayout | null>();
  for (const s of model.stories) {
    if (!linked.has(s.id)) continue;
    const lines = titleLines(s.id);
    if (expanded.has(s.id) && s.tasks.length > 0) {
      const t = layoutTasks(
        s.tasks.map((x) => x.id),
        s.taskEdges,
      );
      inner.set(s.id, t);
      g.setNode(s.id, { width: Math.max(STORY_W, t.width + PAD * 2), height: headerHeight(lines) + t.height + PAD });
    } else {
      inner.set(s.id, null);
      g.setNode(s.id, { width: STORY_W, height: storyHeight(lines) });
    }
  }
  for (const e of model.storyEdges) g.setEdge(e.from, e.to);
  dagre.layout(g);

  const stories = new Map<string, StoryLayout>();
  for (const id of inner.keys()) {
    const n = g.node(id);
    stories.set(id, { box: { x: n.x - n.width / 2, y: n.y - n.height / 2, w: n.width, h: n.height }, tasks: inner.get(id) ?? null });
  }
  const edges = model.storyEdges.map((edge) => ({ edge, points: (g.edge(edge.from, edge.to)?.points ?? []).map((p: Point) => ({ x: p.x, y: p.y })) as Point[] }));

  // Align the boxes of each rank on its leading edge (left for LR, top for TB) and move edge ends with them.
  const lr = direction === "LR";
  const ranks = new Map<number, string[]>();
  for (const [id, l] of stories) {
    const c = Math.round(lr ? l.box.x + l.box.w / 2 : l.box.y + l.box.h / 2);
    ranks.set(c, [...(ranks.get(c) ?? []), id]);
  }
  const moved = new Map<string, { lead: number; trail: number }>();
  for (const ids of ranks.values()) {
    const lead = Math.min(...ids.map((id) => (lr ? (stories.get(id) as StoryLayout).box.x : (stories.get(id) as StoryLayout).box.y)));
    for (const id of ids) {
      const l = stories.get(id) as StoryLayout;
      const oldLead = lr ? l.box.x : l.box.y;
      const size = lr ? l.box.w : l.box.h;
      if (lr) l.box.x = lead;
      else l.box.y = lead;
      moved.set(id, { lead: lead - oldLead, trail: lead + size - (oldLead + size) });
    }
  }
  for (const e of edges) {
    const pts = e.points;
    const first = pts[0];
    const last = pts[pts.length - 1];
    const from = moved.get(e.edge.from);
    const to = moved.get(e.edge.to);
    if (first && from) {
      if (lr) first.x += from.trail;
      else first.y += from.trail;
    }
    if (last && to) {
      if (lr) last.x += to.lead;
      else last.y += to.lead;
    }
  }
  const graph = g.graph();
  return { direction, stories, edges, width: graph.width ?? 0, height: graph.height ?? 0 };
}

/** Scale and offset that centre a layout of `width` x `height` in a canvas, never above 1 and never below `minK` (then the user pans). */
export function fitView(
  width: number,
  height: number,
  canvas: { w: number; h: number },
  minK: number,
  pad: number,
): { k: number; x: number; y: number } {
  if (width <= 0 || height <= 0) return { k: 1, x: pad, y: pad };
  const k = Math.min(1, Math.max(minK, Math.min((canvas.w - pad * 2) / width, (canvas.h - pad * 2) / height)));
  const x = width * k + pad * 2 <= canvas.w ? (canvas.w - width * k) / 2 : pad;
  const y = height * k + pad * 2 <= canvas.h ? (canvas.h - height * k) / 2 : pad;
  return { k, x, y };
}
