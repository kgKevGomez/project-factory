import type { ProjectExport, SessionMetric } from "@pf/schema";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { SORT_KEYS, byDay, filterSessions, findings, headline, modelTotal, sortSessions, sumFriction, type DayBucket, type FilterKey, type Filters, type SortKey } from "../model/insights.ts";
import { FRICTION_KINDS, frictionTotal } from "../model/friction.ts";
import { formatClock, formatSeconds, formatTokens } from "../model/time.ts";
import { setQuery } from "../router.ts";
import { Agent, BarRows, Driver, Empty, Legend, OutcomePill, SegBar, Section, Stat, StoryLink, Who, outcomeLabel, outcomeTone, type BarPart } from "../ui.tsx";
import "./metrics.css";

const SERIES = [
  { key: "input", label: "Input", tone: "s-1" },
  { key: "output", label: "Output", tone: "s-2" },
  { key: "cache_read", label: "Cache read", tone: "s-3" },
  { key: "cache_write", label: "Cache write", tone: "s-4" },
  { key: "reasoning", label: "Reasoning", tone: "s-5" },
] as const;

const OUTCOMES = ["completed", "handed_off", "abandoned", "failed"] as const;

const FILTER_KEYS: readonly FilterKey[] = ["fstory", "agent", "driver", "outcome"];
const FILTER_LABELS: Record<FilterKey, string> = { fstory: "Story", agent: "Agent", driver: "Driver", outcome: "Outcome" };
const TOP_STORIES = 8;

const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

export function Metrics({ project, query }: { project: ProjectExport; query: Record<string, string> }) {
  const { metrics, stories } = project;
  if (metrics.sessions.length === 0) {
    return (
      <div className="page" data-testid="metrics-view">
        <Empty>No sessions have been recorded yet, so there are no token counts or friction numbers to show. They appear here once an agent session is recorded for a task.</Empty>
      </div>
    );
  }

  const head = headline(project);
  const storyById = new Map(stories.map((s) => [s.id, s]));
  const closed = head.tokensPerDone;
  const share = head.sessions === 0 ? 0 : Math.round((head.completed / head.sessions) * 100);
  const list = findings(project);

  return (
    <div className="page metrics" data-testid="metrics-view">
      <div className="card metrics-headline" data-testid="headline-stats">
        <Stat label="Tokens counted" value={formatTokens(head.tokens)} hint="All kinds, cache included" testId="stat-tokens" />
        <Stat label="Sessions" value={head.sessions} hint={`${share}% ended completed`} testId="stat-sessions" />
        <Stat label="Active time" value={formatSeconds(head.activeSeconds)} hint="Summed over all sessions" testId="stat-active" />
        <Stat
          label="Tokens per done story"
          value={closed ? formatTokens(closed.value) : "none yet"}
          hint={closed ? `Mean over ${plural(closed.stories, "done story", "done stories")}` : "No done story has counted tokens"}
          testId="stat-per-story"
        />
        <Stat
          label="Ready to done"
          value={head.readyToDoneMedian === null ? "no data" : formatSeconds(head.readyToDoneMedian)}
          hint={head.readyToDoneMedian === null ? "No story has gone from ready to done" : `Median over ${plural(metrics.ready_to_done_seconds.length, "story", "stories")}`}
          testId="stat-ready-done"
        />
      </div>

      <Section title="Findings" count={list.length}>
        {list.length === 0 ? (
          <Empty>The numbers so far show no clear pattern worth stating. Findings appear when sessions give a clear gap.</Empty>
        ) : (
          <ul className="list findings" data-testid="findings">
            {list.map((f) => (
              <li key={f.key} className="finding" data-testid={`finding-${f.key}`}>
                <i className={`dot tone-${f.tone === "warn" ? "warn" : f.tone === "info" ? "info" : "neutral"}`} />
                <span className="grow">
                  <FindingText text={f.text} story={f.story} />
                </span>
                {f.filter ? (
                  <button type="button" className="link-btn finding-link" onClick={() => setQuery({ ...clearFilters(), ...f.filter, sort: null, dir: null })}>
                    Show sessions
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <div className="metrics-grid">
        <Section title="Tokens by agent" testId="tokens-by-agent">
          <div className="card col gap-3">
            {metrics.tokens_by_model.length === 0 ? (
              <Empty inline>No agent has counted tokens yet.</Empty>
            ) : (
              <>
                <BarRows
                  rows={[...metrics.tokens_by_model]
                    .sort((a, b) => modelTotal(b) - modelTotal(a))
                    .map((m) => ({
                      key: m.model,
                      label: <Agent model={m.model} />,
                      value: SERIES.map<BarPart>((s) => ({ key: s.key, value: m[s.key], tone: s.tone, title: `${s.label}: ${m[s.key].toLocaleString("en-US")}` })),
                      display: (
                        <span title={`${modelTotal(m).toLocaleString("en-US")} tokens`}>
                          {formatTokens(modelTotal(m))} tokens <span className="muted">· {plural(m.requests, "request")}</span>
                        </span>
                      ),
                    }))}
                />
                <Legend items={SERIES.map((s) => ({ label: s.label, tone: s.tone }))} />
              </>
            )}
          </div>
        </Section>

        <Section title="Sessions by outcome">
          <div className="card col gap-3" data-testid="sessions-by-outcome">
            <SegBar
              parts={OUTCOMES.map((o) => ({ key: o, value: metrics.sessions_by_outcome[o] ?? 0, tone: outcomeTone(o), title: `${metrics.sessions_by_outcome[o] ?? 0} ${outcomeLabel(o).toLowerCase()}` }))}
              label="Sessions by outcome"
            />
            <div className="outcome-counts">
              {OUTCOMES.map((o) => (
                <button type="button" key={o} className={`outcome-count ${outcomeTone(o)}`} onClick={() => setQuery({ outcome: o })} title={`Show ${outcomeLabel(o).toLowerCase()} sessions`}>
                  <span className="stat-value">{metrics.sessions_by_outcome[o] ?? 0}</span>
                  <span className="legend-item">
                    <i />
                    {outcomeLabel(o)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </Section>

        <Section title="Tokens by story" testId="tokens-by-story">
          <div className="card wide-labels">
            {metrics.tokens_by_story.every((s) => s.total === 0) ? (
              <Empty inline>No story has counted tokens yet.</Empty>
            ) : (
              <BarRows
                rows={metrics.tokens_by_story
                  .filter((s) => s.total > 0)
                  .sort((a, b) => b.total - a.total)
                  .slice(0, TOP_STORIES)
                  .map((s) => {
                    const story = storyById.get(s.story);
                    return {
                      key: s.story,
                      label: (
                        <StoryLink id={s.story} className="story-label" title={story?.title}>
                          <span className="id">{s.story}</span> {story?.title ?? ""}
                        </StoryLink>
                      ),
                      value: s.total,
                      tone: story ? `st-${story.status}` : "tone-neutral",
                      display: `${formatTokens(s.total)} tokens`,
                    };
                  })}
              />
            )}
          </div>
        </Section>

        <Section title="Tokens by driver">
          <div className="card">
            {metrics.tokens_by_driver.length === 0 ? (
              <Empty inline>No driver has counted tokens yet.</Empty>
            ) : (
              <BarRows
                rows={[...metrics.tokens_by_driver]
                  .sort((a, b) => b.total - a.total)
                  .map((d) => ({ key: d.driver, label: <Driver name={d.driver} />, value: d.total, tone: "s-1", display: `${formatTokens(d.total)} tokens` }))}
              />
            )}
          </div>
        </Section>

        <Section title="Tokens over time">
          <div className="card">
            <BucketChart buckets={byDay(metrics.sessions)} pick={(b) => b.tokens} format={formatTokens} tone="s-1" unit="tokens" />
          </div>
        </Section>

        <Section title="Friction over time">
          <div className="card">
            <BucketChart buckets={byDay(metrics.sessions)} pick={(b) => b.friction} format={String} tone="s-5" unit="friction events" />
          </div>
        </Section>

        <Section title="Friction by kind" testId="friction-by-kind">
          <div className="card">
            <FrictionRows sessions={metrics.sessions} />
          </div>
        </Section>

        <Section title="Ready to done" testId="ready-to-done">
          <div className="card wide-labels">
            {metrics.ready_to_done_seconds.length === 0 ? (
              <Empty inline>No story has gone from ready to done yet.</Empty>
            ) : (
              <BarRows
                rows={[...metrics.ready_to_done_seconds]
                  .sort((a, b) => b.seconds - a.seconds)
                  .map((r) => ({
                    key: r.story,
                    label: (
                      <StoryLink id={r.story} className="story-label" title={storyById.get(r.story)?.title}>
                        <span className="id">{r.story}</span> {storyById.get(r.story)?.title ?? ""}
                      </StoryLink>
                    ),
                    value: r.seconds,
                    tone: "s-2",
                    display: formatSeconds(r.seconds),
                  }))}
              />
            )}
          </div>
        </Section>
      </div>

      <SessionsTable sessions={metrics.sessions} query={query} />
    </div>
  );
}

function FindingText({ text, story }: { text: string; story?: string }) {
  const at = story ? text.indexOf(story) : -1;
  if (!story || at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <StoryLink id={story} className="id-link">
        <span className="id">{story}</span>
      </StoryLink>
      {text.slice(at + story.length)}
    </>
  );
}

function clearFilters(): Record<FilterKey, null> {
  return { fstory: null, agent: null, driver: null, outcome: null };
}

function FrictionRows({ sessions }: { sessions: readonly SessionMetric[] }) {
  const sum = sumFriction(sessions);
  const rows = FRICTION_KINDS.map((k) => ({ key: k.key, label: k.label, value: sum[k.key], tone: "s-5", display: sum[k.key] }));
  if (rows.every((r) => r.value === 0)) return <Empty inline>No friction was recorded in any session.</Empty>;
  return <BarRows rows={rows} />;
}

// ---- charts ----

const CHART_H = 160;
const PAD = { top: 8, right: 8, bottom: 24, left: 36 };

function useWidth<T extends Element>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => entry && setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

const NICE = [1, 2, 3, 4, 5, 6, 8, 10];
const niceMax = (v: number): number => {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return (NICE.find((n) => n * p >= v) ?? 10) * p;
};

const dayLabel = (day: string): string => new Date(`${day}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

function BucketChart({ buckets, pick, format, tone, unit }: { buckets: readonly DayBucket[]; pick: (b: DayBucket) => number; format: (n: number) => string; tone: string; unit: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  if (buckets.length === 0) return <Empty inline>No session has an end time yet, so there is nothing to place on a time axis.</Empty>;
  const max = niceMax(Math.max(...buckets.map(pick)));
  const innerW = Math.max(width - PAD.left - PAD.right, 1);
  const innerH = CHART_H - PAD.top - PAD.bottom;
  const slot = innerW / buckets.length;
  const barW = Math.max(Math.min(slot * 0.64, 32), 2);
  const y = (v: number) => PAD.top + innerH - (v / max) * innerH;
  const ticks = [0, max / 2, max];
  const labelEvery = Math.max(1, Math.ceil(buckets.length / Math.max(Math.floor(innerW / 64), 1)));
  return (
    <div ref={ref} className="chart">
      {width > 0 ? (
        <svg width={width} height={CHART_H} role="img" aria-label={`${unit} per day`}>
          {ticks.map((t) => (
            <g key={t}>
              <line className="chart-grid" x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} />
              <text className="chart-text" x={PAD.left - 8} y={y(t)} textAnchor="end" dominantBaseline="middle">
                {format(t)}
              </text>
            </g>
          ))}
          {buckets.map((b, i) => {
            const v = pick(b);
            const x = PAD.left + slot * i + (slot - barW) / 2;
            return (
              <g key={b.day}>
                <rect className="chart-hit" x={PAD.left + slot * i} y={PAD.top} width={slot} height={innerH} />
                {v > 0 ? <rect className={`chart-bar ${tone}`} x={x} y={y(v)} width={barW} height={PAD.top + innerH - y(v)} rx={2} /> : null}
                {i % labelEvery === 0 ? (
                  <text className="chart-text" x={x + barW / 2} y={CHART_H - 6} textAnchor="middle">
                    {dayLabel(b.day)}
                  </text>
                ) : null}
                <title>{`${dayLabel(b.day)}: ${v.toLocaleString("en-US")} ${unit} in ${plural(b.sessions, "session")}`}</title>
              </g>
            );
          })}
        </svg>
      ) : null}
    </div>
  );
}

// ---- table ----

function SessionsTable({ sessions, query }: { sessions: readonly SessionMetric[]; query: Record<string, string> }) {
  const filters: Filters = {};
  for (const k of FILTER_KEYS) if (query[k]) filters[k] = query[k];
  const sortKey: SortKey = SORT_KEYS.find((k) => k === query.sort) ?? "ended";
  const dir = query.dir === "asc" ? "asc" : "desc";
  const rows = sortSessions(filterSessions(sessions, filters), sortKey, dir);
  const active = FILTER_KEYS.filter((k) => filters[k]);

  const options = (pick: (s: SessionMetric) => string | null): string[] => [...new Set(sessions.map(pick).filter((v): v is string => !!v))].sort();
  const selects: { key: FilterKey; values: string[] }[] = [
    { key: "agent", values: options((s) => s.model) },
    { key: "driver", values: options((s) => s.driver) },
    { key: "outcome", values: options((s) => s.outcome) },
  ];

  const sortBy = (key: SortKey) => setQuery({ sort: key, dir: key === sortKey && dir === "desc" ? "asc" : "desc" });
  const head = (key: SortKey, label: ReactNode, numeric?: boolean, title?: string) => (
    <th className={numeric ? "num" : undefined} aria-sort={key === sortKey ? (dir === "asc" ? "ascending" : "descending") : "none"} title={title} data-testid={`sort-${key}`}>
      <button type="button" onClick={() => sortBy(key)}>
        {label}
        <span className="sort-mark" aria-hidden="true">
          {key === sortKey ? (dir === "asc" ? "↑" : "↓") : ""}
        </span>
      </button>
    </th>
  );

  return (
    <Section
      title="Sessions"
      count={rows.length}
      testId="sessions-section"
      actions={selects.map((s) => (
        <select key={s.key} className="select" aria-label={`Filter by ${FILTER_LABELS[s.key].toLowerCase()}`} value={filters[s.key] ?? ""} onChange={(e) => setQuery({ [s.key]: e.target.value })}>
          <option value="">{FILTER_LABELS[s.key]}: all</option>
          {s.values.map((v) => (
            <option key={v} value={v}>
              {s.key === "outcome" ? outcomeLabel(v as SessionMetric["outcome"]) : v}
            </option>
          ))}
        </select>
      ))}
    >
      {active.length > 0 ? (
        <div className="row wrap" data-testid="session-filters">
          {active.map((k) => (
            <span key={k} className="chip filter-chip">
              {FILTER_LABELS[k]}: {k === "outcome" ? outcomeLabel(filters[k] as SessionMetric["outcome"]) : filters[k]}
              <button type="button" aria-label={`Remove ${FILTER_LABELS[k].toLowerCase()} filter`} onClick={() => setQuery({ [k]: null })}>
                ×
              </button>
            </span>
          ))}
          <button type="button" className="link-btn small" onClick={() => setQuery(clearFilters())}>
            Clear all
          </button>
        </div>
      ) : null}
      {rows.length === 0 ? (
        <Empty>No session matches these filters.</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table middle sessions" data-testid="sessions-table">
            <thead>
              <tr>
                {head("session", "Session")}
                {head("ended", "Ended")}
                {head("story", "Story")}
                {head("who", "Driver and agent")}
                {head("outcome", "Outcome")}
                {head("active", "Active", true)}
                {head("tokens", "Tokens", true)}
                {FRICTION_KINDS.map((k) => (
                  <Fragment key={k.key}>{head(k.key, k.short, true, k.label)}</Fragment>
                ))}
                {head("friction", "Total", true, "Friction events in all")}
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.session} data-testid={`session-row-${s.session}`}>
                  <td>
                    <span className="id" title={s.session}>{s.session.replace(/^\d{4}-\d{2}-\d{2}-/, "")}</span>
                  </td>
                  <td className="nowrap text-2" title={s.ended_at ? formatClock(s.ended_at) : undefined}>{s.ended_at ? formatClock(s.ended_at).slice(5) : <span className="muted">open</span>}</td>
                  <td>
                    <StoryLink id={s.story} task={s.task}>
                      <span className="id">
                        {s.story}/{s.task}
                      </span>
                    </StoryLink>
                  </td>
                  <td>
                    <Who driver={s.driver} model={s.model} />
                  </td>
                  <td>
                    <OutcomePill outcome={s.outcome} />
                  </td>
                  <td className="num">{formatSeconds(s.active_seconds)}</td>
                  <td className="num" title={`${s.tokens.toLocaleString("en-US")} tokens`}>
                    {formatTokens(s.tokens)}
                  </td>
                  {FRICTION_KINDS.map((k) => (
                    <td key={k.key} className={`num${s.friction[k.key] === 0 ? " muted" : ""}`}>
                      {s.friction[k.key]}
                    </td>
                  ))}
                  <td className={`num strong${frictionTotal(s.friction) === 0 ? " muted" : ""}`}>{frictionTotal(s.friction)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}
