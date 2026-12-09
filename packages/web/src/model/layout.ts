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

export const TASK_W = 160;
export const TASK_H = 52;
const PAD = 10;
const HEADER = 46;

export interface TaskLayout {
  boxes: Map<string, Box>;
  edges: { edge: Edge; points: Point[] }[];
  width: number;
  height: number;
}

/** Layered left-to-right layout of task nodes by `blocked_by`. Positions are top-left corners. */
export function layoutTasks(ids: string[], edges: Edge[], size: { w: number; h: number } = { w: TASK_W, h: TASK_H }): TaskLayout {
  if (ids.length === 0) return { boxes: new Map(), edges: [], width: 0, height: 0 };
  const g = new dagre.graphlib.Graph({ multigraph: false });
  g.setGraph({ rankdir: "LR", nodesep: 8, ranksep: 22, marginx: 0, marginy: 0 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const id of ids) g.setNode(id, { width: size.w, height: size.h });
  for (const e of edges) g.setEdge(e.from, e.to);
  dagre.layout(g);
  const boxes = new Map<string, Box>();
  for (const id of ids) {
    const n = g.node(id);
    boxes.set(id, { x: n.x - size.w / 2, y: n.y - size.h / 2, w: size.w, h: size.h });
  }
  const laidOut = edges.map((edge) => ({ edge, points: (g.edge(edge.from, edge.to)?.points ?? []) as Point[] }));
  const graph = g.graph();
  return { boxes, edges: laidOut, width: graph.width ?? size.w, height: graph.height ?? size.h };
}

export interface StoryLayout {
  box: Box;
  tasks: TaskLayout;
}

export interface GraphLayout {
  stories: Map<string, StoryLayout>;
  edges: { edge: Edge; points: Point[] }[];
  width: number;
  height: number;
}

export function storyInnerOrigin(): Point {
  return { x: PAD, y: HEADER };
}

export function layoutGraph(model: GraphModel): GraphLayout {
  const inner = new Map<string, TaskLayout>();
  const g = new dagre.graphlib.Graph({ multigraph: false });
  g.setGraph({ rankdir: "LR", nodesep: 22, ranksep: 46, marginx: 20, marginy: 20 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const s of model.stories) {
    const t = layoutTasks(
      s.tasks.map((x) => x.id),
      s.taskEdges,
    );
    inner.set(s.id, t);
    g.setNode(s.id, { width: Math.max(t.width + PAD * 2, 190), height: Math.max(t.height, 14) + HEADER + PAD });
  }
  for (const e of model.storyEdges) g.setEdge(e.from, e.to);
  dagre.layout(g);

  const stories = new Map<string, StoryLayout>();
  for (const s of model.stories) {
    const n = g.node(s.id);
    stories.set(s.id, { box: { x: n.x - n.width / 2, y: n.y - n.height / 2, w: n.width, h: n.height }, tasks: inner.get(s.id) as TaskLayout });
  }
  const edges = model.storyEdges.map((edge) => ({ edge, points: (g.edge(edge.from, edge.to)?.points ?? []) as Point[] }));
  const graph = g.graph();
  return { stories, edges, width: graph.width ?? 0, height: graph.height ?? 0 };
}

