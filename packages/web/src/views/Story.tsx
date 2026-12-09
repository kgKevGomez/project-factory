import type { Evidence, ExportSession, ProjectExport, StoryExport, StorySummary } from "@pf/schema";
import { useMemo } from "react";
import { useNow } from "../clock.ts";
import { useData, useStory } from "../data.ts";
import { commitUrl, isUrl } from "../model/links.ts";
import { layoutTasks } from "../model/layout.ts";
import { storyHref } from "../model/route.ts";
import { ago, effectiveTaskStatus, formatClock, formatSeconds, formatTokens, isInactiveAt, type StoryTask } from "../model/time.ts";
import { Chips, Countdown, Empty, Markdown, PrList, Section, StatusPill, Tokens, Who, WarnIcon, flashClass, statusLabel } from "../ui.tsx";

const STATE_LABEL = { none: "none", reported: "reported", verified: "verified" } as const;

function Checklist({ title, items, testId }: { title: string; items: { label: string; passed: boolean }[]; testId: string }) {
  return (
    <section className="section" data-testid={testId}>
      <h2>{title}</h2>
      <ul className="checklist">
        {items.map((c) => (
          <li key={c.label} className={c.passed ? "pass" : "fail"} data-passed={c.passed ? "true" : "false"}>
            <span className="mark" aria-hidden="true">{c.passed ? "ok" : "no"}</span>
            <span>{c.label}</span>
            <span className="sr">{c.passed ? "passed" : "failed"}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function EvidenceItem({ item, story }: { item: Evidence; story: StoryExport }) {
  const commit = item.commit ? commitUrl(story, item.repo, item.commit) : null;
  const producer = item.produced_by.type === "agent" ? `agent, session ${item.produced_by.session ?? "unknown"}` : `${item.produced_by.type}${item.produced_by.who ? ` (${item.produced_by.who})` : ""}`;
  return (
    <li className="evidence">
      <div className="ev-head">
        <span className="chip">{item.kind.replace("_", " ")}</span>
        <span className="muted">{item.stage === "post_merge" ? "after merge" : "before merge"}</span>
        <span className="muted">{producer}</span>
        <span className="muted" title={item.created_at}>{formatClock(item.created_at)}</span>
      </div>
      <div>{item.statement}</div>
      <div className="ev-links muted">
        {item.commit ? (
          commit ? (
            <a href={commit} target="_blank" rel="noreferrer noopener" className="mono">
              commit {item.commit}
            </a>
          ) : (
            <span className="mono">commit {item.commit}</span>
          )
        ) : null}
        {item.command ? (
          <span className="mono">
            {item.command}
            {item.exit_code !== null ? ` (exit ${item.exit_code})` : ""}
          </span>
        ) : null}
        {item.artifact ? (
          isUrl(item.artifact) ? (
            <a href={item.artifact} target="_blank" rel="noreferrer noopener">
              artifact
            </a>
          ) : (
            <span className="mono" title="Stored in the project factory">artifact {item.artifact}</span>
          )
        ) : null}
        {item.confirms ? <span>confirms {item.confirms}</span> : null}
      </div>
    </li>
  );
}

function Acceptance({ story, flashed }: { story: StoryExport; flashed: Set<string> | undefined }) {
  if (story.acceptance.length === 0) return <Empty>No acceptance criteria yet.</Empty>;
  return (
    <div className="stack gap">
      {story.acceptance.map((a) => {
        const report = a.evidence.filter((e) => e.produced_by.type === "agent");
        const verified = a.evidence.filter((e) => e.produced_by.type !== "agent");
        return (
          <div key={a.criterion.id} className={`ac-card${flashClass(flashed?.has(a.criterion.id))}`} data-testid={`ac-${a.criterion.id}`} data-state={a.state}>
            <div className="ac-head">
              <span className="mono strong">{a.criterion.id}</span>
              <span className={`ac-state ac-${a.state}`}>{STATE_LABEL[a.state]}</span>
              <span className="muted">{a.criterion.verify} verification</span>
            </div>
            <p className="ac-text">{a.criterion.text}</p>
            {a.evidence.length === 0 ? (
              <p className="muted small">No evidence yet.</p>
            ) : (
              <div className="ev-groups">
                <div>
                  <h4>Agent completion report</h4>
                  {report.length === 0 ? <p className="muted small">No items from an agent.</p> : <ul>{report.map((e) => <EvidenceItem key={e.id} item={e} story={story} />)}</ul>}
                </div>
                <div>
                  <h4>Verified evidence</h4>
                  {verified.length === 0 ? <p className="muted small">Nothing from CI or a human yet.</p> : <ul>{verified.map((e) => <EvidenceItem key={e.id} item={e} story={story} />)}</ul>}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function TaskGraph({ story, nowMs, selected }: { story: StoryExport; nowMs: number; selected: string | null }) {
  const layout = useMemo(() => {
    const ids = story.tasks.map((t) => t.summary.id);
    const edges = story.tasks.flatMap((t) => t.summary.blocked_by.filter((b) => ids.includes(b)).map((b) => ({ from: b, to: t.summary.id })));
    return layoutTasks(ids, edges, { w: 118, h: 30 });
  }, [story.tasks]);
  if (story.tasks.length === 0) return null;
  const pad = 6;
  return (
    <svg className="task-graph" width={layout.width + pad * 2} height={layout.height + pad * 2} viewBox={`${-pad} ${-pad} ${layout.width + pad * 2} ${layout.height + pad * 2}`} role="img" aria-label="Tasks and what blocks them">
      <defs>
        <marker id="tg-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" className="arrow" />
        </marker>
      </defs>
      {layout.edges.map((e) => {
        const p = e.points;
        const first = p[0];
        const last = p[p.length - 1];
        if (!first || !last) return null;
        const mid = p.slice(1, -1).map((q) => `L${q.x},${q.y}`).join(" ");
        return <path key={`${e.edge.from}-${e.edge.to}`} className="gedge normal" d={`M${first.x},${first.y} ${mid} L${last.x},${last.y}`} markerEnd="url(#tg-arrow)" />;
      })}
      {story.tasks.map((t) => {
        const b = layout.boxes.get(t.summary.id);
        if (!b) return null;
        const status = effectiveTaskStatus(t.summary, nowMs);
        return (
          <a key={t.summary.id} href={storyHref(story.id, t.summary.id)}>
            <g className={`gnode task normal${selected === t.summary.id ? " selected" : ""}`} transform={`translate(${b.x},${b.y})`}>
              <title>{`${t.summary.id} ${t.summary.title}: ${statusLabel(status)}`}</title>
              <rect className="gbox" width={b.w} height={b.h} rx="5" />
              <rect className={`gstripe st-bg-${status}`} width="4" height={b.h} rx="2" />
              <text className="gt1" x="9" y="13">
                {t.summary.id} {t.summary.title.length > 14 ? `${t.summary.title.slice(0, 13)}...` : t.summary.title}
              </text>
              <text className={`gt2 st-text-${status}`} x="9" y="25">
                {statusLabel(status)}
              </text>
            </g>
          </a>
        );
      })}
    </svg>
  );
}

function Tasks({ story, selected, nowMs, flashed }: { story: StoryExport; selected: string | null; nowMs: number; flashed: Set<string> | undefined }) {
  const { flash } = useData();
  if (story.tasks.length === 0) return <Empty>This story has no tasks yet.</Empty>;
  return (
    <>
      <div className="task-graph-wrap">
        <TaskGraph story={story} nowMs={nowMs} selected={selected} />
        <span className="muted small">Arrows point from a task to the tasks it blocks.</span>
      </div>
      <table className="table tasks-table">
        <thead>
          <tr>
            <th>Task</th>
            <th>Status</th>
            <th>Assignment</th>
            <th>Impacted areas</th>
            <th>Pull requests</th>
          </tr>
        </thead>
        <tbody>
          {story.tasks.map((t) => {
            const s = t.summary;
            const status = effectiveTaskStatus(s, nowMs);
            return (
              <tr
                key={s.id}
                data-testid={`task-row-${s.id}`}
                className={`${selected === s.id ? "selected" : ""}${flashClass(flashed?.has(s.id) || flash.project.tasks.has(`${story.id}/${s.id}`))}`.trim()}
              >
                <td>
                  <a href={storyHref(story.id, s.id)} className="task-link">
                    <span className="mono strong">{s.id}</span> {s.title}
                  </a>
                  <div className="muted small">
                    covers {s.covers.length ? s.covers.join(", ") : "no acceptance criteria"}
                    {s.blocked_by.length ? `; blocked by ${s.blocked_by.join(", ")}` : ""}
                  </div>
                </td>
                <td><StatusPill status={status} /></td>
                <td>
                  {s.assignment ? (
                    <div className={`stack${flash.project.assignments.has(`${story.id}/${s.id}`) ? " flash" : ""}`}>
                      <Who assignment={s.assignment} />
                      <Countdown assignment={s.assignment} nowMs={nowMs} />
                    </div>
                  ) : (
                    <span className="muted">{s.ready_to_start ? "ready to start" : "none"}</span>
                  )}
                </td>
                <td>
                  <div className="stack">
                    <Chips items={s.impacted_areas} empty="none" />
                    {s.overlaps.length > 0 ? (
                      <span className="overlap-note">
                        <WarnIcon title="Overlap" /> shares {[...new Set(s.overlaps.map((o) => o.area))].join(", ")} with {[...new Set(s.overlaps.map((o) => o.with))].join(", ")}
                      </span>
                    ) : null}
                  </div>
                </td>
                <td><div className="stack"><PrList prs={s.prs} /></div></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

function TaskPanel({ story, task, nowMs }: { story: StoryExport; task: StoryTask | undefined; nowMs: number }) {
  if (!task) {
    return (
      <section className="section panel" data-testid="task-panel">
        <h2>Task</h2>
        <Empty>This story has no task with that ID.</Empty>
        <a href={storyHref(story.id)}>Close</a>
      </section>
    );
  }
  const s = task.summary;
  const status = effectiveTaskStatus(s, nowMs);
  const sessions = story.sessions.filter((x) => x.record.task === s.id);
  return (
    <section className="section panel" data-testid="task-panel">
      <div className="panel-head">
        <h2>
          <span className="mono">{s.id}</span> {s.title}
        </h2>
        <a href={storyHref(story.id)} className="close" aria-label="Close the task panel">
          Close
        </a>
      </div>
      <dl className="facts">
        <dt>Status</dt>
        <dd><StatusPill status={status} /> {s.ready_to_start ? <span className="ready-tag">ready to start</span> : null}</dd>
        <dt>Repo</dt>
        <dd>{s.repo ?? <span className="muted">none</span>}</dd>
        <dt>Impacted areas</dt>
        <dd><Chips items={s.impacted_areas} empty="none" /></dd>
        <dt>Covers</dt>
        <dd>{s.covers.length ? s.covers.map((c) => <span key={c} className="chip">{c}</span>) : <span className="muted">no acceptance criteria</span>}</dd>
        <dt>Blocked by</dt>
        <dd>
          {s.blocked_by.length ? (
            s.blocked_by.map((b) => (
              <a key={b} className="chip" href={storyHref(story.id, b)}>
                {b}
              </a>
            ))
          ) : (
            <span className="muted">no tasks</span>
          )}
        </dd>
        <dt>Assignment</dt>
        <dd>
          {s.assignment ? (
            <div className="stack">
              <Who assignment={s.assignment} />
              <span className="muted">host {s.assignment.host}, assigned {ago(s.assignment.assigned_at, nowMs)}</span>
              <Countdown assignment={s.assignment} nowMs={nowMs} />
              {s.assignment.took_over_from ? <span className="muted">took over from {s.assignment.took_over_from}</span> : null}
              {s.assignment.accepted_overlaps.map((o) => (
                <span key={`${o.area}-${o.with}`} className="overlap-note">
                  <WarnIcon title="Accepted overlap" /> accepted overlap on {o.area} with {o.with}, by {o.by}
                </span>
              ))}
            </div>
          ) : (
            <span className="muted">none</span>
          )}
        </dd>
        {s.overlaps.length > 0 ? (
          <>
            <dt>Overlaps</dt>
            <dd>
              <div className="stack">
                {s.overlaps.map((o) => (
                  <span key={`${o.area}-${o.with}`} className="overlap-note">
                    <WarnIcon title="Overlap" /> {o.area} with {o.with} ({o.driver})
                  </span>
                ))}
              </div>
            </dd>
          </>
        ) : null}
        <dt>Pull requests</dt>
        <dd><div className="stack"><PrList prs={s.prs} /></div></dd>
        {task.closed ? (
          <>
            <dt>Closed</dt>
            <dd>
              {task.closed.outcome} by {task.closed.by}, {formatClock(task.closed.at)}
            </dd>
          </>
        ) : null}
      </dl>
      <h3>Handoff notes</h3>
      {task.body.trim() ? <Markdown text={task.body} /> : <p className="muted small">No handoff notes.</p>}
      {sessions.length > 0 ? (
        <>
          <h3>Sessions</h3>
          <ul className="plain">
            {sessions.map((x) => (
              <li key={x.record.id}>
                <span className="mono">{x.record.id}</span> {x.record.driver}, {x.record.model ?? "no agent"}, {x.record.outcome.replace("_", " ")}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

function Stars({ value }: { value: number }) {
  return (
    <span className="rating" aria-label={`${value} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <i key={n} className={n <= value ? "on" : ""} />
      ))}
    </span>
  );
}

const FRICTION_LABELS: [keyof ExportSession["record"]["friction"], string][] = [
  ["human_turns", "human turns"],
  ["interruptions", "interruptions"],
  ["tool_errors", "tool errors"],
  ["permission_denials", "permission denials"],
  ["compactions", "compactions"],
  ["fail_loops", "fail loops"],
];

function SessionCard({ session, flashed }: { session: ExportSession; flashed: boolean }) {
  const r = session.record;
  const total = r.models.reduce((n, m) => n + m.input + m.output + m.cache_read + m.cache_write + m.reasoning, 0);
  return (
    <article className={`session${flashClass(flashed)}`} data-testid={`session-${r.id}`}>
      <div className="session-head">
        <span className="mono strong">{r.id}</span>
        <span className="chip">{r.task}</span>
        <span className={`outcome outcome-${r.outcome}`}>{r.outcome.replace("_", " ")}</span>
        <span className="muted">{formatSeconds(r.active_seconds)} active</span>
        {total > 0 ? <Tokens total={total} className="muted" /> : null}
      </div>
      <dl className="facts compact">
        <dt>Driver</dt>
        <dd>{r.driver}</dd>
        <dt>Agent</dt>
        <dd>{r.model ?? <span className="muted">none, a human did the work</span>}</dd>
        <dt>Assigned</dt>
        <dd>
          {formatClock(r.assignment.assigned_at)} to {formatClock(r.assignment.finished_at)}
          {r.assignment.took_over_from ? `, took over from ${r.assignment.took_over_from}` : ""}
        </dd>
        {r.assignment.accepted_overlaps.length > 0 ? (
          <>
            <dt>Accepted overlaps</dt>
            <dd>
              {r.assignment.accepted_overlaps.map((o) => (
                <div key={`${o.area}-${o.with}`}>
                  {o.area} with {o.with}, accepted by {o.by}
                </div>
              ))}
            </dd>
          </>
        ) : null}
        {r.code.repo ? (
          <>
            <dt>Code</dt>
            <dd>
              <span className="mono">
                {r.code.repo}:{r.code.branch}
              </span>
              {r.code.commits.map((c) => (
                <span key={c} className="chip mono">{c}</span>
              ))}
              {r.code.prs.map((p) => (
                <a key={p} href={p} target="_blank" rel="noreferrer noopener" className="chip">
                  {p.replace(/^https:\/\/github\.com\//, "").replace("/pull/", "#")}
                </a>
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
      </dl>
      {r.models.length > 0 ? (
        <table className="table compact usage">
          <thead>
            <tr>
              <th>Agent (model)</th>
              <th>Requests</th>
              <th>Input</th>
              <th>Output</th>
              <th>Cache read</th>
              <th>Cache write</th>
              <th>Reasoning</th>
            </tr>
          </thead>
          <tbody>
            {r.models.map((m) => (
              <tr key={m.model}>
                <td className="mono">{m.model}</td>
                <td>{m.requests}</td>
                <td title={m.input.toLocaleString("en-US")}>{formatTokens(m.input)}</td>
                <td title={m.output.toLocaleString("en-US")}>{formatTokens(m.output)}</td>
                <td title={m.cache_read.toLocaleString("en-US")}>{formatTokens(m.cache_read)}</td>
                <td title={m.cache_write.toLocaleString("en-US")}>{formatTokens(m.cache_write)}</td>
                <td title={m.reasoning.toLocaleString("en-US")}>{formatTokens(m.reasoning)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <div className="friction">
        <span className="muted">Friction:</span>
        {FRICTION_LABELS.map(([k, label]) => (
          <span key={k} className={`fr${r.friction[k] > 0 ? " nonzero" : ""}`}>
            {r.friction[k]} {label}
          </span>
        ))}
      </div>
      {r.missing_report_acs.length > 0 ? (
        <p className="overlap-note">
          <WarnIcon title="Missing" /> Agent completion report has no item for {r.missing_report_acs.join(", ")}
        </p>
      ) : null}
      {r.session_notes ? (
        <div className="notes">
          <h4>Session notes</h4>
          <p>{r.session_notes}</p>
        </div>
      ) : null}
      {session.human_rating !== null ? (
        <div className="notes">
          <h4>Human rating</h4>
          <p>
            <Stars value={session.human_rating} /> {session.human_rating} of 5{session.human_note ? `: ${session.human_note}` : ""}
          </p>
        </div>
      ) : null}
      {session.plan_text ? (
        <details className="plan">
          <summary>Plan</summary>
          <Markdown text={session.plan_text} />
        </details>
      ) : null}
    </article>
  );
}

function StoryHeader({ summary, story, flashed }: { summary: StorySummary; story: StoryExport | undefined; flashed: boolean }) {
  const deps = summary.depends_on;
  return (
    <header className={`story-head${flashClass(flashed)}`}>
      <div className="crumbs">
        <a href="#/backlog">Backlog</a> / <span className="mono">{summary.id}</span>
      </div>
      <h1>{summary.title}</h1>
      <div className="story-meta">
        <StatusPill status={summary.status} testId="story-status" />
        <span className="prio">P{summary.priority}</span>
        {story ? <span className="muted">by {story.author}, created {story.created}</span> : null}
        <Chips items={summary.repos} />
        <Tokens total={summary.tokens.total} className="muted" />
        <span className="muted">{summary.session_count} {summary.session_count === 1 ? "session" : "sessions"}, {formatSeconds(summary.active_seconds)} active</span>
      </div>
      {deps.length > 0 ? (
        <div className="story-meta">
          <span className="muted">Depends on</span>
          {deps.map((d) => (
            <a key={d} href={storyHref(d)} className={`chip mono${summary.blocked_by_stories.includes(d) ? " chip-blocking" : ""}`}>
              {d}
            </a>
          ))}
          {summary.blocked_by_stories.length > 0 ? <span className="badge blocked-by">Blocked by {summary.blocked_by_stories.join(", ")}</span> : null}
        </div>
      ) : null}
      {story ? (
        <div className="story-meta muted small">
          {story.ready ? <span>Ready: {story.ready.by}, {formatClock(story.ready.at)}</span> : <span>Not ready yet</span>}
          {story.signoff ? <span>Signed off: {story.signoff.by}, {formatClock(story.signoff.at)}</span> : null}
          {story.cancelled ? <span>Cancelled: {story.cancelled.by}, {formatClock(story.cancelled.at)}</span> : null}
        </div>
      ) : null}
    </header>
  );
}

export function StoryView({ project, id, task }: { project: ProjectExport; id: string; task: string | null }) {
  const nowMs = useNow();
  const { story, error } = useStory(id);
  const { flash } = useData();
  const summary = project.stories.find((s) => s.id === id);
  if (!summary) {
    return (
      <main className="page" data-testid="story-view">
        <Empty>No story {id} in this project. <a href="#/backlog">Back to the backlog</a></Empty>
      </main>
    );
  }
  const changed = flash.stories.get(id);
  const selected = task ? story?.tasks.find((t) => t.summary.id === task) : undefined;
  const inactive = project.assignments.some((a) => a.story === id && isInactiveAt(a, nowMs));
  return (
    <main className="page story-page" data-testid="story-view">
      <StoryHeader summary={summary} story={story} flashed={flash.project.stories.has(id)} />
      {inactive ? (
        <div className="banner warn">
          <WarnIcon /> This story has an inactive assignment.
        </div>
      ) : null}
      {!story ? (
        <p className="empty">{error ? `Could not load the story: ${error}` : "Loading the story..."}</p>
      ) : (
        <div className="story-grid">
          <div className="story-main">
            <Section title="Acceptance criteria" count={story.acceptance.length}>
              <Acceptance story={story} flashed={changed?.acs} />
            </Section>
            <Section title="Tasks" count={story.tasks.length}>
              <Tasks story={story} selected={task} nowMs={nowMs} flashed={changed?.tasks} />
            </Section>
            <Section title="Sessions" count={story.sessions.length}>
              {story.sessions.length === 0 ? (
                <Empty>No session has finished on this story.</Empty>
              ) : (
                <div className="stack gap">
                  {story.sessions.map((s) => (
                    <SessionCard key={s.record.id} session={s} flashed={changed?.sessions.has(s.record.id) ?? false} />
                  ))}
                </div>
              )}
            </Section>
            <Section title="Story text">
              {story.body.trim() ? <Markdown text={story.body} /> : <Empty>No text.</Empty>}
            </Section>
            <Section title="Timeline" count={story.timeline.length}>
              {story.timeline.length === 0 ? (
                <Empty>Nothing has happened yet.</Empty>
              ) : (
                <ol className="timeline">
                  {story.timeline.map((e, i) => (
                    <li key={`${e.at}-${i}`}>
                      <span className="muted" title={e.at}>{formatClock(e.at)}</span>
                      <span className="chip">{e.kind}</span>
                      <span>{e.text}</span>
                    </li>
                  ))}
                </ol>
              )}
            </Section>
          </div>
          <aside className="story-side">
            {task ? <TaskPanel story={story} task={selected} nowMs={nowMs} /> : null}
            <Checklist title="Definition of Ready" items={story.definition_of_ready} testId="dor-checklist" />
            <Checklist title="Definition of Done" items={story.definition_of_done} testId="dod-checklist" />
            <Section title="Open questions" count={story.open_questions.length}>
              {story.open_questions.length === 0 ? (
                <Empty>No open questions.</Empty>
              ) : (
                <ul className="questions">
                  {story.open_questions.map((q) => (
                    <li key={q}>{q}</li>
                  ))}
                </ul>
              )}
            </Section>
            <Section title="Discovery records" count={story.discovery.length}>
              {story.discovery.length === 0 ? (
                <Empty>No linked discovery records.</Empty>
              ) : (
                <ul className="plain">
                  {story.discovery.map((d) => (
                    <li key={d.id}>
                      <div className="strong">{d.title}</div>
                      <div className="muted small"><span className="mono">{d.id}</span>, {d.kind}, {d.date}</div>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </aside>
        </div>
      )}
    </main>
  );
}
