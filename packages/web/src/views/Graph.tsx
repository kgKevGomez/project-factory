import type { ProjectExport } from "@pf/schema";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { useNow } from "../clock.ts";
import { useData } from "../data.ts";
import {
  blocksCount,
  buildGraph,
  chainEdgeKeys,
  closedTasks,
  criticalChain,
  relatedNodes,
  taskSegments,
  unconnectedStories,
  visibleStories,
  type GraphModel,
  type GraphStoryNode,
  type GraphTaskNode,
} from "../model/graph.ts";
import { fitView, headerHeight, layoutGraph, PAD, STORY_W, type Box, type Direction, type GraphLayout, type Point } from "../model/layout.ts";
import { effectiveTaskStatus } from "../model/time.ts";
import { navigate, setQuery, useStoryHref } from "../router.ts";
import { Empty, Icon, Legend, Section, StatusDot, StatusPill, StoryId, StoryLink, statusLabel, TaskBar, Who } from "../ui.tsx";
import "./graph.css";

interface View {
  x: number;
  y: number;
  k: number;
}

type NodeState = "normal" | "selected" | "lit" | "faded";

/** Zoom limits for the wheel and the buttons. Fit never goes below MIN_FIT; a larger graph is fitted by width and panned. */
const MIN_K = 0.2;
const MAX_K = 2.5;
const MIN_FIT = 0.6;
const FIT_PAD = 24;

// ---- text measuring, so labels are cut to the node and never run out of it ----

type Face = "title" | "sm" | "xs" | "id" | "idxs" | "agent";
const FACES: Record<Face, { weight: number; px: number; mono: boolean }> = {
  title: { weight: 500, px: 12, mono: false },
  sm: { weight: 400, px: 12, mono: false },
  xs: { weight: 400, px: 11, mono: false },
  id: { weight: 400, px: 12, mono: true },
  idxs: { weight: 400, px: 11, mono: true },
  agent: { weight: 400, px: 11, mono: true },
};

let ctx: CanvasRenderingContext2D | null | undefined;
const widths = new Map<string, number>();

function textWidth(text: string, face: Face): number {
  const key = `${face}|${text}`;
  const known = widths.get(key);
  if (known !== undefined) return known;
  if (ctx === undefined) ctx = document.createElement("canvas").getContext("2d");
  const f = FACES[face];
  let w = text.length * f.px * (f.mono ? 0.6 : 0.55);
  if (ctx) {
    const family = f.mono
      ? getComputedStyle(document.documentElement).getPropertyValue("--font-mono")
      : getComputedStyle(document.body).fontFamily;
    ctx.font = `${f.weight} ${f.px}px ${family}`;
    w = ctx.measureText(text).width;
  }
  widths.set(key, w);
  return w;
}

function ellipsize(text: string, max: number, face: Face): string {
  if (textWidth(text, face) <= max) return text;
  let n = text.length;
  while (n > 1 && textWidth(`${text.slice(0, n)}…`, face) > max) n--;
  return `${text.slice(0, n).trimEnd()}…`;
}

/** Up to two lines; the second ends with an ellipsis when the title is longer. */
function wrapTitle(text: string, max: number): string[] {
  if (textWidth(text, "title") <= max) return [text];
  const words = text.split(/\s+/);
  let first = "";
  let i = 0;
  while (i < words.length) {
    const next = first ? `${first} ${words[i]}` : (words[i] as string);
    if (textWidth(next, "title") > max) break;
    first = next;
    i++;
  }
  if (!first) return [ellipsize(text, max, "title")];
  return [first, ellipsize(words.slice(i).join(" "), max, "title")];
}

function pathOf(points: Point[], dx = 0, dy = 0): string {
  const p = points.map((q) => ({ x: q.x + dx, y: q.y + dy }));
  const first = p[0];
  const last = p[p.length - 1];
  if (!first || !last) return "";
  if (p.length < 3) return `M${first.x},${first.y} L${last.x},${last.y}`;
  let d = `M${first.x},${first.y}`;
  for (let i = 1; i < p.length - 1; i++) {
    const c = p[i] as Point;
    const n = p[i + 1] as Point;
    d += ` Q${c.x},${c.y} ${(c.x + n.x) / 2},${(c.y + n.y) / 2}`;
  }
  return `${d} L${last.x},${last.y}`;
}

function shortDriver(driver: string): string {
  return driver.split("@")[0] ?? driver;
}

// ---- nodes ----

function TaskNode({
  node,
  box,
  nowMs,
  state,
  flash,
  onSelect,
  onOpen,
}: {
  node: GraphTaskNode;
  box: Box;
  nowMs: number;
  state: NodeState;
  flash: boolean;
  onSelect: (id: string) => void;
  onOpen: (story: string, task?: string) => void;
}) {
  const t = node.task;
  const status = effectiveTaskStatus(t, nowMs);
  const who = (status === "assigned" || status === "inactive") && t.assignment ? t.assignment : null;
  const overlap = t.overlaps.length > 0;
  const idW = textWidth(t.id, "id");
  let right = box.w - 10;
  const warn = overlap ? right - 14 : null;
  if (warn !== null) right = warn - 6;
  const readyW = t.ready_to_start ? textWidth("ready to start", "xs") + 12 : 0;
  const readyX = right - readyW;
  const driver = who ? shortDriver(who.driver) : "";
  const agent = who ? (who.model ?? "agent not seen yet") : "";
  const driverText = who ? ellipsize(driver, 72, "xs") : "";
  const agentText = who ? ellipsize(agent, box.w - 20 - textWidth(`${driverText} · `, "xs"), "agent") : "";
  return (
    <g
      className={`gnode task ${state}${flash ? " flash-svg" : ""}`}
      transform={`translate(${box.x},${box.y})`}
      data-testid={`graph-task-${node.story}-${t.id}`}
      data-status={status}
      data-ready={t.ready_to_start ? "true" : "false"}
      tabIndex={0}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(node.id);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onOpen(node.story, t.id);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") onOpen(node.story, t.id);
        if (e.key === " ") {
          e.preventDefault();
          onSelect(node.id);
        }
      }}
    >
      <title>
        {`${t.id} ${t.title}: ${statusLabel(status)}${t.impacted_areas.length ? `\nImpacted areas: ${t.impacted_areas.join(", ")}` : ""}${overlap ? `\nOverlaps: ${t.overlaps.map((o) => `${o.area} with ${o.with} (${o.driver})`).join(", ")}` : ""}`}
      </title>
      <rect className="gbox" width={box.w} height={box.h} rx="6" />
      <text className="t-id" x="10" y="18">
        {t.id}
      </text>
      <text className="t-title" x={10 + idW + 6} y="18">
        {ellipsize(t.title, box.w - 20 - idW - 6, "title")}
      </text>
      <circle className={`st-${status} tone-fill`} cx="14" cy="31" r="4" />
      <text className="t-status" x="24" y="35">
        {statusLabel(status)}
      </text>
      {t.ready_to_start ? (
        <g className="tone-info" transform={`translate(${readyX},23)`}>
          <title>Ready to start: nothing blocks it and nobody has it</title>
          <rect className="ready-bg" width={readyW} height="16" rx="8" />
          <text className="ready-text" x={readyW / 2} y="12" textAnchor="middle">
            ready to start
          </text>
        </g>
      ) : null}
      {warn !== null ? (
        <g className="tone-warn" transform={`translate(${warn},24)`}>
          <title>{`Shares an impacted area with a task in progress: ${t.overlaps.map((o) => `${o.area} with ${o.with}`).join(", ")}`}</title>
          <path className="warn-mark" d="M7 1.5 13 12.5H1zM7 5.5v3M7 10.5v.1" />
        </g>
      ) : null}
      {who ? (
        <text className="t-meta" x="10" y="51">
          {driverText}
          <tspan> · </tspan>
          <tspan className="t-agent">{agentText}</tspan>
        </text>
      ) : null}
    </g>
  );
}

function Pill({ x, y, text }: { x: number; y: number; text: string }) {
  const w = textWidth(text, "xs") + 12;
  return (
    <g transform={`translate(${x - w},${y})`}>
      <rect className="pill-bg" width={w} height="16" rx="8" />
      <text className="t-pill" x={w / 2} y="12" textAnchor="middle">
        {text}
      </text>
    </g>
  );
}

function StoryNode({
  node,
  box,
  expanded,
  blocks,
  state,
  nowMs,
  flash,
  children,
  onSelect,
  onOpen,
  onToggle,
}: {
  node: GraphStoryNode;
  box: Box;
  expanded: boolean;
  blocks: number;
  state: NodeState;
  nowMs: number;
  flash: boolean;
  children?: React.ReactNode;
  onSelect: (id: string) => void;
  onOpen: (story: string, task?: string) => void;
  onToggle: (id: string) => void;
}) {
  const s = node.story;
  const w = box.w;
  const idW = textWidth(s.id, "id");
  const lines = wrapTitle(s.title, STORY_W - 24);
  const barY = 54 + (lines.length - 1) * 16;
  const segs = taskSegments(s.tasks, nowMs);
  const total = s.tasks.length;
  const closed = closedTasks(s.tasks);
  const canExpand = total > 0;
  const blocksText = blocks > 0 ? `blocks ${blocks}` : null;
  const barW = w - 24;
  const gaps = Math.max(0, segs.length - 1) * 2;
  let bx = 12;
  const toggle = (e: { stopPropagation(): void }) => {
    e.stopPropagation();
    onToggle(s.id);
  };
  return (
    <g
      className={`gnode story ${state}${expanded ? " expanded" : ""}${flash ? " flash-svg" : ""}`}
      transform={`translate(${box.x},${box.y})`}
      data-testid={`graph-story-${s.id}`}
      data-status={s.status}
      tabIndex={0}
      role="group"
      aria-label={`${s.id} ${s.title}, ${statusLabel(s.status)}`}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(s.id);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onOpen(s.id);
      }}
      onKeyDown={(e: ReactKeyboardEvent<SVGGElement>) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" && canExpand) onToggle(s.id);
        if (e.key === " ") {
          e.preventDefault();
          onSelect(s.id);
        }
      }}
    >
      <title>{`${s.id} ${s.title}`}</title>
      <rect className="gbox" width={w} height={box.h} rx="8" />
      <circle className={`st-${s.status} tone-fill`} cx="16" cy="18" r="4" />
      <text className="t-id" x="28" y="22">
        {s.id}
      </text>
      <text className="t-meta" x={28 + idW + 8} y="22">
        {statusLabel(s.status)}
      </text>
      {canExpand ? (
        <g
          className="expand-btn"
          transform={`translate(${w - 28},8)`}
          role="button"
          tabIndex={0}
          aria-label={`${expanded ? "Collapse" : "Expand"} the tasks of ${s.id}`}
          aria-expanded={expanded}
          data-testid={`graph-expand-${s.id}`}
          onClick={toggle}
          onDoubleClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              toggle(e);
            }
          }}
        >
          <title>{expanded ? "Collapse tasks" : "Show tasks"}</title>
          <rect width="20" height="20" rx="4" />
          <path d={expanded ? "M6 12.5 10 8.5l4 4" : "M6 8.5l4 4 4-4"} />
        </g>
      ) : null}
      {lines.map((line, i) => (
        <text key={i} className="t-title" x="12" y={42 + i * 16}>
          {line}
        </text>
      ))}
      {expanded ? (
        <>
          {blocksText ? <Pill x={w - 36} y={9} text={blocksText} /> : null}
          <g transform={`translate(${PAD},${headerHeight(lines.length)})`}>{children}</g>
        </>
      ) : (
        <>
          <rect className="track" x="12" y={barY} width={barW} height="4" rx="2" />
          {segs.map((seg) => {
            const sw = ((barW - gaps) * seg.count) / total;
            const x = bx;
            bx += sw + 2;
            return <rect key={seg.status} className={`st-${seg.status} tone-fill`} x={x} y={barY} width={sw} height="4" rx="2" />;
          })}
          <text className="t-meta" x="12" y={barY + 24}>
            {total === 0 ? "No tasks" : `${closed} of ${total} tasks closed`}
          </text>
          {blocksText ? <Pill x={w - 12} y={barY + 11} text={blocksText} /> : null}
        </>
      )}
    </g>
  );
}

// ---- the selection ----

function linkLabel(id: string): { story: string; task: string | null } {
  const i = id.indexOf("/");
  return i === -1 ? { story: id, task: null } : { story: id.slice(0, i), task: id.slice(i + 1) };
}

/** One related node: its id as a link, then its title in muted text. */
function RelatedList({ model, ids }: { model: GraphModel; ids: string[] }) {
  if (ids.length === 0) return <span className="muted">Nothing</span>;
  return (
    <ul className="graph-related plain">
      {ids.map((id) => {
        const l = linkLabel(id);
        const node = model.stories.find((s) => s.id === l.story);
        const title = l.task ? node?.tasks.find((t) => t.task.id === l.task)?.task.title : node?.story.title;
        return (
          <li key={id}>
            <StoryLink id={l.story} task={l.task} title={id}>
              {l.task ?? l.story}
            </StoryLink>
            <span className="muted truncate">{title}</span>
          </li>
        );
      })}
    </ul>
  );
}

function Detail({ model, id, nowMs, onClear }: { model: GraphModel; id: string; nowMs: number; onClear: () => void }) {
  const { story, task } = linkLabel(id);
  const node = model.stories.find((s) => s.id === story);
  if (!node) return null;
  const t = task ? node.tasks.find((x) => x.task.id === task) : null;
  const edges = t ? node.taskEdges : model.storyEdges;
  const waitsOn = edges.filter((e) => e.to === id).map((e) => e.from);
  const blocks = edges.filter((e) => e.from === id).map((e) => e.to);
  const status = t ? effectiveTaskStatus(t.task, nowMs) : node.story.status;
  const title = t ? t.task.title : node.story.title;
  const total = t ? 0 : blocksCount(model, id);
  return (
    <div className="graph-detail" data-testid="graph-detail">
      <div className="row between">
        <h2 className="label">Selection</h2>
        <button type="button" className="icon-btn" aria-label="Clear the selection" onClick={onClear}>
          <Icon name="close" size={14} />
        </button>
      </div>
      <div className="graph-detail-card">
        <div className="row">
          <StatusPill status={status} />
          <span className="id">{task ?? story}</span>
        </div>
        <div className="graph-detail-title">{title}</div>
        {t ? (
          <span className="xs muted">
            Task of {story} {node.story.title}
          </span>
        ) : null}
        {t?.task.assignment ? <Who driver={t.task.assignment.driver} model={t.task.assignment.model} /> : null}
        {!t ? (
          <div className="col gap-1">
            <TaskBar tasks={node.story.tasks} nowMs={nowMs} thin />
            <span className="xs muted">{node.story.tasks.length === 0 ? "No tasks" : `${closedTasks(node.story.tasks)} of ${node.story.tasks.length} tasks closed`}</span>
          </div>
        ) : null}
        <div className="col gap-1">
          <span className="label">Waits on</span>
          <RelatedList model={model} ids={waitsOn} />
        </div>
        <div className="col gap-1">
          <span className="label">Blocks</span>
          <RelatedList model={model} ids={blocks} />
          {total > blocks.length ? <span className="xs muted">{`${total} unfinished stories wait on this one in total`}</span> : null}
        </div>
        <div>
          <StoryLink id={story} task={task} className="btn small-btn" testId="graph-open">
            Open
          </StoryLink>
        </div>
      </div>
    </div>
  );
}

// ---- the view ----

export function Graph({ project, query }: { project: ProjectExport; query: Record<string, string> }) {
  const nowMs = useNow();
  const { flash } = useData();
  const hrefOf = useStoryHref();
  const showDone = query.done === "1";
  const model = useMemo(() => buildGraph(project, showDone), [project, showDone]);
  const connected = useMemo(() => {
    const loose = new Set(unconnectedStories(model).map((s) => s.id));
    return model.stories.filter((s) => !loose.has(s.id));
  }, [model]);
  const loose = useMemo(() => unconnectedStories(model), [model]);
  const expandable = useMemo(() => connected.filter((s) => s.tasks.length > 0).map((s) => s.id), [connected]);
  const open = useMemo(() => {
    const asked = new Set((query.open ?? "").split(",").filter(Boolean));
    return new Set(expandable.filter((id) => asked.has(id)));
  }, [query.open, expandable]);
  const allOpen = expandable.length > 0 && expandable.every((id) => open.has(id));

  const chain = useMemo(() => criticalChain(model), [model]);
  const chainKeys = useMemo(() => chainEdgeKeys(chain), [chain]);

  // A selected task of a collapsed story stands for its story; an unknown id selects nothing.
  const selected = useMemo(() => {
    const raw = query.sel;
    if (!raw) return null;
    const { story, task } = linkLabel(raw);
    const node = model.stories.find((s) => s.id === story);
    if (!node) return null;
    if (task && (!open.has(story) || !node.tasks.some((t) => t.task.id === task))) return story;
    return raw;
  }, [query.sel, model, open]);
  const related = useMemo(() => (selected ? relatedNodes(model, selected) : null), [model, selected]);

  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  // The hint and key along the bottom edge of the canvas keep their own strip.
  const canvasArea = { w: size.w, h: size.h - 16 };
  const [fontTick, setFontTick] = useState(0);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    void document.fonts?.ready.then(() => {
      widths.clear();
      setFontTick((n) => n + 1);
    });
  }, []);

  // Lay out both ways and keep the one that fits the canvas at the larger scale (left to right on a tie).
  const titleLines = useMemo(() => {
    const m = new Map(model.stories.map((n) => [n.id, wrapTitle(n.story.title, STORY_W - 24).length]));
    return (id: string) => m.get(id) ?? 2;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, fontTick]);
  const layouts = useMemo(
    () => ({ LR: layoutGraph(model, open, "LR", titleLines), TB: layoutGraph(model, open, "TB", titleLines) }),
    [model, open, titleLines],
  );
  const fitScale = (l: GraphLayout): number => fitView(l.width, l.height, canvasArea, 0, FIT_PAD).k;
  const direction: Direction = size.w > 0 && fitScale(layouts.TB) > fitScale(layouts.LR) + 0.02 ? "TB" : "LR";
  const layout = layouts[direction];

  const [view, setViewState] = useState<View>({ x: FIT_PAD, y: FIT_PAD, k: 1 });
  const viewRef = useRef(view);
  const touched = useRef(false);
  const fitKeyRef = useRef("");
  const moved = useRef(false);
  const setView = (v: View) => {
    viewRef.current = v;
    setViewState(v);
  };
  const fit = () => {
    touched.current = false;
    if (size.w > 0) setView(fitView(layout.width, layout.height, canvasArea, MIN_FIT, FIT_PAD));
  };
  const fitKey = `${direction}|${[...layout.stories.keys()].join(",")}|${[...open].join(",")}`;
  useLayoutEffect(() => {
    if (size.w === 0) return;
    if (fitKeyRef.current !== fitKey) {
      fitKeyRef.current = fitKey;
      touched.current = false;
    }
    if (!touched.current) setView(fitView(layout.width, layout.height, canvasArea, MIN_FIT, FIT_PAD));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey, size.w, size.h, layout.width, layout.height]);

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      touched.current = true;
      const r = el.getBoundingClientRect();
      const cur = viewRef.current;
      const k = Math.min(MAX_K, Math.max(MIN_K, cur.k * Math.exp(-e.deltaY * 0.0015)));
      const px = e.clientX - r.left;
      const py = e.clientY - r.top;
      setView({ k, x: px - ((px - cur.x) / cur.k) * k, y: py - ((py - cur.y) / cur.k) * k });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    moved.current = false;
    const sx = e.clientX;
    const sy = e.clientY;
    const start = viewRef.current;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - sx;
      const dy = ev.clientY - sy;
      if (!moved.current && Math.hypot(dx, dy) < 4) return;
      moved.current = true;
      touched.current = true;
      setView({ ...start, x: start.x + dx, y: start.y + dy });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const zoom = (factor: number) => {
    touched.current = true;
    const cur = viewRef.current;
    const k = Math.min(MAX_K, Math.max(MIN_K, cur.k * factor));
    const px = size.w / 2;
    const py = size.h / 2;
    setView({ k, x: px - ((px - cur.x) / cur.k) * k, y: py - ((py - cur.y) / cur.k) * k });
  };

  const select = (id: string) => {
    if (moved.current) return;
    setQuery({ sel: selected === id ? null : id });
  };
  const openStory = (story: string, task?: string) => navigate(hrefOf(story, task ?? null));
  const writeOpen = (ids: Iterable<string>) => setQuery({ open: [...ids].join(",") || null });
  const toggle = (id: string) => {
    const next = new Set(open);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    writeOpen(next);
  };

  const hidden = project.stories.length - visibleStories(project.stories, showDone).length;
  const taskFlash = flash.project.tasks;
  const stateOf = (id: string): NodeState => (related === null ? "normal" : id === selected ? "selected" : related.has(id) ? "lit" : "faded");
  const taskState = (story: string, id: string): NodeState => {
    if (related === null) return "normal";
    if (id === selected) return "selected";
    if (related.has(id)) return "lit";
    return related.has(story) ? "normal" : "faded";
  };
  const edgeState = (from: string, to: string, story?: string): "normal" | "lit" | "faded" => {
    if (related === null) return "normal";
    if (related.has(from) && related.has(to)) return "lit";
    return story !== undefined && related.has(story) ? "normal" : "faded";
  };
  const markerOf = (st: string, crit: boolean) => (st === "lit" ? "url(#arrow-lit)" : crit ? "url(#arrow-crit)" : "url(#arrow)");

  const chainLegend = chain.length > 0;
  return (
    <div className="page wide fill graph-page">
      <div className="graph-toolbar">
        <label className="graph-toggle">
          <input type="checkbox" checked={showDone} onChange={(e) => setQuery({ done: e.target.checked ? "1" : null })} />
          Show done and cancelled stories{hidden > 0 && !showDone ? ` (${hidden} hidden)` : ""}
        </label>
        {expandable.length > 0 ? (
          <button type="button" className="btn" data-testid="graph-expand-all" onClick={() => writeOpen(allOpen ? [] : expandable)}>
            {allOpen ? "Collapse all" : "Expand all"}
          </button>
        ) : null}
        <div className="push">
          <Legend
            items={[
              ...(["draft", "ready", "blocked", "in_progress", "in_review", "done"] as const).map((s) => ({ label: statusLabel(s), tone: `st-${s}` })),
              ...(open.size > 0 ? [{ label: statusLabel("inactive"), tone: "st-inactive" }] : []),
            ]}
          />
        </div>
      </div>
      <div className="graph-body">
        <div className="graph-canvas-wrap" ref={wrapRef}>
          <svg
            ref={svgRef}
            className="graph-svg"
            data-testid="graph-canvas"
            data-direction={direction}
            onPointerDown={onPointerDown}
            onClick={() => {
              if (!moved.current && query.sel) setQuery({ sel: null });
            }}
          >
            <defs>
              {(["", "-crit", "-lit"] as const).map((suffix) => (
                <marker key={suffix} id={`arrow${suffix}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
                  <path d="M0,0 L10,5 L0,10 z" className={`arrow${suffix.replace("-", " ")}`} />
                </marker>
              ))}
            </defs>
            <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
              {layout.edges.map((e) => {
                const st = edgeState(e.edge.from, e.edge.to);
                const crit = chainKeys.has(`${e.edge.from}>${e.edge.to}`);
                return (
                  <path
                    key={`${e.edge.from}>${e.edge.to}`}
                    className={`gedge story-edge ${st}${crit ? " crit" : ""}`}
                    d={pathOf(e.points)}
                    markerEnd={markerOf(st, crit)}
                    data-testid={`graph-edge-${e.edge.from}-${e.edge.to}`}
                    data-critical={crit ? "true" : undefined}
                  />
                );
              })}
              {connected.map((s) => {
                const l = layout.stories.get(s.id);
                if (!l) return null;
                const isOpen = open.has(s.id) && l.tasks !== null;
                return (
                  <StoryNode
                    key={s.id}
                    node={s}
                    box={l.box}
                    expanded={isOpen}
                    blocks={blocksCount(model, s.id)}
                    state={stateOf(s.id)}
                    nowMs={nowMs}
                    flash={flash.project.stories.has(s.id)}
                    onSelect={select}
                    onOpen={openStory}
                    onToggle={toggle}
                  >
                    {isOpen && l.tasks ? (
                      <>
                        {l.tasks.edges.map((e) => {
                          const st = edgeState(e.edge.from, e.edge.to, s.id);
                          return <path key={`${e.edge.from}>${e.edge.to}`} className={`gedge task-edge ${st}`} d={pathOf(e.points)} markerEnd={markerOf(st, false)} />;
                        })}
                        {s.tasks.map((t) => {
                          const b = l.tasks?.boxes.get(t.id);
                          if (!b) return null;
                          return (
                            <TaskNode
                              key={t.id}
                              node={t}
                              box={b}
                              nowMs={nowMs}
                              state={taskState(s.id, t.id)}
                              flash={taskFlash.has(t.id)}
                              onSelect={select}
                              onOpen={openStory}
                            />
                          );
                        })}
                      </>
                    ) : null}
                  </StoryNode>
                );
              })}
            </g>
          </svg>
          {connected.length === 0 ? (
            <div className="graph-empty">
              <Empty>No story depends on another one, so there is no dependency graph to draw.</Empty>
            </div>
          ) : null}
          <div className="graph-foot">
            <span className="graph-hint truncate">Click to highlight, double-click to open, drag to pan, scroll to zoom.</span>
            {chainLegend ? (
              <span className="graph-chain-key">
                <svg aria-hidden="true">
                  <line x1="2" y1="2" x2="14" y2="2" />
                </svg>
                Longest chain of unfinished work
              </span>
            ) : null}
          </div>
          <div className="graph-controls">
            <button type="button" className="icon-btn" aria-label="Zoom out" onClick={() => zoom(1 / 1.25)}>
              −
            </button>
            <button type="button" className="icon-btn" aria-label="Zoom in" onClick={() => zoom(1.25)}>
              +
            </button>
            <button type="button" className="btn" onClick={fit}>
              Fit
            </button>
          </div>
        </div>
        <aside className="graph-side" aria-label="Selection and stories without dependencies">
          {selected ? (
            <Detail model={model} id={selected} nowMs={nowMs} onClear={() => setQuery({ sel: null })} />
          ) : null}
          {loose.length > 0 ? (
            <Section title="Not connected" count={loose.length} testId="graph-unconnected">
              <ul className="list">
                {loose.map((s) => (
                  <li key={s.id}>
                    <StoryLink id={s.id} className="graph-unconnected-row" testId={`graph-story-${s.id}`}>
                      <span className="row">
                        <StatusDot status={s.story.status} />
                        <StoryId id={s.id} />
                        <span className="xs muted push">{statusLabel(s.story.status)}</span>
                      </span>
                      <span className="truncate">{s.story.title}</span>
                      <TaskBar tasks={s.story.tasks} nowMs={nowMs} thin />
                    </StoryLink>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
