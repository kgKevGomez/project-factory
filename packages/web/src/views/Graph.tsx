import type { ProjectExport } from "@pf/schema";
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useNow } from "../clock.ts";
import { useData } from "../data.ts";
import { buildGraph, relatedNodes, visibleStories, type GraphStoryNode, type GraphTaskNode } from "../model/graph.ts";
import { layoutGraph, storyInnerOrigin, type Box, type Point } from "../model/layout.ts";
import { storyHref } from "../model/route.ts";
import { effectiveTaskStatus } from "../model/time.ts";
import { replaceQuery } from "../router.ts";
import { statusLabel } from "../ui.tsx";

interface View {
  x: number;
  y: number;
  k: number;
}

/** Kept across navigation so the graph stays where the user left it. */
let savedView: View | null = null;

const MIN_K = 0.2;
const MAX_K = 2.5;

function clip(text: string, width: number, charPx = 6.1): string {
  const max = Math.max(4, Math.floor(width / charPx));
  return text.length <= max ? text : `${text.slice(0, max - 1)}...`;
}

function pathOf(points: Point[], dx: number, dy: number): string {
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
  state: "normal" | "selected" | "lit" | "faded";
  flash: boolean;
  onSelect: (id: string) => void;
  onOpen: (story: string, task: string) => void;
}) {
  const t = node.task;
  const status = effectiveTaskStatus(t, nowMs);
  const showWho = (status === "assigned" || status === "inactive") && t.assignment;
  const overlap = t.overlaps.length > 0;
  return (
    <g
      className={`gnode task ${state}${flash ? " flash-svg" : ""}`}
      transform={`translate(${box.x},${box.y})`}
      data-testid={`graph-task-${node.story}-${t.id}`}
      data-status={status}
      data-ready={t.ready_to_start ? "true" : "false"}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(node.id);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onOpen(node.story, t.id);
      }}
    >
      <title>
        {`${t.id} ${t.title}: ${statusLabel(status)}${t.impacted_areas.length ? `\nImpacted areas: ${t.impacted_areas.join(", ")}` : ""}${overlap ? `\nOverlaps: ${t.overlaps.map((o) => `${o.area} with ${o.with} (${o.driver})`).join(", ")}` : ""}`}
      </title>
      <rect className="gbox" width={box.w} height={box.h} rx="6" />
      <rect className={`gstripe st-bg-${status}`} width="5" height={box.h} rx="2" />
      <text className="gt1" x="12" y="17">
        {clip(`${t.id}  ${t.title}`, box.w - 20)}
      </text>
      <text className={`gt2 st-text-${status}`} x="12" y="33">
        {statusLabel(status)}
      </text>
      {t.ready_to_start ? (
        <g className="ready-mark" transform={`translate(${box.w - 8 - (overlap ? 18 : 0)},33)`}>
          <rect x="-62" y="-9" width="62" height="14" rx="7" className="ready-pill" />
          <text x="-31" y="2" textAnchor="middle">
            ready to start
          </text>
        </g>
      ) : null}
      {t.ready_to_start && overlap ? (
        <g className="overlap-mark" transform={`translate(${box.w - 20},25)`}>
          <title>{`Shares an impacted area with a task in progress: ${t.overlaps.map((o) => `${o.area} with ${o.with}`).join(", ")}`}</title>
          <path d="M7 0 14 13H0z" />
          <text x="7" y="11" textAnchor="middle">
            !
          </text>
        </g>
      ) : null}
      {showWho ? (
        <text className="gt3" x="12" y="47">
          {clip(`${shortDriver(t.assignment?.driver ?? "")} / ${t.assignment?.model ?? "agent not seen yet"}`, box.w - 20, 5.6)}
        </text>
      ) : null}
    </g>
  );
}

function StoryNode({
  node,
  box,
  inner,
  state,
  nowMs,
  flash,
  selected,
  related,
  taskFlash,
  onSelect,
  onOpen,
}: {
  node: GraphStoryNode;
  box: Box;
  inner: { boxes: Map<string, Box> };
  state: "normal" | "selected" | "lit" | "faded";
  nowMs: number;
  flash: boolean;
  selected: string | null;
  related: Set<string> | null;
  taskFlash: Set<string>;
  onSelect: (id: string) => void;
  onOpen: (story: string, task?: string) => void;
}) {
  const origin = storyInnerOrigin();
  const s = node.story;
  return (
    <g
      className={`gnode story ${state}${flash ? " flash-svg" : ""}`}
      transform={`translate(${box.x},${box.y})`}
      data-testid={`graph-story-${s.id}`}
      data-status={s.status}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(s.id);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onOpen(s.id);
      }}
    >
      <rect className="gbox" width={box.w} height={box.h} rx="9" />
      <rect className={`gstripe-top st-bg-${s.status}`} width={box.w} height="5" rx="2" />
      <text className="gt1" x="12" y="22">
        {s.id}
      </text>
      <text className={`gt2 st-text-${s.status}`} x={12 + s.id.length * 6.8 + 8} y="22">
        {statusLabel(s.status)}
      </text>
      <a href={storyHref(s.id)} onClick={(e) => e.stopPropagation()}>
        <text className="glink" x={box.w - 12} y="22" textAnchor="end">
          open
        </text>
      </a>
      <text className="gtitle" x="12" y="38">
        {clip(s.title, box.w - 24, 5.8)}
      </text>
      {node.tasks.map((t) => {
        const b = inner.boxes.get(t.id);
        if (!b) return null;
        const own = selected === null || related === null ? "normal" : t.id === selected ? "selected" : related.has(t.id) ? "lit" : "faded";
        // When the selection is another story, the tasks of every highlighted story stay readable.
        const holdsSelection = node.tasks.some((x) => x.id === selected);
        const ts = own === "faded" && state !== "faded" && !holdsSelection ? "normal" : own;
        return (
          <TaskNode
            key={t.id}
            node={t}
            box={{ ...b, x: b.x + origin.x, y: b.y + origin.y }}
            nowMs={nowMs}
            state={ts}
            flash={taskFlash.has(t.id)}
            onSelect={onSelect}
            onOpen={onOpen}
          />
        );
      })}
    </g>
  );
}

export function Graph({ project, query }: { project: ProjectExport; query: Record<string, string> }) {
  const nowMs = useNow();
  const { flash } = useData();
  const showDone = query.done === "1";
  const selected = query.sel ?? null;
  const model = useMemo(() => buildGraph(project, showDone), [project, showDone]);
  const layout = useMemo(() => layoutGraph(model), [model]);
  const related = useMemo(() => (selected ? relatedNodes(model, selected) : null), [model, selected]);
  const svgRef = useRef<SVGSVGElement>(null);
  const [view, setViewState] = useState<View>(() => savedView ?? { x: 20, y: 20, k: 1 });
  const viewRef = useRef(view);
  const setView = (v: View) => {
    viewRef.current = v;
    savedView = v;
    setViewState(v);
  };
  const moved = useRef(false);

  const fit = () => {
    const el = svgRef.current;
    if (!el || layout.width === 0) return;
    const r = el.getBoundingClientRect();
    const k = Math.min(1, Math.max(MIN_K, Math.min((r.width - 24) / layout.width, (r.height - 24) / layout.height)));
    setView({ k, x: Math.max(12, (r.width - layout.width * k) / 2), y: Math.max(12, (r.height - layout.height * k) / 2) });
  };

  useEffect(() => {
    if (!savedView) fit();
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const cur = viewRef.current;
      const k = Math.min(MAX_K, Math.max(MIN_K, cur.k * Math.exp(-e.deltaY * 0.0015)));
      const px = e.clientX - r.left;
      const py = e.clientY - r.top;
      const wx = (px - cur.x) / cur.k;
      const wy = (py - cur.y) / cur.k;
      setView({ k, x: px - wx * k, y: py - wy * k });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
      setView({ ...start, x: start.x + dx, y: start.y + dy });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const withQuery = (patch: Record<string, string | null>) => {
    const next = { ...query };
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) delete next[k];
      else next[k] = v;
    }
    replaceQuery(next);
  };
  const select = (id: string) => {
    if (moved.current) return;
    withQuery({ sel: selected === id ? null : id });
  };
  const open = (story: string, task?: string) => {
    window.location.hash = storyHref(story, task ?? null);
  };
  const zoom = (factor: number) => {
    const el = svgRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const cur = viewRef.current;
    const k = Math.min(MAX_K, Math.max(MIN_K, cur.k * factor));
    const px = r.width / 2;
    const py = r.height / 2;
    setView({ k, x: px - ((px - cur.x) / cur.k) * k, y: py - ((py - cur.y) / cur.k) * k });
  };

  const hidden = project.stories.length - visibleStories(project.stories, showDone).length;
  const taskFlash = flash.project.tasks;
  const stateOf = (id: string): "normal" | "selected" | "lit" | "faded" =>
    selected === null || related === null ? "normal" : id === selected ? "selected" : related.has(id) ? "lit" : "faded";
  const edgeState = (from: string, to: string): "normal" | "lit" | "faded" =>
    related === null ? "normal" : related.has(from) && related.has(to) ? "lit" : "faded";

  return (
    <main className="page graph-page">
      <div className="graph-bar">
        <label className="check">
          <input type="checkbox" checked={showDone} onChange={(e) => withQuery({ done: e.target.checked ? "1" : null })} />
          Show done and cancelled stories{hidden > 0 && !showDone ? ` (${hidden} hidden)` : ""}
        </label>
        <span className="muted hint">Click a node to highlight what it waits on and what waits on it. Double-click to open. Drag to pan, scroll to zoom.</span>
        <div className="legend">
          {(["blocked", "open", "assigned", "inactive", "in_review", "done", "dropped"] as const).map((s) => (
            <span key={s} className="legend-item">
              <i className={`st-bg-${s}`} />
              {statusLabel(s)}
            </span>
          ))}
        </div>
        <div className="zoom">
          <button type="button" onClick={() => zoom(1 / 1.25)} aria-label="Zoom out">-</button>
          <button type="button" onClick={() => zoom(1.25)} aria-label="Zoom in">+</button>
          <button type="button" onClick={fit}>Fit</button>
        </div>
      </div>
      <svg
        ref={svgRef}
        className="graph-svg"
        data-testid="graph-canvas"
        onPointerDown={onPointerDown}
        onClick={() => {
          if (!moved.current && selected) withQuery({ sel: null });
        }}
      >
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" className="arrow" />
          </marker>
          <marker id="arrow-lit" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" className="arrow lit" />
          </marker>
        </defs>
        <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
          {layout.edges.map((e) => {
            const st = edgeState(e.edge.from, e.edge.to);
            return (
              <path
                key={`${e.edge.from}>${e.edge.to}`}
                className={`gedge story-edge ${st}`}
                d={pathOf(e.points, 0, 0)}
                markerEnd={st === "lit" ? "url(#arrow-lit)" : "url(#arrow)"}
                data-testid={`graph-edge-${e.edge.from}-${e.edge.to}`}
              />
            );
          })}
          {model.stories.map((s) => {
            const l = layout.stories.get(s.id);
            if (!l) return null;
            return (
              <StoryNode
                key={s.id}
                node={s}
                box={l.box}
                inner={l.tasks}
                state={stateOf(s.id)}
                nowMs={nowMs}
                flash={flash.project.stories.has(s.id)}
                selected={selected}
                related={related}
                taskFlash={taskFlash}
                onSelect={select}
                onOpen={open}
              />
            );
          })}
          {model.stories.map((s) => {
            const l = layout.stories.get(s.id);
            if (!l) return null;
            const o = storyInnerOrigin();
            return l.tasks.edges.map((e) => {
              const st = edgeState(e.edge.from, e.edge.to);
              return (
                <path
                  key={`${e.edge.from}>${e.edge.to}`}
                  className={`gedge task-edge ${st}`}
                  d={pathOf(e.points, l.box.x + o.x, l.box.y + o.y)}
                  markerEnd={st === "lit" ? "url(#arrow-lit)" : "url(#arrow)"}
                />
              );
            });
          })}
        </g>
      </svg>
      {model.stories.length === 0 ? <p className="empty">No stories to show.</p> : null}
    </main>
  );
}
