import type { Evidence, ExportSession, FeatureSummary, ProjectExport, StoryExport, StorySummary } from "@pf/schema";
import { Fragment, useState, type ReactNode } from "react";
import { useNow } from "../clock.ts";
import { useData, useStory } from "../data.ts";
import { taskBlockers } from "../model/blockers.ts";
import { commitUrl, isUrl } from "../model/links.ts";
import { FRICTION_KINDS, frictionTotal } from "../model/friction.ts";
import { checkDetail, newest, splitEvidence } from "../model/story.ts";
import { agoShort, effectiveTaskStatus, formatClock, formatSeconds, formatTokens, isInactiveAt, type StoryTask } from "../model/time.ts";
import { formatRoute } from "../model/route.ts";
import { setQuery, useStoryHref } from "../router.ts";
import { Agent, Callout, Chips, Countdown, CopyCommand, Driver, Empty, Icon, Markdown, OutcomePill, Pill, Priority, PrList, Section, StatusDot, StatusPill, StoryLink, StoryId, Tabs, Tokens, Who, flashClass, statusLabel, type TabItem } from "../ui.tsx";
import "./story.css";

type TabId = "acceptance" | "tasks" | "sessions" | "timeline" | "text" | "discovery";
const TAB_IDS: readonly TabId[] = ["acceptance", "tasks", "sessions", "timeline", "text", "discovery"];

const stage = (e: Evidence) => (e.stage === "post_merge" ? "after merge" : "before merge");
const kindLabel = (e: Evidence) => e.kind.replace("_", " ");

/** The same story link, but landing on the Tasks tab. */
function useTaskHref(): (id: string, task: string) => string {
  const href = useStoryHref();
  return (id, task) => {
    const h = href(id, task);
    const q = h.indexOf("?");
    const params = new URLSearchParams(q === -1 ? "" : h.slice(q + 1));
    params.set("tab", "tasks");
    return `${q === -1 ? h : h.slice(0, q)}?${params.toString()}`;
  };
}

// ---- header ----

function Header({ summary, feature, story, flashed }: { summary: StorySummary; feature: FeatureSummary | null; story: StoryExport | undefined; flashed: boolean }) {
  const blocking = new Set(summary.blocked_by_stories);
  const n = summary.session_count;
  const people: ReactNode[] = [];
  if (story) {
    people.push(<span key="by">Created by {story.author} on {story.created}</span>);
    people.push(story.ready ? <span key="ready">Ready since {formatClock(story.ready.at).slice(0, 10)} ({story.ready.by})</span> : <span key="ready">Not ready yet</span>);
    if (story.signoff) people.push(<span key="so">Signed off {formatClock(story.signoff.at).slice(0, 10)} ({story.signoff.by})</span>);
    if (story.cancelled) people.push(<span key="ca">Cancelled {formatClock(story.cancelled.at).slice(0, 10)} ({story.cancelled.by})</span>);
  }
  // "Blocked by" names the dependencies that are not done yet; "depends on" is kept for the ones already met.
  const links = (ids: readonly string[]) =>
    ids.map((d, i) => (
      <Fragment key={d}>
        {i > 0 ? ", " : null}
        <StoryLink id={d} className="mono">{d}</StoryLink>
      </Fragment>
    ));
  const unmet = summary.depends_on.filter((d) => blocking.has(d));
  const met = summary.depends_on.filter((d) => !blocking.has(d));
  if (unmet.length > 0) people.push(<span key="blocked" className="sv-blocked-by">Blocked by {links(unmet)}</span>);
  if (met.length > 0) people.push(<span key="deps">Depends on {links(met)}, done</span>);
  return (
    <header className={`sv-head${flashClass(flashed)}`}>
      <h1>{summary.title}</h1>
      <div className="sv-meta">
        <StoryId id={summary.id} />
        <StatusPill status={summary.status} testId="story-status" />
        <Priority value={summary.priority} />
        {feature ? (
          <a className="chip feature-chip" href={formatRoute({ view: "backlog", query: { feature: feature.id } })} title={feature.target_date ? `Target date ${feature.target_date}` : "No target date"} data-testid="story-feature">
            {feature.title}
          </a>
        ) : null}
        <Chips items={summary.repos} />
        <Tokens total={summary.tokens.total} className="text-2" />
        <span className="text-2">
          {n} {n === 1 ? "session" : "sessions"}, {formatSeconds(summary.active_seconds)} active
        </span>
      </div>
      {people.length > 0 ? (
        <div className="sv-meta sv-people muted small">
          {people.map((p, i) => (
            <Fragment key={i}>
              {i > 0 ? <span aria-hidden="true">·</span> : null}
              {p}
            </Fragment>
          ))}
        </div>
      ) : null}
    </header>
  );
}

// ---- definition of ready / done ----

type Check = StoryExport["definition_of_done"][number];

function ChecksStrip({ title, checks, story, testId }: { title: string; checks: readonly Check[]; story: StoryExport; testId: string }) {
  const met = checks.filter((c) => c.passed).length;
  return (
    <section className="section" data-testid={testId}>
      <div className="section-head">
        <h2 className="label">{title}</h2>
        <span className="muted small num">{met} of {checks.length} met</span>
      </div>
      <div className="sv-strip">
        {checks.map((c) => (
          <div key={c.label} className="card sv-check" data-passed={c.passed ? "true" : "false"}>
            <span className="medium sv-check-label">
              <span className={`sv-mark${c.passed ? " tone-ok ok" : ""}`} aria-hidden="true">
                {c.passed ? <Icon name="check" size={12} /> : null}
              </span>
              {c.label}
            </span>
            <span className="muted small">{checkDetail(c.label, story) ?? (c.passed ? "met" : "not yet")}</span>
            <span className="sr">{c.passed ? "passed" : "not yet met"}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function ReadyLine({ checks }: { checks: readonly Check[] }) {
  const met = checks.filter((c) => c.passed).length;
  return (
    <div className="sv-ready" data-testid="dor-checklist">
      <span className="label">Definition of Ready</span>
      <span className="num small">
        {met} of {checks.length}
      </span>
      {checks.map((c) => (
        <span key={c.label} className={`sv-ready-item small ${c.passed ? "text-2" : "tone-warn tone-text"}`}>
          <Icon name={c.passed ? "check" : "close"} size={12} />
          {c.label}
        </span>
      ))}
    </div>
  );
}

// ---- acceptance ----

function EvidenceItem({ item, story }: { item: Evidence; story: StoryExport }) {
  const commit = item.commit ? commitUrl(story, item.repo, item.commit) : null;
  const by = item.produced_by;
  const producer = by.type === "agent" ? `agent, session ${by.session ?? "unknown"}` : by.type === "ci" ? "CI" : `human${by.who ? `, ${by.who}` : ""}`;
  return (
    <li className="sv-ev">
      <div className="sv-ev-meta muted xs">
        <span className="chip">{kindLabel(item)}</span>
        <span>{stage(item)}</span>
        <span>{producer}</span>
        <span className="num" title={item.created_at}>{formatClock(item.created_at)}</span>
      </div>
      <p>{item.statement}</p>
      {item.command || item.commit || item.artifact || item.confirms ? (
        <div className="sv-ev-facts small muted">
          {item.command ? (
            <code>
              {item.command}
              {item.exit_code !== null ? ` (exit ${item.exit_code})` : ""}
            </code>
          ) : null}
          {item.commit ? (
            commit ? (
              <a href={commit} target="_blank" rel="noreferrer noopener" className="mono" title={item.commit}>
                commit {item.commit.slice(0, 8)}
              </a>
            ) : (
              <span className="mono" title={item.commit}>commit {item.commit.slice(0, 8)}</span>
            )
          ) : null}
          {item.artifact ? (
            isUrl(item.artifact) ? (
              <a href={item.artifact} target="_blank" rel="noreferrer noopener">artifact</a>
            ) : (
              <span className="mono" title="Stored in the project factory">artifact {item.artifact}</span>
            )
          ) : null}
          {item.confirms ? <span>confirms <span className="mono">{item.confirms}</span></span> : null}
        </div>
      ) : null}
    </li>
  );
}

function Latest({ items }: { items: readonly Evidence[] }) {
  const e = newest(items);
  if (!e) return null;
  return (
    <span className="col gap-1">
      <span className="row gap-1 wrap">
        <span className="chip">{kindLabel(e)}</span>
        {items.length > 1 ? <span className="muted xs">+{items.length - 1} earlier</span> : null}
      </span>
      <span className="muted xs num">{formatClock(e.created_at)}</span>
    </span>
  );
}

function useOpenSet(initial: () => string[]): [Set<string>, (key: string) => void] {
  const [open, setOpen] = useState(() => new Set(initial()));
  const toggle = (key: string) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  return [open, toggle];
}

/** A click on a row toggles it, except clicks on links inside it. */
const onRowClick = (toggle: () => void) => (e: React.MouseEvent) => {
  if ((e.target as HTMLElement).closest("a")) return;
  toggle();
};

function AcceptanceTab({ story, nowMs, flashed }: { story: StoryExport; nowMs: number; flashed: Set<string> | undefined }) {
  const taskHref = useTaskHref();
  const [open, toggle] = useOpenSet(() => (story.acceptance.length <= 2 ? story.acceptance.filter((a) => a.evidence.length > 0).map((a) => a.criterion.id) : []));
  if (story.acceptance.length === 0) return <Empty>This story has no acceptance criteria yet.</Empty>;
  return (
    <div className="table-wrap">
      <table className="table sv-table">
        <colgroup>
          <col style={{ width: "44%" }} />
          <col style={{ width: "16%" }} />
          <col style={{ width: "20%" }} />
          <col style={{ width: "20%" }} />
        </colgroup>
        <thead>
          <tr>
            <th>Criterion</th>
            <th>Covered by</th>
            <th>Agent completion report</th>
            <th>Verified evidence</th>
          </tr>
        </thead>
        {story.acceptance.map((a) => {
          const id = a.criterion.id;
          const { report, verified } = splitEvidence(a.evidence);
          const expandable = a.evidence.length > 0;
          const isOpen = expandable && open.has(id);
          const covering = story.tasks.filter((t) => t.summary.covers.includes(id));
          return (
            <tbody key={id} data-testid={`ac-${id}`} data-state={a.state} className={flashClass(flashed?.has(id)).trim()}>
              <tr className={expandable ? "sv-click" : undefined} onClick={expandable ? onRowClick(() => toggle(id)) : undefined}>
                <td>
                  <div className="sv-crit">
                    {expandable ? (
                      <button type="button" className="sv-chev" aria-expanded={isOpen} aria-label={`${isOpen ? "Hide" : "Show"} the evidence for ${id}`}>
                        <Icon name={isOpen ? "chevronDown" : "chevronRight"} size={14} />
                      </button>
                    ) : (
                      <span className="sv-chev" aria-hidden="true" />
                    )}
                    <i className={`dot ac-${a.state}`} title={a.state === "none" ? "no evidence" : a.state} />
                    <div className="col gap-1">
                      <span>
                        <span className="id">{id}</span> {a.criterion.text}
                      </span>
                      <span className="muted xs">{a.criterion.verify} verification, {a.state === "none" ? "no evidence" : a.state}</span>
                    </div>
                  </div>
                </td>
                <td>
                  {covering.length === 0 ? (
                    <span className="muted">no task</span>
                  ) : (
                    <span className="col gap-1">
                      {covering.map((t) => (
                        <a key={t.summary.id} href={taskHref(story.id, t.summary.id)} className="sv-cover">
                          <StatusDot status={effectiveTaskStatus(t.summary, nowMs)} />
                          <span className="id">{t.summary.id}</span>
                          <span className="muted xs">{effectiveStatusText(t, nowMs)}</span>
                        </a>
                      ))}
                    </span>
                  )}
                </td>
                {expandable ? (
                  <>
                    <td><Latest items={report} /></td>
                    <td><Latest items={verified} /></td>
                  </>
                ) : (
                  <td colSpan={2} className="muted">No evidence yet</td>
                )}
              </tr>
              {isOpen ? (
                <tr className="sv-detail">
                  <td colSpan={4}>
                    <div className="sv-ev-cols">
                      <div className="col gap-3">
                        <h3 className="label">Agent completion report</h3>
                        {report.length === 0 ? <p className="muted small">The agent has not reported on this criterion.</p> : <ul className="plain col gap-3">{report.map((e) => <EvidenceItem key={e.id} item={e} story={story} />)}</ul>}
                      </div>
                      <div className="col gap-3">
                        <h3 className="label">Verified evidence</h3>
                        {verified.length === 0 ? <p className="muted small">Nothing from CI or a human yet.</p> : <ul className="plain col gap-3">{verified.map((e) => <EvidenceItem key={e.id} item={e} story={story} />)}</ul>}
                      </div>
                    </div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}

function effectiveStatusText(t: StoryTask, nowMs: number): string {
  const status = effectiveTaskStatus(t.summary, nowMs);
  return status === null ? "" : statusLabel(status).toLowerCase();
}

// ---- tasks ----

function Overlaps({ task }: { task: StoryTask["summary"] }) {
  if (task.overlaps.length === 0) return null;
  const areas = [...new Set(task.overlaps.map((o) => o.area))].join(", ");
  const withs = [...new Set(task.overlaps.map((o) => o.with))].join(", ");
  return (
    <span className="sv-warn xs">
      <Icon name="warning" size={12} /> shares {areas} with {withs}
    </span>
  );
}

function TasksTab({ story, selected, nowMs, flashed }: { story: StoryExport; selected: string | null; nowMs: number; flashed: Set<string> | undefined }) {
  const { flash } = useData();
  const taskHref = useTaskHref();
  if (story.tasks.length === 0) return <Empty>This story has no tasks yet.</Empty>;
  const current = selected ? story.tasks.find((t) => t.summary.id === selected) : undefined;
  return (
    <div className="col gap-4">
      <div className="table-wrap">
        <table className="table sv-table sv-tasks">
          <thead>
            <tr>
              <th>Task</th>
              <th>Status</th>
              <th>Covers / depends on</th>
              <th>Assignment</th>
              <th>Impacted areas</th>
              <th>Pull requests</th>
            </tr>
          </thead>
          <tbody>
            {story.tasks.map((t) => {
              const s = t.summary;
              const status = effectiveTaskStatus(s, nowMs);
              const key = `${story.id}/${s.id}`;
              return (
                <tr
                  key={s.id}
                  data-testid={`task-row-${s.id}`}
                  className={`${selected === s.id ? "selected" : ""}${flashClass(flashed?.has(s.id) || flash.project.tasks.has(key))}`.trim() || undefined}
                >
                  <td>
                    <a href={taskHref(story.id, s.id)} className="sv-task-link">
                      <span className="id">{s.id}</span> {s.title}
                    </a>
                  </td>
                  <td>
                    <span className="col gap-1">
                      <span><StatusPill status={status} /></span>
                      {status === "blocked" ? (
                        <span className="muted xs">
                          by <span className="mono">{taskBlockers(story.tasks.map((x) => x.summary), story.blocked_by_stories, s).join(", ")}</span>
                        </span>
                      ) : null}
                    </span>
                  </td>
                  <td>
                    <span className="col gap-1">
                      {s.covers.length ? <span className="id sv-ids">{s.covers.join(", ")}</span> : null}
                      {s.blocked_by.length ? <span className="muted xs">depends on <span className="mono">{s.blocked_by.join(", ")}</span></span> : null}
                    </span>
                  </td>
                  <td>
                    {s.assignment ? (
                      <span className={`col gap-1${flashClass(flash.project.assignments.has(key))}`}>
                        <Who driver={s.assignment.driver} model={s.assignment.model} />
                        <span className="xs"><Countdown assignment={s.assignment} nowMs={nowMs} /></span>
                      </span>
                    ) : null}
                  </td>
                  <td>
                    <span className="col gap-1">
                      <Chips items={s.impacted_areas} />
                      <Overlaps task={s} />
                    </span>
                  </td>
                  <td>{s.prs.length > 0 ? <PrList prs={s.prs} /> : null}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {selected ? <TaskPanel story={story} task={current} taskId={selected} nowMs={nowMs} /> : <p className="muted small">Select a task to see its handoff notes, assignment and sessions.</p>}
    </div>
  );
}

function TaskPanel({ story, task, taskId, nowMs }: { story: StoryExport; task: StoryTask | undefined; taskId: string; nowMs: number }) {
  const href = useStoryHref();
  const close = href(story.id);
  if (!task) {
    return (
      <section className="card col gap-3" data-testid="task-panel">
        <Empty inline>This story has no task {taskId}.</Empty>
        <a href={close}>Close</a>
      </section>
    );
  }
  const s = task.summary;
  const a = s.assignment;
  const status = effectiveTaskStatus(s, nowMs);
  const sessions = story.sessions.filter((x) => x.record.task === s.id);
  const command = s.ready_to_start ? `pf start ${story.id}/${s.id}` : status === "inactive" ? `pf start ${story.id}/${s.id} --take-over` : null;
  return (
    <section className="card sv-panel col gap-4" data-testid="task-panel">
      <div className="row gap-3">
        <h2 className="grow">
          <span className="id">{s.id}</span> {s.title}
        </h2>
        <StatusPill status={status} />
        <a href={close} className="btn ghost small-btn" aria-label="Close the task and return to the story">
          <Icon name="close" size={12} /> Close
        </a>
      </div>
      {command ? (
        <div className="row wrap gap-3">
          <span className="muted small">{s.ready_to_start ? "A driver starts this task with" : "A driver takes over this inactive assignment with"}</span>
          <CopyCommand command={command} />
        </div>
      ) : null}
      <dl className="kv small">
        <dt>Assignment</dt>
        <dd>
          {a ? (
            <div className="col gap-1">
              <div className="row gap-3 wrap">
                <Driver name={a.driver} />
                <Agent model={a.model} />
              </div>
              <span className="text-2">host {a.host}, assigned {formatClock(a.assigned_at)} ({agoShort(a.assigned_at, nowMs)})</span>
              <span>expiry {formatClock(a.expires_at)}, <Countdown assignment={a} nowMs={nowMs} /></span>
              {a.took_over_from ? <span className="text-2">took over from {a.took_over_from}</span> : null}
              {a.accepted_overlaps.map((o) => (
                <span key={`${o.area}-${o.with}`} className="sv-warn">
                  <Icon name="warning" size={12} /> accepted overlap on {o.area} with {o.with}, by {o.by}
                </span>
              ))}
            </div>
          ) : (
            <span className="muted">none</span>
          )}
        </dd>
        {task.closed ? (
          <>
            <dt>Closed</dt>
            <dd>{task.closed.outcome} by {task.closed.by}, {formatClock(task.closed.at)}</dd>
          </>
        ) : null}
        <dt>Pull requests</dt>
        <dd><PrList prs={s.prs} /></dd>
        {s.repo ? (
          <>
            <dt>Repo</dt>
            <dd><Chips items={[s.repo]} /></dd>
          </>
        ) : null}
      </dl>
      <div className="col gap-2">
        <h3 className="label">Handoff notes</h3>
        {task.body.trim() ? <Markdown text={task.body} /> : <p className="muted small">This task has no handoff notes.</p>}
      </div>
      <div className="col gap-2">
        <h3 className="label">Sessions of this task</h3>
        {sessions.length === 0 ? (
          <p className="muted small">No session has finished on this task.</p>
        ) : (
          <ul className="plain col gap-2">
            {sessions.map((x) => (
              <li key={x.record.id} className="row gap-3 wrap">
                <span className="id">{x.record.id}</span>
                <Who driver={x.record.driver} model={x.record.model} />
                <OutcomePill outcome={x.record.outcome} />
                <span className="muted small">{formatSeconds(x.record.active_seconds)} active</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

// ---- sessions ----

function SessionDetail({ session }: { session: ExportSession }) {
  const r = session.record;
  return (
    <div className="col gap-4">
      {r.models.length > 0 ? (
        <div className="table-wrap">
          <table className="table sv-usage">
            <thead>
              <tr>
                <th>Agent</th>
                <th className="num">Requests</th>
                <th className="num">Input</th>
                <th className="num">Output</th>
                <th className="num">Cache read</th>
                <th className="num">Cache write</th>
                <th className="num">Reasoning</th>
              </tr>
            </thead>
            <tbody>
              {r.models.map((m) => (
                <tr key={m.model}>
                  <td><Agent model={m.model} /></td>
                  <td className="num">{m.requests}</td>
                  {([m.input, m.output, m.cache_read, m.cache_write, m.reasoning] as const).map((v, i) => (
                    <td key={i} className="num" title={v.toLocaleString("en-US")}>{formatTokens(v)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <div className="row wrap gap-4 small">
        <span className="label">Friction</span>
        {FRICTION_KINDS.map(({ key, label }) => (
          <span key={key} className={r.friction[key] > 0 ? "text-2" : "muted"}>
            <span className="num medium">{r.friction[key]}</span> {label.toLowerCase()}
          </span>
        ))}
      </div>
      <dl className="kv small">
        <dt>Assignment</dt>
        <dd>
          {formatClock(r.assignment.assigned_at)} to {formatClock(r.assignment.finished_at)}
          {r.assignment.took_over_from ? `, took over from ${r.assignment.took_over_from}` : ""}
          {r.assignment.accepted_overlaps.map((o) => (
            <div key={`${o.area}-${o.with}`} className="sv-warn">
              <Icon name="warning" size={12} /> accepted overlap on {o.area} with {o.with}, by {o.by}
            </div>
          ))}
        </dd>
        {r.code.repo ? (
          <>
            <dt>Code</dt>
            <dd className="row wrap">
              <span className="mono">{r.code.repo}{r.code.branch ? `:${r.code.branch}` : ""}</span>
              {r.code.commits.map((c) => <span key={c} className="chip mono">{c.slice(0, 8)}</span>)}
              {r.code.prs.map((p) => (
                <a key={p} href={p} target="_blank" rel="noreferrer noopener" className="chip">{p.replace(/^https:\/\/github\.com\//, "").replace("/pull/", "#")}</a>
              ))}
            </dd>
          </>
        ) : null}
        {r.skills.length > 0 ? (
          <>
            <dt>Skills</dt>
            <dd><Chips items={r.skills} /></dd>
          </>
        ) : null}
        {r.session_notes ? (
          <>
            <dt>Session notes</dt>
            <dd>{r.session_notes}</dd>
          </>
        ) : null}
        {session.human_rating !== null ? (
          <>
            <dt>Human note</dt>
            <dd>{session.human_rating} of 5{session.human_note ? `: ${session.human_note}` : ""}</dd>
          </>
        ) : null}
      </dl>
      {r.missing_report_acs.length > 0 ? (
        <span className="sv-warn small">
          <Icon name="warning" size={12} /> The agent completion report has no item for {r.missing_report_acs.join(", ")}.
        </span>
      ) : null}
      {session.plan_text ? (
        <details className="sv-plan">
          <summary>Plan</summary>
          <Markdown text={session.plan_text} />
        </details>
      ) : null}
    </div>
  );
}

function SessionsTab({ story, flashed }: { story: StoryExport; flashed: Set<string> | undefined }) {
  const [open, toggle] = useOpenSet(() => []);
  if (story.sessions.length === 0) return <Empty>No session has finished on this story yet.</Empty>;
  return (
    <div className="table-wrap">
      <table className="table sv-table sv-sessions">
        <thead>
          <tr>
            <th>Session</th>
            <th>Task</th>
            <th>Driver and agent</th>
            <th>Outcome</th>
            <th className="num">Active</th>
            <th className="num">Tokens</th>
            <th className="num">Friction</th>
            <th className="num">Rating</th>
          </tr>
        </thead>
        {story.sessions.map((s) => {
          const r = s.record;
          const isOpen = open.has(r.id);
          const total = r.models.reduce((n, m) => n + m.input + m.output + m.cache_read + m.cache_write + m.reasoning, 0);
          const friction = frictionTotal(r.friction);
          return (
            <tbody key={r.id} data-testid={`session-${r.id}`} className={flashClass(flashed?.has(r.id)).trim()}>
              <tr className="sv-click" onClick={onRowClick(() => toggle(r.id))}>
                <td>
                  <div className="sv-crit">
                    <button type="button" className="sv-chev" aria-expanded={isOpen} aria-label={`${isOpen ? "Hide" : "Show"} the details of session ${r.id}`}>
                      <Icon name={isOpen ? "chevronDown" : "chevronRight"} size={14} />
                    </button>
                    <span className="col gap-1">
                      <span className="id">{r.id}</span>
                      <span className="muted xs num">{formatClock(r.ended_at ?? r.assignment.finished_at)}</span>
                    </span>
                  </div>
                </td>
                <td><span className="id">{r.task}</span></td>
                <td><Who driver={r.driver} model={r.model} /></td>
                <td><OutcomePill outcome={r.outcome} /></td>
                <td className="num">{formatSeconds(r.active_seconds)}</td>
                <td className="num" title={`${total.toLocaleString("en-US")} tokens`}>{total > 0 ? formatTokens(total) : null}</td>
                <td className={`num${friction === 0 ? " muted" : ""}`}>{friction}</td>
                <td className="num">{s.human_rating === null ? null : `${s.human_rating}/5`}</td>
              </tr>
              {isOpen ? (
                <tr className="sv-detail">
                  <td colSpan={8}><SessionDetail session={s} /></td>
                </tr>
              ) : null}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}

// ---- timeline, text, discovery ----

/** Newest first: the latest change is what a reader looks for. */
function TimelineTab({ story }: { story: StoryExport }) {
  if (story.timeline.length === 0) return <Empty>Nothing has happened on this story yet.</Empty>;
  const entries = [...story.timeline].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return (
    <ol className="list plain sv-timeline">
      {entries.map((e, i) => (
        <li key={`${e.at}-${i}`}>
          <span className="mono muted num" title={e.at}>{formatClock(e.at)}</span>
          <span className="sv-kind muted xs">
            <i className="dot tone-neutral" />
            {e.kind}
          </span>
          <span>{e.text}</span>
        </li>
      ))}
    </ol>
  );
}

function TextTab({ story }: { story: StoryExport }) {
  return <div className="card">{story.body.trim() ? <Markdown text={story.body} /> : <Empty inline>This story has no text.</Empty>}</div>;
}

function DiscoveryTab({ story }: { story: StoryExport }) {
  return (
    <ul className="list plain">
      {story.discovery.map((d) => (
        <li key={d.id} className="row gap-3">
          <a href={`#/discovery?sel=${encodeURIComponent(d.id)}`} className="grow medium">{d.title}</a>
          <Pill tone="tone-neutral" plain>{d.kind}</Pill>
          <span className="id">{d.id}</span>
          <span className="muted small num">{d.date}</span>
        </li>
      ))}
    </ul>
  );
}

// ---- the view ----

export function StoryView({ project, id, task, mode, query }: { project: ProjectExport; id: string; task: string | null; mode: "page" | "panel"; query: Record<string, string> }) {
  const nowMs = useNow();
  const { story, error } = useStory(id);
  const { flash } = useData();
  const summary = project.stories.find((s) => s.id === id);
  if (!summary) {
    return (
      <div className="page" data-testid="story-view" data-mode={mode}>
        <Empty>
          There is no story {id} in this project. <a href="#/backlog">Go to Stories</a>
        </Empty>
      </div>
    );
  }
  const changed = flash.stories.get(id);
  const inactive = project.assignments.filter((a) => a.story === id && isInactiveAt(a, nowMs));

  let body: React.ReactNode;
  if (!story) {
    body = <Empty>{error ? `The story could not be loaded: ${error}` : "Loading the story..."}</Empty>;
  } else {
    const tabs: TabItem<TabId>[] = [
      { id: "acceptance", label: "Acceptance", count: story.acceptance.length },
      { id: "tasks", label: "Tasks", count: story.tasks.length },
      { id: "sessions", label: "Sessions", count: story.sessions.length },
      { id: "timeline", label: "Timeline", count: story.timeline.length },
      { id: "text", label: "Story text" },
      ...(story.discovery.length > 0 ? [{ id: "discovery" as const, label: "Discovery", count: story.discovery.length }] : []),
    ];
    const asked = TAB_IDS.find((t) => t === query.tab);
    const wanted: TabId = asked ?? (task ? "tasks" : "acceptance");
    const tab = tabs.some((t) => t.id === wanted) ? wanted : "acceptance";
    const draft = story.status === "draft";
    body = (
      <>
        {inactive.map((a) => (
          <Callout key={a.task} tone="tone-danger" testId="inactive-callout">
            <div className="row wrap gap-3">
              <span>
                The assignment on {a.task} ({a.driver}) is inactive. Another driver can take over with
              </span>
              <CopyCommand command={`pf start ${id}/${a.task} --take-over`} />
            </div>
          </Callout>
        ))}
        {story.open_questions.length > 0 ? (
          <Callout tone="tone-warn" testId="open-questions">
            <div className="medium">{story.open_questions.length} open {story.open_questions.length === 1 ? "question" : "questions"}</div>
            <ul className="sv-questions">
              {story.open_questions.map((q) => (
                <li key={q}>{q}</li>
              ))}
            </ul>
          </Callout>
        ) : null}
        {draft ? (
          <ChecksStrip title="Definition of Ready" checks={story.definition_of_ready} story={story} testId="dor-checklist" />
        ) : (
          <>
            <ChecksStrip title="Left until Done" checks={story.definition_of_done} story={story} testId="dod-checklist" />
            <ReadyLine checks={story.definition_of_ready} />
          </>
        )}
        <div className="col gap-4">
          <Tabs tabs={tabs} value={tab} onChange={(t) => setQuery({ tab: t })} label="Story sections" />
          {tab === "acceptance" ? <AcceptanceTab story={story} nowMs={nowMs} flashed={changed?.acs} /> : null}
          {tab === "tasks" ? <TasksTab story={story} selected={task} nowMs={nowMs} flashed={changed?.tasks} /> : null}
          {tab === "sessions" ? <SessionsTab story={story} flashed={changed?.sessions} /> : null}
          {tab === "timeline" ? <TimelineTab story={story} /> : null}
          {tab === "text" ? <TextTab story={story} /> : null}
          {tab === "discovery" ? <DiscoveryTab story={story} /> : null}
        </div>
      </>
    );
  }

  return (
    <div className="page sv" data-testid="story-view" data-mode={mode}>
      <Header summary={summary} feature={project.features.find((f) => f.id === summary.feature) ?? null} story={story} flashed={flash.project.stories.has(id)} />
      {body}
    </div>
  );
}
