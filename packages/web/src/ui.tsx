import type { ExportAssignment, PrState, SessionOutcome, StoryStatus, StorySummary, TaskSummary } from "@pf/schema";
import { lazy, Suspense, useState, type ReactNode } from "react";
import { Icon } from "./icons.tsx";
import { assignmentPhase, countdownText, effectiveTaskStatus, formatDuration, formatTokens, parseTime, type TaskState } from "./model/time.ts";
import { usePrefs } from "./prefs.ts";
import { useStoryHref } from "./router.ts";

export { Icon } from "./icons.tsx";

export type AnyStatus = StoryStatus | TaskState;

/** A class that sets `--tone`: `st-<status>`, `tone-<meaning>`, `ac-<state>` or `s-<n>` (chart series). */
export type ToneClass = string;

const LABELS: Record<AnyStatus, string> = {
  draft: "Draft",
  ready: "Ready",
  blocked: "Blocked",
  in_progress: "In progress",
  in_review: "In review",
  done: "Done",
  cancelled: "Cancelled",
  ready_to_start: "Ready to start",
  assigned: "Assigned",
  inactive: "Inactive",
  dropped: "Dropped",
};

export function statusLabel(status: AnyStatus): string {
  return LABELS[status];
}

export function flashClass(on: boolean | undefined): string {
  return on ? " flash" : "";
}

// ---- status and tags ----

/** Nothing is rendered for a task that has no state to show (`null`, see `effectiveTaskStatus`). */
export function StatusPill({ status, testId }: { status: AnyStatus | null; testId?: string }) {
  if (status === null) return null;
  return (
    <span className={`pill st-${status}`} data-testid={testId}>
      {statusLabel(status)}
    </span>
  );
}

export function StatusDot({ status }: { status: AnyStatus | null }) {
  if (status === null) return null;
  return <i className={`dot st-${status}`} title={statusLabel(status)} />;
}

/** A pill for anything that is not a story or task status (a session outcome, an evidence stage). */
export function Pill({ tone, children, title, plain }: { tone: ToneClass; children: ReactNode; title?: string; plain?: boolean }) {
  return (
    <span className={`pill ${tone}${plain ? " plain-pill" : ""}`} title={title}>
      {children}
    </span>
  );
}

export function Chips({ items, empty, mono }: { items: readonly string[]; empty?: string; mono?: boolean }) {
  if (items.length === 0) return empty ? <span className="muted">{empty}</span> : null;
  return (
    <span className="chips">
      {items.map((i) => (
        <span key={i} className={`chip${mono ? " mono" : ""}`}>
          {i}
        </span>
      ))}
    </span>
  );
}

export function Priority({ value }: { value: number }) {
  return (
    <span className={`chip prio prio-${value}`} title={`Priority ${value}`}>
      P{value}
    </span>
  );
}

export function StoryId({ id }: { id: string }) {
  return <span className="id">{id}</span>;
}

/** Every link to a story or task goes through this: it opens the side panel over the current view. */
export function StoryLink({
  id,
  task,
  children,
  className,
  testId,
  title,
}: {
  id: string;
  task?: string | null;
  children: ReactNode;
  className?: string;
  testId?: string;
  title?: string;
}) {
  const href = useStoryHref();
  return (
    <a href={href(id, task)} className={className} data-testid={testId} title={title}>
      {children}
    </a>
  );
}

// ---- people ----

export function initials(name: string): string {
  const local = name.split("@")[0] ?? name;
  const parts = local.split(/[._\-\s]+/).filter((p) => p !== "");
  const letters = parts.length >= 2 ? `${parts[0]?.[0] ?? ""}${parts[1]?.[0] ?? ""}` : local.slice(0, 2);
  return letters.toUpperCase();
}

/** True when `driver` is who the reader chose under "View as". */
export function useIsMe(): (driver: string | null | undefined) => boolean {
  const { viewAs } = usePrefs();
  return (driver) => viewAs !== null && driver === viewAs;
}

export function Avatar({ name }: { name: string }) {
  const isMe = useIsMe();
  return (
    <span className={`avatar${isMe(name) ? " me" : ""}`} title={name} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

export function Driver({ name }: { name: string }) {
  return (
    <span className="driver">
      <Avatar name={name} />
      <span className="truncate">{name}</span>
    </span>
  );
}

/** The agent is the model. An assignment whose agent has not reported yet has none. */
export function Agent({ model }: { model: string | null }) {
  return <span className="agent">{model ?? "agent not seen yet"}</span>;
}

/** Driver and agent of one assignment or session. */
export function Who({ driver, model }: { driver: string; model: string | null }) {
  return (
    <span className="who">
      <Avatar name={driver} />
      <span className="who-text">
        <span className="name">{driver}</span>
        <Agent model={model} />
      </span>
    </span>
  );
}

// ---- numbers ----

export function Tokens({ total, className }: { total: number; className?: string }) {
  return (
    <span className={`num${className ? ` ${className}` : ""}`} title={`${total.toLocaleString("en-US")} tokens`}>
      {formatTokens(total)} tokens
    </span>
  );
}

export function Stat({ label, value, hint, tone, testId }: { label: string; value: ReactNode; hint?: ReactNode; tone?: ToneClass; testId?: string }) {
  return (
    <div className={`stat${tone ? ` ${tone}` : ""}`} data-testid={testId}>
      <span className="label">{label}</span>
      <span className="stat-value">{value}</span>
      {hint ? <span className="stat-hint">{hint}</span> : null}
    </div>
  );
}

export interface BarPart {
  key: string;
  value: number;
  tone: ToneClass;
  title?: string;
}

/** Parts of a whole as one bar. Parts with value 0 are left out. */
export function SegBar({ parts, thin, label }: { parts: readonly BarPart[]; thin?: boolean; label?: string }) {
  const shown = parts.filter((p) => p.value > 0);
  return (
    <div className={`segbar${thin ? " thin" : ""}${shown.length === 0 ? " empty-bar" : ""}`} role="img" aria-label={label ?? shown.map((p) => p.title ?? `${p.value} ${p.key}`).join(", ")}>
      {shown.map((p) => (
        <i key={p.key} className={`seg ${p.tone}`} style={{ flexGrow: p.value, flexBasis: 0 }} title={p.title ?? `${p.value} ${p.key}`} />
      ))}
    </div>
  );
}

const TASK_ORDER: readonly TaskState[] = ["done", "in_review", "assigned", "inactive", "ready_to_start", "blocked", "dropped"];

/** The tasks of a story as one bar, by state, finished work first. Tasks with no state yet come last, in a neutral colour. */
export function TaskBar({ tasks, nowMs, thin }: { tasks: readonly TaskSummary[]; nowMs: number; thin?: boolean }) {
  const counts = new Map<TaskState | null, number>();
  for (const t of tasks) {
    const s = effectiveTaskStatus(t, nowMs);
    counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  const parts: BarPart[] = TASK_ORDER.map((s) => ({ key: s, value: counts.get(s) ?? 0, tone: `st-${s}`, title: `${counts.get(s) ?? 0} ${statusLabel(s).toLowerCase()}` }));
  const waiting = counts.get(null) ?? 0;
  parts.push({ key: "none", value: waiting, tone: "st-draft", title: `${waiting} not started, the story is not ready` });
  return <SegBar parts={parts} thin={thin} label={tasks.length === 0 ? "No tasks" : undefined} />;
}

/** "1 of 4 verified" with one dot per acceptance criterion. */
export function AcSummary({ states }: { states: StorySummary["ac_states"] }) {
  const total = states.verified + states.reported + states.none;
  if (total === 0) return <span className="ac-summary muted">No acceptance criteria</span>;
  const dots: string[] = [
    ...Array<string>(states.verified).fill("ac-verified"),
    ...Array<string>(states.reported).fill("ac-reported"),
    ...Array<string>(states.none).fill("ac-none"),
  ];
  return (
    <span className="ac-summary" title={`${states.verified} verified, ${states.reported} reported, ${states.none} with no evidence`}>
      <span className="ac-dots">
        {dots.map((d, i) => (
          <i key={i} className={d} />
        ))}
      </span>
      <span className="num">
        {states.verified} of {total} verified
      </span>
    </span>
  );
}

export interface BarRow {
  key: string;
  label: ReactNode;
  /** One number, or parts that stack in one bar. */
  value: number | readonly BarPart[];
  /** The text at the end of the row. */
  display: ReactNode;
  tone?: ToneClass;
}

/** A ranked horizontal bar chart: one row per item, all on one scale. */
export function BarRows({ rows, max }: { rows: readonly BarRow[]; max?: number }) {
  const total = (r: BarRow) => (typeof r.value === "number" ? r.value : r.value.reduce((n, p) => n + p.value, 0));
  const scale = Math.max(max ?? 0, ...rows.map(total), 1);
  return (
    <div className="bar-rows">
      {rows.map((r) => (
        <BarRowView key={r.key} row={r} scale={scale} />
      ))}
    </div>
  );
}

function BarRowView({ row, scale }: { row: BarRow; scale: number }) {
  const parts: readonly BarPart[] = typeof row.value === "number" ? [{ key: row.key, value: row.value, tone: row.tone ?? "s-1" }] : row.value;
  return (
    <>
      <span className="bar-label">{row.label}</span>
      <span className="bar-track">
        {parts
          .filter((p) => p.value > 0)
          .map((p) => (
            <i key={p.key} className={p.tone} style={{ width: `${(p.value / scale) * 100}%` }} title={p.title} />
          ))}
      </span>
      <span className="bar-value">{row.display}</span>
    </>
  );
}

export function Legend({ items }: { items: readonly { label: string; tone: ToneClass }[] }) {
  return (
    <span className="legend">
      {items.map((i) => (
        <span key={i.label} className={`legend-item ${i.tone}`}>
          <i />
          {i.label}
        </span>
      ))}
    </span>
  );
}

// ---- assignments ----

export function Countdown({ assignment, nowMs }: { assignment: Pick<ExportAssignment, "expires_at">; nowMs: number }) {
  const phase = assignmentPhase(assignment, nowMs);
  return <span className={`countdown cd-${phase}`}>{countdownText(assignment, nowMs)}</span>;
}

/** How much of an assignment's time is used: a bar from when it was assigned to when it expires, with the countdown. */
export function TimeBar({ assignment, nowMs }: { assignment: Pick<ExportAssignment, "assigned_at" | "expires_at">; nowMs: number }) {
  const start = parseTime(assignment.assigned_at);
  const end = parseTime(assignment.expires_at);
  const used = end > start ? Math.min(1, Math.max(0, (nowMs - start) / (end - start))) : 1;
  const phase = assignmentPhase(assignment, nowMs);
  return (
    <div className={`timebar cd-${phase}`}>
      <div className="meter" role="img" aria-label={`${Math.round(used * 100)}% of the assignment's time used`}>
        <i style={{ width: `${used * 100}%` }} />
      </div>
      <div className="timebar-text">
        <span>assigned for {formatDuration(nowMs - start)}</span>
        <Countdown assignment={assignment} nowMs={nowMs} />
      </div>
    </div>
  );
}

const PR_LABEL: Record<PrState, string> = { open: "open", draft: "draft", merged: "merged", closed: "closed", unknown: "state unknown" };

export function prName(url: string): string {
  const m = /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(url);
  return m ? `${m[1]}#${m[2]}` : url;
}

export function PrList({ prs, empty = "no pull requests" }: { prs: readonly { url: string; state: PrState; merged_sha: string | null }[]; empty?: string }) {
  if (prs.length === 0) return <span className="muted">{empty}</span>;
  return (
    <span className="prs">
      {prs.map((p) => (
        <span key={p.url} className="pr">
          <a href={p.url} target="_blank" rel="noreferrer noopener">
            {prName(p.url)}
          </a>
          <span className={`pill plain-pill pr-${p.state}`}>{PR_LABEL[p.state]}</span>
        </span>
      ))}
    </span>
  );
}

// ---- structure ----

/** A titled block of a page. The title uses the one section-label style. */
export function Section({
  title,
  count,
  actions,
  children,
  id,
  testId,
}: {
  title: string;
  count?: number;
  actions?: ReactNode;
  children: ReactNode;
  id?: string;
  testId?: string;
}) {
  return (
    <section className="section" id={id} data-testid={testId}>
      <div className="section-head">
        <h2 className="label">{title}</h2>
        {count !== undefined ? <span className="count">{count}</span> : null}
        {actions ? <div className="actions">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

export function Empty({ children, inline }: { children: ReactNode; inline?: boolean }) {
  return <p className={`empty${inline ? " inline" : ""}`}>{children}</p>;
}

export function Callout({ tone = "tone-warn", children, testId }: { tone?: ToneClass; children: ReactNode; testId?: string }) {
  return (
    <div className={`callout ${tone}`} role="note" data-testid={testId}>
      <Icon name="warning" />
      <div className="grow">{children}</div>
    </div>
  );
}

export interface TabItem<T extends string> {
  id: T;
  label: string;
  count?: number;
}

export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: readonly TabItem<T>[]; value: T; onChange: (id: T) => void; label: string }) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={t.id === value} data-testid={`tab-${t.id}`} onClick={() => onChange(t.id)}>
          {t.label}
          {t.count !== undefined ? <span className="count">{t.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: readonly { value: T; label: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function CopyButton({ text, what }: { text: string; what: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <button type="button" className={copied ? "copied" : ""} onClick={copy} aria-label={`Copy ${what}: ${text}`}>
      <Icon name={copied ? "check" : "copy"} size={14} />
      {copied ? "copied" : "copy"}
    </button>
  );
}

/** A `pf` command the driver runs in a terminal, with a button that copies it. */
export function CopyCommand({ command, label }: { command: string; label?: string }) {
  return (
    <span className="cmd">
      {label ? <span className="cmd-label">{label}</span> : null}
      <code title={command}>{command}</code>
      <CopyButton text={command} what="the command" />
    </span>
  );
}

/**
 * A line the driver gives to their agent, with a button that copies it. The agent runs `pf` itself, so for starting or
 * taking over a task this, not a command, is what the driver needs.
 */
export function CopyPrompt({ text, label = "Tell your agent" }: { text: string; label?: string }) {
  return (
    <span className="cmd">
      <span className="cmd-label">{label}</span>
      <span className="cmd-prompt" title={text}>
        {text}
      </span>
      <CopyButton text={text} what="the line for the agent" />
    </span>
  );
}

const OUTCOMES: Record<SessionOutcome, { label: string; tone: ToneClass }> = {
  completed: { label: "Completed", tone: "tone-ok" },
  handed_off: { label: "Handed off", tone: "tone-review" },
  abandoned: { label: "Abandoned", tone: "tone-warn" },
  failed: { label: "Failed", tone: "tone-danger" },
};

export function outcomeLabel(outcome: SessionOutcome): string {
  return OUTCOMES[outcome].label;
}

export function outcomeTone(outcome: SessionOutcome): ToneClass {
  return OUTCOMES[outcome].tone;
}

/** How a session ended. The one way to show an outcome, in every view. */
export function OutcomePill({ outcome }: { outcome: SessionOutcome }) {
  return <Pill tone={OUTCOMES[outcome].tone}>{OUTCOMES[outcome].label}</Pill>;
}

const MarkdownBody = lazy(() => import("./markdown.tsx"));

/** Markdown with raw HTML disabled; the renderer loads on first use. */
export function Markdown({ text }: { text: string }) {
  return (
    <Suspense fallback={<div className="md muted">Loading...</div>}>
      <MarkdownBody text={text} />
    </Suspense>
  );
}
