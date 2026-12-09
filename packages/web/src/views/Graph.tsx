import type { FeatureSummary, ProjectExport } from "@pf/schema";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { useNow } from "../clock.ts";
import { useData } from "../data.ts";
import {
  blocksCount,
  buildGraph,
  chainEdgeKeys,
  closedTasks,
  criticalChain,
  dueText,
  groupStories,
  openExceptions,
  openStories,
  relatedNodes,
  STATE_LABELS,
  stateTone,
  taskSegments,
  type FeatureState,
  type GraphGroup,
  type GraphModel,
  type GraphStoryNode,
  type GraphTaskNode,
  type GroupMode,
} from "../model/graph.ts";
import { barY, fitView, headerHeight, layoutGraph, PAD, taskHasWho, type Box, type FrameLayout } from "../model/layout.ts";
import { effectiveTaskStatus } from "../model/time.ts";
import { navigate, setQuery, useStoryHref } from "../router.ts";
import { Empty, Icon, Legend, Segmented, StatusPill, StoryLink, statusLabel, TaskBar, Who } from "../ui.tsx";
import "./graph.css";

interface View {
  x: number;
  y: number;
  k: number;
}

type NodeState = "normal" | "selected" | "lit" | "faded";

/** Zoom limits for the wheel and the buttons. Fit never goes below MIN_FIT; a larger graph is panned. */
const MIN_K = 0.2;
const MAX_K = 2.5;
const MIN_FIT = 0.6;
const FIT_PAD = 12;
/** The strip along the bottom of the canvas for the footer and the zoom controls. */
const FOOT_H = 40;
/** The floating selection card. */
const DETAIL_W = 280;

// ---- text measuring, so labels are cut to the node and never run out of it ----

type Face = "title" | "head" | "sm" | "xs" | "id" | "idxs" | "agent";
const FACES: Record<Face, { weight: number; px: number; mono: boolean }> = {
  title: { weight: 500, px: 12, mono: false },
  head: { weight: 500, px: 13, mono: false },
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
  const who = taskHasWho(t) && t.assignment ? t.assignment : null;
  const overlap = t.overlaps.length > 0;
  const idW = textWidth(t.id, "id");
  let right = box.w - 10;
  const warn = overlap ? right - 14 : null;
  if (warn !== null) right = warn - 6;
  const readyW = t.ready_to_start ? textWidth("ready to start", "xs") + 12 : 0;
  const readyX = right - readyW;
  const driverText = who ? ellipsize(shortDriver(who.driver), 64, "xs") : "";
  const agentText = who ? ellipsize(who.model ?? "agent not seen yet", box.w - 20 - textWidth(`${driverText} · `, "xs"), "agent") : "";
  const rowY = 30;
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
      <text className="t-id" x="10" y="17">
        {t.id}
      </text>
      <text className="t-title" x={10 + idW + 6} y="17">
        {ellipsize(t.title, box.w - 20 - idW - 6, "title")}
      </text>
      <circle className={`st-${status} tone-fill`} cx="14" cy={rowY} r="4" />
      <text className="t-status" x="24" y={rowY + 4}>
        {statusLabel(status)}
      </text>
      {t.ready_to_start ? (
        <g className="tone-info" transform={`translate(${readyX},${rowY - 8})`}>
          <title>Ready to start: nothing blocks it and nobody has it</title>
          <rect className="ready-bg" width={readyW} height="16" rx="8" />
          <text className="ready-text" x={readyW / 2} y="12" textAnchor="middle">
            ready to start
          </text>
        </g>
      ) : null}
      {warn !== null ? (
        <g className="tone-warn" transform={`translate(${warn},${rowY - 7})`}>
          <title>{`Shares an impacted area with a task in progress: ${t.overlaps.map((o) => `${o.area} with ${o.with}`).join(", ")}`}</title>
          <path className="warn-mark" d="M7 1.5 13 12.5H1zM7 5.5v3M7 10.5v.1" />
        </g>
      ) : null}
      {who ? (
        <text className="t-meta" x="10" y="49">
          {driverText}
          <tspan> · </tspan>
          <tspan className="t-agent">{agentText}</tspan>
        </text>
      ) : null}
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
  titleLines,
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
  titleLines: string[];
  children?: React.ReactNode;
  onSelect: (id: string) => void;
  onOpen: (story: string, task?: string) => void;
  onToggle: (id: string) => void;
}) {
  const s = node.story;
  const w = box.w;
  const idW = textWidth(s.id, "id");
  const by = barY(titleLines.length);
  const segs = taskSegments(s.tasks, nowMs);
  const total = s.tasks.length;
  const closed = closedTasks(s.tasks);
  const canExpand = total > 0;
  const barW = w - 24;
  const gaps = Math.max(0, segs.length - 1) * 2;
  let bx = 12;
  const prioX = 28 + idW + 8;
  const prio = `P${s.priority}`;
  const statusX = prioX + textWidth(prio, "idxs") + 8;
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
      data-expanded={expanded ? "true" : "false"}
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
      <circle className={`st-${s.status} tone-fill`} cx="16" cy="14" r="4" />
      <text className="t-id" x="28" y="18">
        {s.id}
      </text>
      <text className="t-prio" x={prioX} y="18">
        {prio}
      </text>
      <text className="t-meta" x={statusX} y="18">
        {statusLabel(s.status)}
      </text>
      {canExpand ? (
        <g
          className="expand-btn"
          transform={`translate(${w - 28},4)`}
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
              e.stopPropagation();
              toggle(e);
            }
          }}
        >
          <title>{expanded ? "Collapse tasks" : "Show tasks"}</title>
          <rect width="20" height="20" rx="4" />
          <path d={expanded ? "M6 12.5 10 8.5l4 4" : "M6 8.5l4 4 4-4"} />
        </g>
      ) : null}
      {titleLines.map((line, i) => (
        <text key={i} className="t-title" x="12" y={38 + i * 16}>
          {line}
        </text>
      ))}
      <rect className="track" x="12" y={by} width={barW} height="4" rx="2" />
      {segs.map((seg) => {
        const sw = ((barW - gaps) * seg.count) / total;
        const x = bx;
        bx += sw + 2;
        return <rect key={seg.status} className={`st-${seg.status} tone-fill`} x={x} y={by} width={sw} height="4" rx="2" />;
      })}
      <text className="t-meta" x="12" y={by + 21}>
        {total === 0 ? "No tasks yet" : `${closed} of ${total} tasks closed`}
      </text>
      {blocks > 0 ? (
        <text className="t-blocks" x={w - 12} y={by + 21} textAnchor="end">
          {`blocks ${blocks}`}
        </text>
      ) : null}
      {expanded ? <g transform={`translate(${PAD},${headerHeight(titleLines.length)})`}>{children}</g> : null}
    </g>
  );
}

const HEAD_FEATURE = 48;
const HEAD_STATE = 32;

/** Text of a frame head, measured so the frame is never narrower than it is. */
interface FrameHead {
  feature: boolean;
  isFeatureFrame: boolean;
  progress: string;
  due: { text: string; late: boolean } | null;
  stateWord: string;
  minW: number;
}

function frameHead(g: GraphGroup, nowMs: number): FrameHead {
  const feature = g.feature !== null || g.id === "none";
  const isFeatureFrame = g.id !== "none" && g.feature !== null;
  const progress = g.total === 0 ? "No stories yet" : `${g.done} of ${g.total} ${g.total === 1 ? "story" : "stories"} done`;
  const due = g.feature?.target_date ? dueText(g.feature.target_date, nowMs, g.state as FeatureState) : null;
  const stateWord = isFeatureFrame ? STATE_LABELS[g.state as FeatureState] : "";
  const titleW = textWidth(g.title, "head");
  const rowA = 30 + titleW + (stateWord ? 8 + textWidth(stateWord, "xs") : 0) + (g.total > 0 ? 12 + FRAME_BAR : 0) + 12;
  const rowB = 12 + textWidth(progress, "xs") + (due ? 8 + textWidth(due.text, "xs") : 0) + 12;
  return { feature, isFeatureFrame, progress, due, stateWord, minW: Math.ceil(Math.max(rowA, rowB)) };
}

const FRAME_BAR = 72;

function FrameBox({
  frame,
  group,
  head,
  selected,
  faded,
  onSelect,
}: {
  frame: FrameLayout;
  group: GraphGroup;
  head: FrameHead;
  selected: boolean;
  faded: boolean;
  onSelect: (sel: string) => void;
}) {
  const { box } = frame;
  const feature = head.feature;
  const total = group.segments.reduce((n, x) => n + x.count, 0);
  let bx = box.w - 12 - FRAME_BAR;
  const gaps = Math.max(0, group.segments.length - 1) * 2;
  return (
    <g
      className={`gframe${selected ? " selected" : ""}${faded ? " faded" : ""}`}
      transform={`translate(${box.x},${box.y})`}
      data-testid={`graph-frame-${group.id}`}
      data-state={group.state}
    >
      <rect className="frame-box" width={box.w} height={box.h} rx="12" />
      <g
        className="frame-head"
        tabIndex={0}
        role="button"
        aria-pressed={selected}
        aria-label={`${group.title}: ${head.progress}`}
        onClick={(e) => {
          e.stopPropagation();
          onSelect(group.sel);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelect(group.sel);
          }
        }}
      >
        <rect className="frame-hit" width={box.w} height={frame.headH} rx="12" />
        {feature ? (
          <>
            {head.isFeatureFrame ? <circle className={`${stateTone(group.state)} tone-fill`} cx="18" cy="19" r="4" /> : null}
            <text className="f-title" x={head.isFeatureFrame ? 30 : 12} y="23">
              {group.title}
              {head.stateWord ? (
                <tspan className="f-meta" dx="8">
                  {head.stateWord}
                </tspan>
              ) : null}
            </text>
            {total > 0 ? (
              <>
                <rect className="track" x={box.w - 12 - FRAME_BAR} y="16" width={FRAME_BAR} height="4" rx="2" />
                {group.segments.map((seg) => {
                  const sw = ((FRAME_BAR - gaps) * seg.count) / total;
                  const x = bx;
                  bx += sw + 2;
                  return <rect key={seg.status} className={`st-${seg.status} tone-fill`} x={x} y="16" width={sw} height="4" rx="2" />;
                })}
              </>
            ) : null}
            <text className="f-meta" x="12" y="40">
              {head.progress}
              {head.due ? (
                <tspan className={head.due.late ? "f-late" : "f-due"} dx="8">
                  {head.due.text}
                </tspan>
              ) : null}
            </text>
          </>
        ) : (
          <>
            <circle className={`${stateTone(group.state)} tone-fill`} cx="18" cy="17" r="4" />
            <text className="f-title" x="30" y="21">
              {group.title}
              <tspan className="f-meta" dx="8">
                {group.total}
              </tspan>
            </text>
          </>
        )}
      </g>
      {group.stories.length === 0 ? (
        <text className="f-empty" x="12" y={frame.headH + 16}>
          No stories yet
        </text>
      ) : null}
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

function Detail({
  model,
  features,
  id,
  nowMs,
  left,
  cardRef,
  onClear,
}: {
  model: GraphModel;
  features: readonly FeatureSummary[];
  id: string;
  nowMs: number;
  /** The card moves to the left corner when the selection sits under the right one. */
  left: boolean;
  cardRef: RefObject<HTMLElement | null>;
  onClear: () => void;
}) {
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
  const feature = features.find((f) => f.id === node.story.feature);
  return (
    <aside ref={cardRef} className={`graph-detail${left ? " left" : ""}`} data-testid="graph-detail" aria-label="Selection">
      <div className="row between">
        <div className="row">
          <StatusPill status={status} />
          <span className="id">{task ? `${story}/${task}` : story}</span>
        </div>
        <button type="button" className="icon-btn" aria-label="Clear the selection" onClick={onClear}>
          <Icon name="close" size={14} />
        </button>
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
          <span className="xs muted">{node.story.tasks.length === 0 ? "No tasks yet" : `${closedTasks(node.story.tasks)} of ${node.story.tasks.length} tasks closed`}</span>
        </div>
      ) : null}
      <div className="col gap-1">
        <span className="label">Feature</span>
        <span className="text-2">{feature ? feature.title : "No Feature"}</span>
      </div>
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
    </aside>
  );
}

// ---- the view ----

export function Graph({ project, query }: { project: ProjectExport; query: Record<string, string> }) {
  const nowMs = useNow();
  const { flash } = useData();
  const hrefOf = useStoryHref();
  const showDone = query.done !== "0";
  const showCancelled = query.cancelled === "1";
  const mode: GroupMode = query.group === "feature" || query.group === "state" ? query.group : project.features.length > 0 ? "feature" : "state";
  const model = useMemo(() => buildGraph(project, { showDone, showCancelled }), [project, showDone, showCancelled]);
  const open = useMemo(() => openStories(model, query.open, query.closed), [model, query.open, query.closed]);
  const expandable = useMemo(() => model.stories.filter((s) => s.tasks.length > 0).map((s) => s.id), [model]);
  const groups = useMemo(() => groupStories(model, project, mode), [model, project, mode]);

  const chain = useMemo(() => criticalChain(model), [model]);
  const chainKeys = useMemo(() => chainEdgeKeys(chain), [chain]);

  const groupSel = query.sel?.startsWith("group:") ? groups.find((g) => g.sel === query.sel) : undefined;
  // A selected task of a collapsed story stands for its story; an unknown id selects nothing.
  const selected = useMemo(() => {
    const raw = query.sel;
    if (!raw || raw.startsWith("group:")) return null;
    const { story, task } = linkLabel(raw);
    const node = model.stories.find((s) => s.id === story);
    if (!node) return null;
    if (task && (!open.has(story) || !node.tasks.some((t) => t.task.id === task))) return story;
    return raw;
  }, [query.sel, model, open]);
  const related = useMemo(() => (selected ? relatedNodes(model, selected) : null), [model, selected]);
  const groupLit = useMemo(() => (groupSel ? new Set(groupSel.stories) : null), [groupSel]);
  const selectedStory = selected ? linkLabel(selected).story : null;

  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  // The footer along the bottom edge of the canvas keeps its own strip.
  const canvasArea = { w: size.w, h: size.h - FOOT_H };
  const [fontTick, setFontTick] = useState(0);
  const detailRef = useRef<HTMLElement>(null);
  const [detailH, setDetailH] = useState(320);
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

  // Titles wrap to the width of their box: two lines at most.
  const titles = useMemo(() => {
    const m = new Map(model.stories.map((n) => [n.id, n.story.title]));
    return (id: string, width: number) => wrapTitle(m.get(id) ?? "", width - 24);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, fontTick]);
  const heads = useMemo(
    () => new Map(groups.map((g) => [g.id, frameHead(g, nowMs)])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [groups, Math.floor(nowMs / 86_400_000), fontTick],
  );
  const layout = useMemo(
    () =>
      layoutGraph(
        model,
        groups.map((g) => {
          const h = heads.get(g.id);
          return { id: g.id, stories: g.stories, headH: mode === "feature" ? HEAD_FEATURE : HEAD_STATE, minW: mode === "feature" ? (h?.minW ?? 0) : 0 };
        }),
        open,
        (id, width) => titles(id, width).length,
        canvasArea,
        mode === "feature" ? "columns" : "rows",
        mode === "feature",
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [model, groups, heads, mode, open, titles, size.w, size.h],
  );

  const [view, setViewState] = useState<View>({ x: FIT_PAD, y: FIT_PAD, k: 1 });
  const viewRef = useRef(view);
  const touched = useRef(false);
  const fitKeyRef = useRef("");
  const moved = useRef(false);
  const [animating, setAnimating] = useState(false);
  const panned = useRef(false);
  const setView = (v: View) => {
    viewRef.current = v;
    setViewState(v);
  };
  const glide = (v: View) => {
    setAnimating(true);
    setView(v);
    window.setTimeout(() => setAnimating(false), 260);
  };
  const fit = () => {
    touched.current = false;
    if (size.w > 0) setView(fitView(layout.width, layout.height, canvasArea, MIN_FIT, FIT_PAD));
  };
  const fitKey = `${mode}|${[...layout.stories.keys()].join(",")}|${[...open].join(",")}`;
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
    setQuery({ sel: query.sel === id || (selected === id && !query.sel?.startsWith("group:")) ? null : id });
  };
  const openStory = (story: string, task?: string) => navigate(hrefOf(story, task ?? null));
  const writeOpen = (want: ReadonlySet<string>) => setQuery(openExceptions(model, want));
  const toggle = (id: string) => {
    const next = new Set(open);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    writeOpen(next);
  };

  const taskFlash = flash.project.tasks;
  const stateOf = (id: string): NodeState => {
    if (groupLit) return groupLit.has(id) ? "normal" : "faded";
    return related === null ? "normal" : id === selected ? "selected" : related.has(id) ? "lit" : "faded";
  };
  const taskState = (story: string, id: string): NodeState => {
    if (related === null) return "normal";
    if (id === selected) return "selected";
    if (related.has(id)) return "lit";
    return story === selectedStory && selected !== story ? "faded" : "normal";
  };
  const edgeState = (from: string, to: string, story?: string): "normal" | "lit" | "faded" => {
    if (groupLit) return groupLit.has(from) || groupLit.has(to) ? "normal" : "faded";
    if (related === null) return "normal";
    if (related.has(from) && related.has(to)) return "lit";
    return story !== undefined && story !== selectedStory ? "normal" : "faded";
  };
  const markerOf = (st: string, crit: boolean) => (st === "lit" ? "url(#arrow-lit)" : crit ? "url(#arrow-crit)" : "url(#arrow)");

  // The card goes to the corner where it covers less of what is lit.
  const cardCover = (leftSide: boolean): number => {
    const x0 = leftSide ? 12 : size.w - DETAIL_W - 12;
    let cover = 0;
    for (const id of related ?? []) {
      const b = layout.stories.get(linkLabel(id).story)?.box;
      if (!b || id.includes("/")) continue;
      const bx = view.x + b.x * view.k;
      const by = view.y + b.y * view.k;
      if (bx < x0 + DETAIL_W && bx + b.w * view.k > x0 && by < 12 + detailH && by + b.h * view.k > 12) cover += id === selectedStory ? 4 : 1;
    }
    return cover;
  };
  const detailLeft = selected !== null && cardCover(true) < cardCover(false);
  useLayoutEffect(() => {
    if (detailRef.current) setDetailH(detailRef.current.offsetHeight);
  }, [selected, nowMs]);
  // When the card would cover a lit story, the graph glides so that what is lit sits beside the card, if it fits there.
  useLayoutEffect(() => {
    if (size.w === 0) return;
    if (!related) {
      if (panned.current && !touched.current) glide(fitView(layout.width, layout.height, canvasArea, MIN_FIT, FIT_PAD));
      panned.current = false;
      return;
    }
    const boxes = [...related].flatMap((id) => (id.includes("/") ? [] : [layout.stories.get(id)?.box ?? []])).flat();
    if (boxes.length === 0) return;
    const cur = viewRef.current;
    const cardH = detailRef.current?.offsetHeight ?? detailH;
    const cardX = size.w - DETAIL_W - 12;
    const covered = boxes.some((b) => {
      const bx = cur.x + b.x * cur.k;
      const by = cur.y + b.y * cur.k;
      return bx < cardX + DETAIL_W && bx + b.w * cur.k > cardX && by < 12 + cardH && by + b.h * cur.k > 12;
    });
    if (!covered) return;
    const x1 = Math.min(...boxes.map((b) => b.x)) * cur.k;
    const x2 = Math.max(...boxes.map((b) => b.x + b.w)) * cur.k;
    const y1 = Math.min(...boxes.map((b) => b.y)) * cur.k;
    const y2 = Math.max(...boxes.map((b) => b.y + b.h)) * cur.k;
    const freeR = cardX - 12;
    if (x2 - x1 > freeR - FIT_PAD || y2 - y1 > canvasArea.h - FIT_PAD * 2) return;
    const nx = Math.max(FIT_PAD - x1, Math.min(cur.x, freeR - x2));
    const ny = Math.max(FIT_PAD - y1, Math.min(cur.y, canvasArea.h - FIT_PAD - y2));
    panned.current = true;
    glide({ k: cur.k, x: nx, y: ny });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);
  const groupOf = new Map(groups.map((g) => [g.id, g]));
  const anyOpen = open.size > 0;
  const allOpen = expandable.length > 0 && expandable.every((id) => open.has(id));
  return (
    <div className="page wide fill graph-page">
      <div className="graph-toolbar">
        <div className="row" data-testid="graph-group">
          <span className="xs muted">Group by</span>
          <Segmented
            label="Group by"
            value={mode}
            onChange={(v) => setQuery({ group: v })}
            options={[
              { value: "feature", label: "Feature" },
              { value: "state", label: "State" },
            ]}
          />
        </div>
        <div className="row gap-1">
          <button type="button" className="btn" data-testid="graph-collapse-all" disabled={!anyOpen} onClick={() => writeOpen(new Set())}>
            Collapse all
          </button>
          <button type="button" className="btn" data-testid="graph-expand-all" disabled={allOpen || expandable.length === 0} onClick={() => writeOpen(new Set(expandable))}>
            Expand all
          </button>
        </div>
        <label className="graph-toggle">
          <input type="checkbox" checked={!showDone} onChange={(e) => setQuery({ done: e.target.checked ? "0" : null })} />
          Hide done stories
        </label>
        {model.cancelled > 0 ? (
          <label className="graph-toggle">
            <input type="checkbox" checked={showCancelled} onChange={(e) => setQuery({ cancelled: e.target.checked ? "1" : null })} />
            {`Show cancelled stories (${model.cancelled})`}
          </label>
        ) : null}
      </div>
      <div className="graph-canvas-wrap" ref={wrapRef}>
        <svg
          ref={svgRef}
          className="graph-svg"
          data-testid="graph-canvas"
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
          <g className={`graph-view${animating ? " animating" : ""}`} style={{ transform: `translate(${view.x}px,${view.y}px) scale(${view.k})` }}>
            {layout.edges.map((e) => {
              const st = edgeState(e.edge.from, e.edge.to);
              const crit = chainKeys.has(`${e.edge.from}>${e.edge.to}`);
              return (
                <path
                  key={`${e.edge.from}>${e.edge.to}`}
                  className={`gedge story-edge ${st}${crit ? " crit" : ""}`}
                  d={e.d}
                  markerEnd={markerOf(st, crit)}
                  data-testid={`graph-edge-${e.edge.from}-${e.edge.to}`}
                  data-critical={crit ? "true" : undefined}
                />
              );
            })}
            {layout.frames.map((f) => {
              const g = groupOf.get(f.id);
              const h = heads.get(f.id);
              if (!g || !h) return null;
              return (
                <FrameBox
                  key={f.id}
                  frame={f}
                  group={g}
                  head={h}
                  selected={groupSel?.id === g.id}
                  faded={groupLit !== null && groupSel?.id !== g.id}
                  onSelect={select}
                />
              );
            })}
            {model.stories.map((s) => {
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
                  titleLines={titles(s.id, l.box.w)}
                  onSelect={select}
                  onOpen={openStory}
                  onToggle={toggle}
                >
                  {isOpen && l.tasks ? (
                    <>
                      {l.tasks.edges.map((e) => {
                        const st = edgeState(e.edge.from, e.edge.to, s.id);
                        return <path key={`${e.edge.from}>${e.edge.to}`} className={`gedge task-edge ${st}`} d={e.d} markerEnd={markerOf(st, false)} />;
                      })}
                      {s.tasks.map((t) => {
                        const b = l.tasks?.boxes.get(t.id);
                        if (!b) return null;
                        return (
                          <TaskNode key={t.id} node={t} box={b} nowMs={nowMs} state={taskState(s.id, t.id)} flash={taskFlash.has(t.id)} onSelect={select} onOpen={openStory} />
                        );
                      })}
                    </>
                  ) : null}
                </StoryNode>
              );
            })}
          </g>
        </svg>
        {model.stories.length === 0 ? (
          <div className="graph-empty">
            <Empty>There are no stories to draw yet. Stories appear here as the team adds them with `pf`.</Empty>
          </div>
        ) : null}
        <div className="graph-foot">
          <span className="graph-hint">Click to highlight, double-click to open, drag to pan, scroll to zoom.</span>
          <span className="graph-key">
            <Legend items={(["draft", "ready", "blocked", "in_progress", "in_review", "done"] as const).map((st) => ({ label: statusLabel(st), tone: `st-${st}` }))} />
            {chain.length > 0 ? (
              <span className="graph-chain-key">
                <svg aria-hidden="true">
                  <line x1="2" y1="2" x2="14" y2="2" />
                </svg>
                Longest chain of unfinished work
              </span>
            ) : null}
          </span>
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
        {selected ? <Detail model={model} features={project.features} id={selected} nowMs={nowMs} left={detailLeft} cardRef={detailRef} onClear={() => setQuery({ sel: null })} /> : null}
      </div>
    </div>
  );
}
