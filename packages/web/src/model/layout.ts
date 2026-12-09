import dagre from "@dagrejs/dagre";
import type { TaskSummary } from "@pf/schema";
import type { Edge, GraphModel, GraphStoryNode } from "./graph.ts";

export interface Point {
  x: number;
  y: number;
}

export interface Box extends Point {
  w: number;
  h: number;
}

/** The narrowest story box; a box is as wide as its tasks plus padding, never less. */
export const STORY_W = 240;
export const TASK_W = 172;
const TASK_H = 40;
const TASK_H_WHO = 56;
const TASK_H_PLAIN = 28;
/** Space around the tasks inside an expanded story. */
export const PAD = 10;
export const FRAME_PAD = 12;
export const FRAME_GAP = 16;
const STORY_GAP = 20;
const TASK_GAP = 8;
const LINE = 16;
/** Height of the empty-frame message "No stories yet". */
const EMPTY_H = 24;
/** Where story edges meet a story box, from its top edge. */
const ANCHOR_Y = 28;

/** A task shows its driver and agent while it has an assignment. */
export function taskHasWho(t: Pick<TaskSummary, "status" | "assignment">): boolean {
  return t.assignment !== null && (t.status === "assigned" || t.status === "inactive");
}

/** A task shows a state unless nothing blocks it and nobody holds it while its story is still a draft. */
export function taskHasState(t: Pick<TaskSummary, "status" | "ready_to_start">): boolean {
  return t.status !== "open" || t.ready_to_start;
}

/** Top of the thin task bar of a story box. */
export function barY(titleLines: number): number {
  return 26 + Math.max(1, titleLines) * LINE + 8;
}

/** Height of the head of a story (id row, title, task bar and its caption, and a row of who is working when `who`). */
export function headerHeight(titleLines: number, who = false): number {
  return barY(titleLines) + 4 + 6 + 14 + (who ? 18 : 0) + 6;
}

/** Height of a collapsed story: just the head. */
export function collapsedHeight(titleLines: number, who = false): number {
  return headerHeight(titleLines, who) + 4;
}

interface Item {
  id: string;
  w: number;
  h: number;
}

export interface Packed {
  boxes: Map<string, Box>;
  width: number;
  height: number;
  /** Dependencies run top to bottom instead of left to right. */
  stacked?: boolean;
}

/** Items left to right in rows no wider than `target`, a new row when the next one does not fit. */
function shelf(items: Item[], target: number, gap: number, top: number, boxes: Map<string, Box>): { width: number; height: number } {
  let x = 0;
  let y = top;
  let rowH = 0;
  let width = 0;
  for (const it of items) {
    if (x > 0 && x + it.w > target) {
      y += rowH + gap;
      x = 0;
      rowH = 0;
    }
    boxes.set(it.id, { x, y, w: it.w, h: it.h });
    x += it.w + gap;
    width = Math.max(width, x - gap);
    rowH = Math.max(rowH, it.h);
  }
  return { width, height: y + rowH - top };
}

/**
 * Compact layout of boxes: the ones with dependencies in ranks left to right (dagre decides the order and the
 * rows, the ranks are left-aligned columns). The others fill free cells in those columns (above or below the ranked
 * boxes, without making the layout taller) and then go in rows under them, as wide as the ranks; with no ranks at all
 * they go in rows about `aspect` times wider than tall. With `stacked` the ranks are rows top to bottom instead, and
 * the others go in rows under them. With `wrapW` the ranks wrap to a new band under the first when the next rank would
 * not fit in that width (and the others only go in rows). Positions are top-left corners.
 */
export function packBoxes(items: Item[], edges: Edge[], gap: number, rankGap: number, aspect: number, stacked = false, wrapW?: number): Packed {
  const boxes = new Map<string, Box>();
  if (items.length === 0) return { boxes, width: 0, height: 0 };
  const known = new Set(items.map((i) => i.id));
  const inside = edges.filter((e) => known.has(e.from) && known.has(e.to));
  const linked = new Set<string>();
  for (const e of inside) {
    linked.add(e.from);
    linked.add(e.to);
  }
  const chain = items.filter((i) => linked.has(i.id));
  let loose = items.filter((i) => !linked.has(i.id));
  let width = 0;
  let height = 0;
  if (chain.length > 0 && stacked) {
    const g = new dagre.graphlib.Graph({ multigraph: false });
    g.setGraph({ rankdir: "TB", nodesep: gap, ranksep: rankGap, marginx: 0, marginy: 0 });
    g.setDefaultEdgeLabel(() => ({}));
    for (const it of chain) g.setNode(it.id, { width: it.w, height: it.h });
    for (const e of inside) g.setEdge(e.from, e.to);
    dagre.layout(g);
    const centres = [...new Set(chain.map((it) => Math.round(g.node(it.id).y)))].sort((a, b) => a - b);
    const rowH = centres.map(() => 0);
    for (const it of chain) {
      const r = centres.indexOf(Math.round(g.node(it.id).y));
      rowH[r] = Math.max(rowH[r] as number, it.h);
    }
    const rowY: number[] = [];
    let y = 0;
    for (const h of rowH) {
      rowY.push(y);
      y += h + rankGap;
    }
    const left = Math.min(...chain.map((it) => g.node(it.id).x - it.w / 2));
    for (const it of chain) {
      const r = centres.indexOf(Math.round(g.node(it.id).y));
      const alone = chain.filter((o) => Math.round(g.node(o.id).y) === (centres[r] as number)).length === 1;
      boxes.set(it.id, { x: alone ? 0 : g.node(it.id).x - it.w / 2 - left, y: rowY[r] as number, w: it.w, h: it.h });
    }
    width = Math.max(...[...boxes.values()].map((b) => b.x + b.w));
    height = Math.max(0, y - rankGap);
  } else if (chain.length > 0) {
    const g = new dagre.graphlib.Graph({ multigraph: false });
    g.setGraph({ rankdir: "LR", nodesep: gap, ranksep: rankGap, marginx: 0, marginy: 0 });
    g.setDefaultEdgeLabel(() => ({}));
    for (const it of chain) g.setNode(it.id, { width: it.w, height: it.h });
    for (const e of inside) g.setEdge(e.from, e.to);
    dagre.layout(g);
    const centres = [...new Set(chain.map((it) => Math.round(g.node(it.id).x)))].sort((a, b) => a - b);
    const colW = centres.map(() => 0);
    for (const it of chain) {
      const c = centres.indexOf(Math.round(g.node(it.id).x));
      colW[c] = Math.max(colW[c] as number, it.w);
    }
    const colX: number[] = [];
    let x = 0;
    for (const w of colW) {
      colX.push(x);
      x += w + rankGap;
    }
    const top = Math.min(...chain.map((it) => g.node(it.id).y - it.h / 2));
    const columns: Box[][] = colW.map(() => []);
    for (const it of chain) {
      const c = centres.indexOf(Math.round(g.node(it.id).x));
      const b = { x: colX[c] as number, y: g.node(it.id).y - it.h / 2 - top, w: it.w, h: it.h };
      boxes.set(it.id, b);
      (columns[c] as Box[]).push(b);
    }
    width = Math.max(0, x - rankGap);
    height = Math.max(...[...boxes.values()].map((b) => b.y + b.h));
    if (wrapW !== undefined) {
      let bandY = 0;
      let bandX = 0;
      let pending: Box[] = [];
      let maxW = 0;
      const flush = () => {
        if (pending.length === 0) return;
        const top = Math.min(...pending.map((b) => b.y));
        const bottom = Math.max(...pending.map((b) => b.y + b.h));
        for (const b of pending) b.y += bandY - top;
        bandY += bottom - top + gap;
        pending = [];
        bandX = 0;
      };
      columns.forEach((col, c) => {
        if (bandX > 0 && bandX + (colW[c] as number) > wrapW) flush();
        for (const b of col) {
          b.x = bandX;
          pending.push(b);
        }
        bandX += (colW[c] as number) + rankGap;
        maxW = Math.max(maxW, bandX - rankGap);
      });
      flush();
      width = maxW;
      height = Math.max(0, bandY - gap);
    }
    // Free cells in the ranks: under the lowest box of a column, or above its highest, inside the height.
    const rest: Item[] = [];
    for (const it of wrapW !== undefined ? [] : loose) {
      let spot: Box | null = null;
      for (let c = 0; c < columns.length && !spot; c++) {
        const col = columns[c] as Box[];
        if (it.w > (colW[c] as number)) continue;
        const below = Math.max(...col.map((b) => b.y + b.h)) + gap;
        const above = Math.min(...col.map((b) => b.y)) - gap - it.h;
        if (below + it.h <= height) spot = { x: colX[c] as number, y: below, w: it.w, h: it.h };
        else if (above >= 0) spot = { x: colX[c] as number, y: above, w: it.w, h: it.h };
        if (spot) col.push(spot);
      }
      if (spot) boxes.set(it.id, spot);
      else rest.push(it);
    }
    if (wrapW === undefined) loose = rest;
  }
  if (loose.length > 0) {
    let target = wrapW ?? width;
    if (chain.length === 0 && wrapW === undefined) target = Math.sqrt(loose.reduce((a, i) => a + (i.w + gap) * (i.h + gap), 0) * aspect);
    target = Math.max(target, ...loose.map((i) => i.w));
    const top = chain.length > 0 ? height + gap : 0;
    const g = shelf(loose, target, gap, top, boxes);
    width = Math.max(width, g.width);
    height = top + g.height;
  }
  return { boxes, width, height };
}

// ---- edges ----

/** Space an edge keeps straight when it leaves or enters a box. */
const LEAD = 10;
/** Channels run this far from the boxes they pass. */
const CHANNEL = 10;

type Cubic = [Point, Point, Point, Point];

function cubicOf(from: Point, to: Point, dir: Point): Cubic {
  const vertical = dir.y !== 0;
  const span = vertical ? Math.abs(to.y - from.y) : Math.abs(to.x - from.x);
  const d = Math.min(120, Math.max(24, span / 2));
  const c1 = vertical ? { x: from.x, y: from.y + dir.y * d } : { x: from.x + dir.x * d, y: from.y };
  const c2 = vertical ? { x: to.x, y: to.y - dir.y * d } : { x: to.x - dir.x * d, y: to.y };
  return [from, c1, c2, to];
}

function cubicPath(c: Cubic): string {
  return `M${c[0].x},${c[0].y} C${c[1].x},${c[1].y} ${c[2].x},${c[2].y} ${c[3].x},${c[3].y}`;
}

const inside = (o: Box, x: number, y: number, m: number): boolean => x > o.x - m && x < o.x + o.w + m && y > o.y - m && y < o.y + o.h + m;

function cubicClear(c: Cubic, obstacles: readonly Box[]): boolean {
  for (let i = 2; i <= 30; i++) {
    const t = i / 32;
    const u = 1 - t;
    const x = u * u * u * c[0].x + 3 * u * u * t * c[1].x + 3 * u * t * t * c[2].x + t * t * t * c[3].x;
    const y = u * u * u * c[0].y + 3 * u * u * t * c[1].y + 3 * u * t * t * c[2].y + t * t * t * c[3].y;
    if (obstacles.some((o) => inside(o, x, y, 2))) return false;
  }
  return true;
}

const DIRS: Point[] = [
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 0, y: -1 },
];

/** Binary min-heap of [cost, state]. */
class Heap {
  private a: [number, number][] = [];
  get size(): number {
    return this.a.length;
  }
  push(cost: number, state: number): void {
    const a = this.a;
    a.push([cost, state]);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if ((a[p] as [number, number])[0] <= (a[i] as [number, number])[0]) break;
      [a[p], a[i]] = [a[i] as [number, number], a[p] as [number, number]];
      i = p;
    }
  }
  pop(): [number, number] {
    const a = this.a;
    const top = a[0] as [number, number];
    const last = a.pop() as [number, number];
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && (a[l] as [number, number])[0] < (a[m] as [number, number])[0]) m = l;
        if (r < a.length && (a[r] as [number, number])[0] < (a[m] as [number, number])[0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i] as [number, number], a[m] as [number, number]];
        i = m;
      }
    }
    return top;
  }
}

/**
 * The shortest path with few bends from `p0` (leaving along `out`) to `pn` (arriving along `inn`) that keeps clear of
 * `obstacles`, along channels next to the boxes. Null when there is none.
 */
function detour(p0: Point, out: Point, pn: Point, inn: Point, obstacles: readonly Box[]): Point[] | null {
  const s1 = { x: p0.x + out.x * LEAD, y: p0.y + out.y * LEAD };
  const e1 = { x: pn.x - inn.x * LEAD, y: pn.y - inn.y * LEAD };
  const uniq = (v: number[]): number[] => [...new Set(v.map((n) => Math.round(n * 2) / 2))].sort((a, b) => a - b);
  const xs = uniq([s1.x, e1.x, ...obstacles.flatMap((o) => [o.x - CHANNEL, o.x + o.w + CHANNEL])]);
  const ys = uniq([s1.y, e1.y, ...obstacles.flatMap((o) => [o.y - CHANNEL, o.y + o.h + CHANNEL])]);
  const nx = xs.length;
  const ny = ys.length;
  const free = (i: number, j: number): boolean => !obstacles.some((o) => inside(o, xs[i] as number, ys[j] as number, 4));
  const segFree = (i1: number, j1: number, i2: number, j2: number): boolean => {
    const x1 = xs[i1] as number;
    const x2 = xs[i2] as number;
    const y1 = ys[j1] as number;
    const y2 = ys[j2] as number;
    return !obstacles.some((o) => {
      const ox = o.x - 4;
      const oy = o.y - 4;
      const ow = o.x + o.w + 4;
      const oh = o.y + o.h + 4;
      return Math.max(x1, x2) > ox && Math.min(x1, x2) < ow && Math.max(y1, y2) > oy && Math.min(y1, y2) < oh;
    });
  };
  const si = xs.indexOf(Math.round(s1.x * 2) / 2);
  const sj = ys.indexOf(Math.round(s1.y * 2) / 2);
  const ei = xs.indexOf(Math.round(e1.x * 2) / 2);
  const ej = ys.indexOf(Math.round(e1.y * 2) / 2);
  const dirOf = (d: Point): number => DIRS.findIndex((x) => x.x === d.x && x.y === d.y);
  const turn = 40;
  const state = (i: number, j: number, d: number): number => (i * ny + j) * 4 + d;
  const dist = new Float64Array(nx * ny * 4).fill(Infinity);
  const prev = new Int32Array(nx * ny * 4).fill(-1);
  const heap = new Heap();
  const start = state(si, sj, dirOf(out));
  dist[start] = 0;
  heap.push(0, start);
  while (heap.size > 0) {
    const [cost, st] = heap.pop();
    if (cost > (dist[st] as number)) continue;
    const d = st % 4;
    const ij = (st - d) / 4;
    const j = ij % ny;
    const i = (ij - j) / ny;
    for (let d2 = 0; d2 < 4; d2++) {
      if (d2 === (d + 2) % 4) continue;
      const dir = DIRS[d2] as Point;
      const i2 = i + dir.x;
      const j2 = j + dir.y;
      if (i2 < 0 || j2 < 0 || i2 >= nx || j2 >= ny || !free(i2, j2) || !segFree(i, j, i2, j2)) continue;
      const len = Math.abs((xs[i2] as number) - (xs[i] as number)) + Math.abs((ys[j2] as number) - (ys[j] as number));
      const next = state(i2, j2, d2);
      const c = cost + len + (d2 !== d ? turn : 0);
      if (c < (dist[next] as number)) {
        dist[next] = c;
        prev[next] = st;
        heap.push(c, next);
      }
    }
  }
  let best = -1;
  let bestCost = Infinity;
  for (let d = 0; d < 4; d++) {
    const st = state(ei, ej, d);
    const c = (dist[st] as number) + (d !== dirOf(inn) ? turn : 0);
    if (c < bestCost) {
      bestCost = c;
      best = st;
    }
  }
  if (best < 0 || !Number.isFinite(bestCost)) return null;
  const pts: Point[] = [];
  for (let st = best; st >= 0; st = prev[st] as number) {
    const d = st % 4;
    const ij = (st - d) / 4;
    const j = ij % ny;
    pts.push({ x: xs[(ij - j) / ny] as number, y: ys[j] as number });
  }
  pts.reverse();
  const all = [p0, ...pts, pn];
  return all.filter((p, k) => {
    const a = all[k - 1];
    const b = all[k + 1];
    return !(a && b && ((a.x === p.x && p.x === b.x) || (a.y === p.y && p.y === b.y)));
  });
}

/** Straight runs joined by rounded corners. */
function rounded(pts: readonly Point[]): string {
  const first = pts[0] as Point;
  let d = `M${first.x},${first.y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1] as Point;
    const c = pts[i] as Point;
    const b = pts[i + 1] as Point;
    const l1 = Math.hypot(c.x - a.x, c.y - a.y);
    const l2 = Math.hypot(b.x - c.x, b.y - c.y);
    const r = Math.min(10, l1 / 2, l2 / 2);
    d += ` L${c.x + ((a.x - c.x) / l1) * r},${c.y + ((a.y - c.y) / l1) * r} Q${c.x},${c.y} ${c.x + ((b.x - c.x) / l2) * r},${c.y + ((b.y - c.y) / l2) * r}`;
  }
  const last = pts[pts.length - 1] as Point;
  return `${d} L${last.x},${last.y}`;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/**
 * A smooth curve from `a` to `b` that leaves and enters on the sides facing each other: trailing to leading edge when
 * `b` lies to the right, bottom to top when it lies below, top to bottom when above, leading to trailing edge when it
 * lies to the left on the same level. `anchorY` is where a side edge meets a box, from its top. When the curve would
 * run over one of `obstacles`, the edge takes a path along the gaps between boxes instead, when there is one.
 */
export function route(a: Box, b: Box, anchorY: (box: Box) => number, obstacles: readonly Box[] = [], preferVertical = false): string {
  let from: Point;
  let to: Point;
  let dir: Point;
  if (b.x >= a.x + a.w + 12 && !(preferVertical && b.y >= a.y + a.h)) {
    from = { x: a.x + a.w, y: a.y + anchorY(a) };
    to = { x: b.x, y: b.y + anchorY(b) };
    dir = DIRS[0] as Point;
  } else if (b.y >= a.y + a.h || b.y + b.h <= a.y) {
    const down = b.y >= a.y + a.h;
    const x1 = clamp(b.x + b.w / 2, a.x + 20, a.x + a.w - 20);
    const x2 = clamp(a.x + a.w / 2, b.x + 20, b.x + b.w - 20);
    from = { x: x1, y: down ? a.y + a.h : a.y };
    to = { x: x2, y: down ? b.y : b.y + b.h };
    dir = (down ? DIRS[1] : DIRS[3]) as Point;
  } else if (b.x + b.w + 12 <= a.x) {
    // Edges that run backwards meet lower on the box, apart from the forward ones that meet at the anchor.
    from = { x: a.x, y: a.y + anchorY(a) + 20 };
    to = { x: b.x + b.w, y: b.y + anchorY(b) + 20 };
    dir = DIRS[2] as Point;
  } else {
    from = { x: a.x + a.w, y: a.y + anchorY(a) };
    to = { x: b.x, y: b.y + anchorY(b) };
    dir = DIRS[0] as Point;
  }
  const direct = cubicOf(from, to, dir);
  if (obstacles.length === 0 || cubicClear(direct, obstacles)) return cubicPath(direct);
  const others = obstacles.filter((o) => o !== a && o !== b);
  const pts = detour(from, dir, to, dir, others);
  return pts ? rounded(pts) : cubicPath(direct);
}

export interface TaskLayout {
  boxes: Map<string, Box>;
  edges: { edge: Edge; d: string }[];
  width: number;
  height: number;
}

/** Tasks of one story, relative to the area under its head. */
export function layoutTasks(node: Pick<GraphStoryNode, "tasks" | "taskEdges">): TaskLayout {
  const items = node.tasks.map((t) => ({ id: t.id, w: TASK_W, h: taskHasWho(t.task) ? TASK_H_WHO : taskHasState(t.task) ? TASK_H : TASK_H_PLAIN }));
  const p = packBoxes(items, node.taskEdges, TASK_GAP, 16, 4.5);
  const edges = node.taskEdges.flatMap((edge) => {
    const a = p.boxes.get(edge.from);
    const b = p.boxes.get(edge.to);
    return a && b ? [{ edge, d: route(a, b, (box) => box.h / 2) }] : [];
  });
  return { boxes: p.boxes, edges, width: p.width, height: p.height };
}

/** A frame to lay out: the stories it holds, the height of its head and the least width its head needs. */
export interface FrameSpec {
  id: string;
  stories: string[];
  headH: number;
  minW: number;
}

export interface FrameLayout {
  id: string;
  box: Box;
  headH: number;
}

export interface StoryLayout {
  box: Box;
  /** Present only for an expanded story; positions are relative to the story box. */
  tasks: TaskLayout | null;
}

export interface GraphLayout {
  frames: FrameLayout[];
  stories: Map<string, StoryLayout>;
  /** Story dependency edges as SVG paths in canvas coordinates. */
  edges: { edge: Edge; d: string }[];
  width: number;
  height: number;
}

interface Size {
  w: number;
  h: number;
}

interface Arrangement {
  boxes: Box[];
  width: number;
  height: number;
  /** Area of the bounding box not covered by frames. */
  empty: number;
}

/** How frames depend on each other: the ranked frames in columns, the frames that depend on nothing and wait on nothing apart. */
interface FramePlan {
  columns: number[][];
  fillers: number[];
}

/**
 * Frame A comes before frame B when a story in B depends on a story in A (an edge that would close a cycle is
 * ignored). Ranks follow the longest path from the sources; inside a column frames sit by the average position of the
 * frames they connect to.
 */
function planFrames(model: GraphModel, frames: FrameSpec[]): FramePlan {
  const owner = new Map<string, number>();
  frames.forEach((f, i) => {
    for (const id of f.stories) owner.set(id, i);
  });
  const out: Set<number>[] = frames.map(() => new Set());
  const reaches = (from: number, to: number): boolean => {
    const stack = [from];
    const seen = new Set<number>();
    while (stack.length > 0) {
      const n = stack.pop() as number;
      if (n === to) return true;
      if (seen.has(n)) continue;
      seen.add(n);
      stack.push(...(out[n] as Set<number>));
    }
    return false;
  };
  for (const e of model.storyEdges) {
    const a = owner.get(e.from);
    const b = owner.get(e.to);
    if (a === undefined || b === undefined || a === b || (out[a] as Set<number>).has(b) || reaches(b, a)) continue;
    (out[a] as Set<number>).add(b);
  }
  const preds: number[][] = frames.map(() => []);
  out.forEach((set, a) => {
    for (const b of set) (preds[b] as number[]).push(a);
  });
  const rank: number[] = frames.map(() => 0);
  const rankOf = (i: number, seen: Set<number> = new Set()): number => {
    if (seen.has(i)) return 0;
    seen.add(i);
    const r = (preds[i] as number[]).reduce((m, p) => Math.max(m, rankOf(p, seen) + 1), 0);
    seen.delete(i);
    return r;
  };
  frames.forEach((_, i) => {
    rank[i] = rankOf(i);
  });
  const linked = frames.map((_, i) => (out[i] as Set<number>).size > 0 || (preds[i] as number[]).length > 0);
  const columns: number[][] = [];
  frames.forEach((_, i) => {
    if (!linked[i]) return;
    const r = rank[i] as number;
    while (columns.length <= r) columns.push([]);
    (columns[r] as number[]).push(i);
  });
  const position = new Map<number, number>();
  columns.forEach((col, c) => {
    if (c > 0) {
      const mean = (i: number): number => {
        const ps = (preds[i] as number[]).map((p) => position.get(p)).filter((v): v is number => v !== undefined);
        return ps.length > 0 ? ps.reduce((a, b) => a + b, 0) / ps.length : i;
      };
      col.sort((a, b) => mean(a) - mean(b) || a - b);
    }
    col.forEach((i, k) => position.set(i, (k + 0.5) / col.length));
  });
  return { columns, fillers: frames.flatMap((_, i) => (linked[i] ? [] : [i])) };
}

/**
 * Frames in columns by dependency, each column top-aligned, frames sized to their content. The frames that connect to
 * nothing are added under a column, tallest first; the assignment with the best fit scale wins, then the least empty
 * area.
 */
function arrangeColumns(sizes: Size[], plan: FramePlan, canvas: Size): Arrangement {
  const fillers = [...plan.fillers].sort((a, b) => (sizes[b] as Size).h - (sizes[a] as Size).h);
  const cols = plan.columns.length;
  const area = sizes.reduce((a, s) => a + s.w * s.h, 0);
  const build = (assign: number[]): Arrangement => {
    const lists: number[][] = [...plan.columns.map((c) => [...c]), []];
    fillers.forEach((f, k) => (lists[assign[k] as number] as number[]).push(f));
    const boxes: Box[] = [];
    let x = 0;
    let height = 0;
    for (const list of lists) {
      if (list.length === 0) continue;
      let y = 0;
      for (const i of list) {
        const s = sizes[i] as Size;
        boxes[i] = { x, y, w: s.w, h: s.h };
        y += s.h + FRAME_GAP;
      }
      height = Math.max(height, y - FRAME_GAP);
      x += Math.max(...list.map((i) => (sizes[i] as Size).w)) + FRAME_GAP;
    }
    const width = x - FRAME_GAP;
    return { boxes, width, height, empty: width * height - area };
  };
  const better = (a: Arrangement, b: Arrangement): boolean => {
    const ka = Math.min(1, canvas.w / a.width, canvas.h / a.height);
    const kb = Math.min(1, canvas.w / b.width, canvas.h / b.height);
    return ka > kb + 1e-6 || (Math.abs(ka - kb) <= 1e-6 && a.empty < b.empty - 1e-6);
  };
  // The greedy assignment first: each filler under the column that is shortest so far.
  const heights = plan.columns.map((c) => c.reduce((a, i) => a + (sizes[i] as Size).h + FRAME_GAP, 0));
  const greedy = fillers.map((f) => {
    const c = heights.indexOf(Math.min(...heights));
    heights[c] = (heights[c] as number) + (sizes[f] as Size).h + FRAME_GAP;
    return c;
  });
  // Frames that depend on nothing stack in the first column, unless that is taller than the canvas.
  const stacked = build(fillers.map(() => 0));
  if (stacked.height <= canvas.h) return stacked;
  let best = build(greedy);
  if ((cols + 1) ** fillers.length <= 4000) {
    const assign = fillers.map(() => 0);
    for (;;) {
      const a = build(assign);
      if (better(a, best)) best = a;
      let k = 0;
      while (k < assign.length && (assign[k] as number) === cols) assign[k++] = 0;
      if (k === assign.length) break;
      assign[k] = (assign[k] as number) + 1;
    }
  }
  return best;
}

export type Arrange = "columns" | "lanes";

/** Widths tried for the contents of a frame: from tall and narrow to short and wide. */
const ASPECTS = [1.2, 1.7, 2.6, 4, 7, 12];
/** A done story shown for the selection: one compact line. */
const DONE_W = 208;
const DONE_H = 32;

/**
 * Frames on the canvas, the stories of each frame laid out inside it. Each story is a box as wide as its tasks plus
 * padding and no less than STORY_W (`measure` gives the number of title lines it needs at a width and whether a row of
 * who is working shows when it is collapsed; the stories in `open` grow to hold their tasks).
 *
 * `columns` puts the frames in columns by dependency, left to right, with the frame called `none` always last, under
 * everything and flush left; frames that depend on nothing stack in the first column. `lanes` stacks the frames as
 * lanes from top to bottom, all starting at the left edge and as wide as the widest, their stories wrapping inside the
 * lane. Both pick what shows the whole graph at the largest scale in `canvas`. With `stack`, the stories of a frame run
 * top to bottom instead of left to right, but only when the graph does not fit at scale 0.9 left to right and
 * stacking raises the scale by at least 3 percent.
 */
export function layoutGraph(
  model: GraphModel,
  frames: FrameSpec[],
  open: ReadonlySet<string>,
  measure: (id: string, width: number) => { lines: number; who: boolean },
  canvas: Size,
  arrange: Arrange,
  stack = false,
): GraphLayout {
  const tasks = new Map<string, TaskLayout>();
  const sizeOf = new Map<string, Size>();
  for (const s of model.stories) {
    if (s.done) {
      sizeOf.set(s.id, { w: DONE_W, h: DONE_H });
    } else if (open.has(s.id) && s.tasks.length > 0) {
      const t = layoutTasks(s);
      const w = Math.max(STORY_W, t.width + PAD * 2);
      tasks.set(s.id, t);
      sizeOf.set(s.id, { w, h: headerHeight(measure(s.id, w).lines) + t.height + PAD });
    } else {
      const m = measure(s.id, STORY_W);
      sizeOf.set(s.id, { w: STORY_W, h: collapsedHeight(m.lines, m.who) });
    }
  }
  const itemsOf = (f: FrameSpec): Item[] =>
    f.stories.flatMap((id) => {
      const size = sizeOf.get(id);
      return size ? [{ id, ...size }] : [];
    });
  const edgesOf = (f: FrameSpec): Edge[] => {
    const ids = new Set(f.stories);
    return model.storyEdges.filter((e) => ids.has(e.from) && ids.has(e.to));
  };
  const frameSize = (f: FrameSpec, c: Packed): Size => {
    const inner = f.stories.length === 0 ? { w: 0, h: EMPTY_H } : { w: c.width, h: c.height };
    return { w: Math.max(inner.w + FRAME_PAD * 2, f.minW), h: f.headH + inner.h + FRAME_PAD };
  };
  const area = { w: Math.max(1, canvas.w - 24), h: Math.max(1, canvas.h - 24) };
  const kOf = (w: number, h: number): number => Math.min(1, area.w / w, area.h / h);

  let boxes: Box[] = [];
  let chosen: Packed[] = [];
  let width = 0;
  let height = 0;

  if (arrange === "lanes") {
    // One width for every lane: the one that shows the whole graph at the largest scale.
    const widest = Math.max(0, ...frames.flatMap((f) => itemsOf(f).map((i) => i.w + FRAME_PAD * 2)), ...frames.map((f) => f.minW));
    const longest = Math.max(widest, ...frames.map((f) => itemsOf(f).reduce((a, i) => a + i.w + 28, FRAME_PAD * 2 - 28)));
    let best: { score: number[]; packs: Packed[]; w: number; h: number } | null = null;
    const seen = new Set<string>();
    for (let w = widest; w < longest + 40; w += 40) {
      const wrap = Math.max(1, Math.min(w, longest) - FRAME_PAD * 2);
      const packs = frames.map((f) => packBoxes(itemsOf(f), edgesOf(f), STORY_GAP, 28, 1.7, false, wrap));
      const sizes = frames.map((f, i) => frameSize(f, packs[i] as Packed));
      const lw = Math.max(0, ...sizes.map((s) => s.w));
      const lh = sizes.reduce((a, s) => a + s.h, 0) + FRAME_GAP * Math.max(0, sizes.length - 1);
      const key = `${lw}x${lh}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const score = [kOf(lw, lh), -(lw * lh)];
      const better = !best || (score[0] as number) > (best.score[0] as number) + 1e-6 || (Math.abs((score[0] as number) - (best.score[0] as number)) <= 1e-6 && (score[1] as number) > (best.score[1] as number));
      if (better) best = { score, packs, w: lw, h: lh };
    }
    if (best) {
      chosen = best.packs;
      const laneW = best.w;
      let y = 0;
      boxes = frames.map((f, i) => {
        const size = frameSize(f, chosen[i] as Packed);
        const b = { x: 0, y, w: laneW, h: size.h };
        y += size.h + FRAME_GAP;
        return b;
      });
      width = best.w;
      height = best.h;
    }
  } else if (frames.length > 0) {
    const variants = frames.map((f) => {
      const items = itemsOf(f);
      const edges = edgesOf(f);
      const packs: Packed[] = [];
      for (const stacked of stack ? [false, true] : [false]) {
        for (const aspect of ASPECTS) {
          const p = packBoxes(items, edges, STORY_GAP, 28, aspect, stacked);
          if (!packs.some((q) => q.width === p.width && q.height === p.height)) packs.push({ ...p, stacked });
        }
      }
      return packs;
    });
    const sizeFor = (i: number, v: number): Size => {
      const packs = variants[i] as Packed[];
      return frameSize(frames[i] as FrameSpec, packs[Math.min(v, packs.length - 1)] as Packed);
    };
    // "No Feature" is always the last thing, flush left under the other frames.
    const bottom = frames.findIndex((f) => f.id === "none");
    const main = frames.flatMap((_, i) => (i === bottom ? [] : [i]));
    const plan = planFrames(
      model,
      main.map((i) => frames[i] as FrameSpec),
    );
    // Frames that depend on nothing at all go in up to three columns of their own.
    if (plan.columns.length === 0) plan.columns = Array.from({ length: Math.min(3, plan.fillers.length) }, () => []);
    const evaluate = (choice: number[]): Arrangement => {
      const sizes = choice.map((v, i) => sizeFor(i, v));
      const arr: Arrangement = main.length > 0 ? arrangeColumns(main.map((i) => sizes[i] as Size), plan, area) : { boxes: [], width: 0, height: 0, empty: 0 };
      const out: Box[] = [];
      main.forEach((i, k) => {
        out[i] = arr.boxes[k] as Box;
      });
      let w = arr.width;
      let h = arr.height;
      if (bottom >= 0) {
        const s = sizes[bottom] as Size;
        const y = main.length > 0 ? h + FRAME_GAP : 0;
        out[bottom] = { x: 0, y, w: s.w, h: s.h };
        h = y + s.h;
        w = Math.max(w, s.w);
      }
      return { boxes: out, width: w, height: h, empty: w * h - sizes.reduce((a, s) => a + s.w * s.h, 0) };
    };
    const score = (a: Arrangement): number[] => [kOf(a.width, a.height), -a.empty];
    const beats = (a: Arrangement, b: Arrangement, margin = 1): boolean => {
      const sa = score(a);
      const sb = score(b);
      return (sa[0] as number) > (sb[0] as number) * margin + 1e-6 || (Math.abs((sa[0] as number) - (sb[0] as number)) <= 1e-6 && (sa[1] as number) > (sb[1] as number) + 1e-6);
    };
    let choice = variants.map((packs) => Math.min(1, packs.filter((p) => !p.stacked).length - 1));
    let best: Arrangement = evaluate(choice);
    const descend = (allowStacked: boolean) => {
      for (let pass = 0; pass < 2; pass++) {
        frames.forEach((_, i) => {
          const packs = variants[i] as Packed[];
          for (let v = 0; v < packs.length; v++) {
            if (v === choice[i] || (!allowStacked && packs[v]?.stacked)) continue;
            const next = [...choice];
            next[i] = v;
            const a = evaluate(next);
            const gain = packs[v]?.stacked && !packs[choice[i] as number]?.stacked ? 1.03 : 1;
            if (beats(a, best, gain)) {
              best = a;
              choice = next;
            }
          }
        });
      }
    };
    descend(false);
    if (stack && (score(best)[0] as number) < 0.9) descend(true);
    boxes = best.boxes;
    chosen = choice.map((v, i) => {
      const packs = variants[i] as Packed[];
      return packs[Math.min(v, packs.length - 1)] as Packed;
    });
    width = best.width;
    height = best.height;
  }

  const outFrames: FrameLayout[] = [];
  const stories = new Map<string, StoryLayout>();
  frames.forEach((f, i) => {
    const box = boxes[i] as Box;
    outFrames.push({ id: f.id, box, headH: f.headH });
    for (const [id, b] of (chosen[i] as Packed).boxes) {
      const size = sizeOf.get(id) as Size;
      stories.set(id, { box: { x: box.x + FRAME_PAD + b.x, y: box.y + f.headH + b.y, w: size.w, h: size.h }, tasks: tasks.get(id) ?? null });
    }
  });

  // Edges keep clear of the stories and of the title of each frame.
  const heads: Box[] = outFrames.map((f, i) => ({ x: f.box.x, y: f.box.y, w: Math.min(f.box.w, Math.max(160, (frames[i] as FrameSpec).minW)), h: Math.max(16, f.headH - 14) }));
  const obstacles = [...[...stories.values()].map((s) => s.box), ...heads];
  const edges = model.storyEdges.flatMap((edge) => {
    const a = stories.get(edge.from);
    const b = stories.get(edge.to);
    return a && b ? [{ edge, d: route(a.box, b.box, () => ANCHOR_Y, obstacles, arrange === "lanes") }] : [];
  });
  return { frames: outFrames, stories, edges, width, height };
}

/**
 * Scale and offset that centre a layout of `width` x `height` in a canvas, never above 1. It is never below `minK`
 * unless the width alone needs less: then the width fits and the height is panned; between, the height is panned too.
 */
export function fitView(
  width: number,
  height: number,
  canvas: { w: number; h: number },
  minK: number,
  pad: number,
): { k: number; x: number; y: number } {
  if (width <= 0 || height <= 0) return { k: 1, x: pad, y: pad };
  const wFit = (canvas.w - pad * 2) / width;
  const hFit = (canvas.h - pad * 2) / height;
  const k = Math.min(1, wFit >= minK ? Math.max(minK, Math.min(wFit, hFit)) : wFit);
  const x = width * k + pad * 2 <= canvas.w ? (canvas.w - width * k) / 2 : pad;
  const y = height * k + pad * 2 <= canvas.h ? (canvas.h - height * k) / 2 : pad;
  return { k, x, y };
}
