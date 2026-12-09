import type { ExportAssignment, ProjectExport, StoryStatus, StorySummary } from "@pf/schema";
import { Fragment, useState } from "react";
import { useNow } from "../clock.ts";
import { useData } from "../data.ts";
import { groupActivity, lineText, type ActivityLine, type ActivityRef } from "../model/activity.ts";
import { attentionItems, liveAssignments, readyTasks, startPrompt, type AttentionItem, type ReadyTask } from "../model/attention.ts";
import { ago, agoShort, formatClock, effectiveTaskStatus, formatDuration, parseTime } from "../model/time.ts";
import { usePrefs } from "../prefs.ts";
import { Agent, Avatar, Chips, CopyCommand, CopyPrompt, Empty, flashClass, Icon, Legend, Priority, Section, SegBar, Stat, StoryId, StoryLink, TimeBar, statusLabel } from "../ui.tsx";
import "./overview.css";

const STATUS_ORDER: readonly StoryStatus[] = ["draft", "ready", "blocked", "in_progress", "in_review", "done"];
const FEED_CAP = 8;

function storyBars(project: ProjectExport) {
  const counts = new Map<StoryStatus, number>();
  const ac = { verified: 0, reported: 0, none: 0 };
  for (const s of project.stories) {
    if (s.status === "cancelled") continue;
    counts.set(s.status, (counts.get(s.status) ?? 0) + 1);
    ac.verified += s.ac_states.verified;
    ac.reported += s.ac_states.reported;
    ac.none += s.ac_states.none;
  }
  const stories = STATUS_ORDER.map((s) => ({ key: s, value: counts.get(s) ?? 0, tone: `st-${s}`, title: `${counts.get(s) ?? 0} ${statusLabel(s).toLowerCase()}` }));
  const acs = [
    { key: "verified", value: ac.verified, tone: "ac-verified", title: `${ac.verified} verified` },
    { key: "reported", value: ac.reported, tone: "ac-reported", title: `${ac.reported} reported` },
    { key: "none", value: ac.none, tone: "ac-none", title: `${ac.none} with no evidence` },
  ];
  return { stories, acs, storyTotal: stories.reduce((n, p) => n + p.value, 0), acTotal: ac.verified + ac.reported + ac.none };
}

/** A Feature is done when it has stories and every one that is not cancelled is done. */
function featuresDone(project: ProjectExport): number {
  return project.features.filter((f) => {
    const own = project.stories.filter((s) => s.feature === f.id && s.status !== "cancelled");
    return own.length > 0 && own.every((s) => s.status === "done");
  }).length;
}

function Strip({ project, attentionTone, attention, live, ready, nowMs }: { project: ProjectExport; attentionTone: string | undefined; attention: number; live: number; ready: number; nowMs: number }) {
  const { stories, acs, storyTotal, acTotal } = storyBars(project);
  const inReview = project.stories.filter((s) => s.status !== "cancelled" && s.tasks.some((t) => effectiveTaskStatus(t, nowMs) === "in_review")).length;
  return (
    <div className="card overview-strip" data-testid="project-strip">
      <div className="strip-block">
        <div className="row between">
          <span className="label">Stories</span>
          <span className="count">{storyTotal}</span>
        </div>
        <SegBar parts={stories} label="Stories by status" />
        <Legend items={stories.filter((p) => p.value > 0).map((p) => ({ label: `${statusLabel(p.key as StoryStatus)} ${p.value}`, tone: p.tone }))} />
        {project.features.length > 0 ? (
          <span className="muted small" data-testid="strip-features">
            {project.features.length} {project.features.length === 1 ? "Feature" : "Features"}, {featuresDone(project)} done
          </span>
        ) : null}
      </div>
      <div className="strip-block">
        <div className="row between">
          <span className="label">Acceptance criteria</span>
          <span className="count">{acTotal}</span>
        </div>
        <SegBar parts={acs} label="Acceptance criteria by evidence" />
        <Legend
          items={[
            { label: `Verified ${acs[0]?.value}`, tone: "ac-verified" },
            { label: `Reported ${acs[1]?.value}`, tone: "ac-reported" },
            { label: `No evidence ${acs[2]?.value}`, tone: "ac-none" },
          ]}
        />
      </div>
      <div className="strip-stats">
        <Stat label="Needs attention" value={attention} tone={attentionTone} testId="stat-attention" />
        <Stat label="Working now" value={live} testId="stat-working" />
        <Stat label="Ready to start" value={ready} testId="stat-ready" />
        <Stat label="In review" value={inReview} testId="stat-review" />
      </div>
    </div>
  );
}

// ---- needs attention ----

function attentionTime(item: AttentionItem, nowMs: number): string | null {
  if (!item.at) return null;
  const diff = parseTime(item.at) - nowMs;
  if (item.kind === "inactive") return `inactive for ${formatDuration(-diff)}`;
  if (item.kind === "expiring") return diff > 0 ? `expires in ${formatDuration(diff)}` : `expired ${ago(item.at, nowMs)}`;
  return agoShort(item.at, nowMs);
}

function AttentionRow({ item, mine, nowMs, flash }: { item: AttentionItem; mine: boolean; nowMs: number; flash: boolean }) {
  const time = attentionTime(item, nowMs);
  const specific =
    item.story && item.task ? (item.kind === "inactive" ? `inactive-assignment-${item.story}-${item.task}` : item.kind === "review" ? `review-task-${item.story}-${item.task}` : undefined) : undefined;
  const planningInactive = item.kind === "inactive" && item.story && !item.task ? `inactive-assignment-${item.story}-_plan` : undefined;
  return (
    <li className={`attn-row tone-${item.tone}${flashClass(flash)}`} data-testid="attention-item" data-kind={item.kind} data-key={item.key}>
      <div className="attn" data-testid={specific ?? planningInactive}>
        <div className="row">
          <i className="dot" />
          <span className="attn-title">{item.title}</span>
          {mine ? (
            <span className="chip" data-testid="yours-mark">
              yours
            </span>
          ) : null}
          {time ? <span className="push small muted num nowrap">{time}</span> : null}
        </div>
        <div className="attn-line small" title={`${item.subject}. ${item.detail}`}>
          {item.story ? (
            <StoryLink id={item.story} task={item.task} className="attn-subject">
              <StoryId id={`${item.story}${item.task ? `/${item.task}` : ""}`} /> <span className="truncate">{item.subject}</span>
            </StoryLink>
          ) : (
            <span className="attn-subject mono truncate">{item.subject}</span>
          )}
          <span className="muted truncate">{item.detail}</span>
        </div>
        {item.action || item.link ? (
          <div className="row wrap gap-3">
            {item.action?.by === "agent" ? <CopyPrompt text={item.action.text} /> : null}
            {item.action?.by === "driver" ? <CopyCommand command={item.action.text} label="Run" /> : null}
            {item.link ? (
              <a className="small" href={item.link.url} target="_blank" rel="noreferrer noopener">
                {item.link.label}
              </a>
            ) : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}

function sortMine(items: AttentionItem[], isMine: (i: AttentionItem) => boolean): AttentionItem[] {
  const out: AttentionItem[] = [];
  let i = 0;
  while (i < items.length) {
    let j = i;
    while (j < items.length && items[j]?.kind === items[i]?.kind) j += 1;
    const group = items.slice(i, j);
    out.push(...group.filter(isMine), ...group.filter((g) => !isMine(g)));
    i = j;
  }
  return out;
}

// ---- working now ----

function WorkingCard({ a, story, nowMs, flash }: { a: ExportAssignment; story: StorySummary | undefined; nowMs: number; flash: boolean }) {
  const task = story?.tasks.find((t) => t.id === a.task);
  return (
    <li className={`card work${flashClass(flash)}`} data-testid={`active-assignment-${a.story}-${a.task}`}>
      <div className="row">
        <StoryLink id={a.story} task={a.planning ? null : a.task} className="work-title">
          <StoryId id={a.planning ? a.story : `${a.story}/${a.task}`} /> <span className="medium truncate">{a.planning ? "Planning" : (task?.title ?? a.task)}</span>
          {story ? <span className="muted truncate"> {story.title}</span> : null}
        </StoryLink>
      </div>
      <div className="row between">
        <span className="who">
          <Avatar name={a.driver} />
          <span className="who-text">
            <span className="name">{a.driver}</span>
            <Agent model={a.model} />
          </span>
        </span>
        <span className="mono small text-2 truncate">{a.host}</span>
      </div>
      <TimeBar assignment={a} nowMs={nowMs} />
      {task && task.impacted_areas.length > 0 ? <Chips items={task.impacted_areas} /> : null}
      {a.accepted_overlaps.map((o) => (
        <Warn key={`${o.area}-${o.with}`}>
          Accepted overlap on {o.area} with {o.with}, by {o.by}
        </Warn>
      ))}
      {a.took_over_from ? <div className="small muted">Took over from {a.took_over_from}</div> : null}
    </li>
  );
}

function Warn({ children }: { children: React.ReactNode }) {
  return (
    <div className="warn-line small text-2">
      <Icon name="warning" size={14} />
      <span>{children}</span>
    </div>
  );
}

// ---- ready ----

function ReadyRow({ r }: { r: ReadyTask }) {
  const { story, task } = r;
  return (
    <li data-testid={`ready-task-${story.id}-${task.id}`}>
      <div className="ready">
        <div className="row">
          <StoryLink id={story.id} task={task.id} className="work-title">
            <StoryId id={`${story.id}/${task.id}`} /> <span className="medium">{task.title}</span>
          </StoryLink>
          <span className="push row gap-1">
            <Priority value={story.priority} />
            {task.repo ? <span className="chip mono">{task.repo}</span> : null}
          </span>
        </div>
        {r.unblocks.length > 0 ? <div className="small muted">unblocks {r.unblocks.join(", ")}</div> : null}
        {task.overlaps.map((o) => (
          <Warn key={`${o.area}-${o.with}`}>
            shares {o.area} with {o.with} ({o.driver}); the driver decides
          </Warn>
        ))}
        {story.open_questions > 0 ? <Warn>{story.open_questions === 1 ? "1 open question" : `${story.open_questions} open questions`} on the story</Warn> : null}
        <CopyPrompt text={startPrompt(story.id, task.id)} />
      </div>
    </li>
  );
}

// ---- activity ----

function Refs({ refs }: { refs: ActivityRef[] }) {
  return (
    <>
      {refs.map((r, i) => (
        <Fragment key={`${r.story}/${r.task}`}>
          {i > 0 ? " " : null}
          <StoryLink id={r.story} task={r.task} className="mono small">
            {r.story}
            {r.task ? `/${r.task}` : ""}
          </StoryLink>
        </Fragment>
      ))}
    </>
  );
}

function FreeText({ text }: { text: string }) {
  const parts = text.split(/(\bs-[0-9a-f]{4,}\b)/);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <StoryLink key={i} id={p} className="mono small">
            {p}
          </StoryLink>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        ),
      )}
    </>
  );
}

function FeedLine({ line, nowMs, today }: { line: ActivityLine; nowMs: number; today: boolean }) {
  return (
    <li className="feed-line">
      <span className="feed-time small muted nowrap num" title={line.at}>
        {today ? agoShort(line.at, nowMs) : formatClock(line.at).slice(-5)}
      </span>
      <span className="feed-body truncate">
        {line.kind === null ? (
          <FreeText text={line.text} />
        ) : line.count === 1 ? (
          <>
            <Refs refs={line.refs} /> {lineText(line)}
          </>
        ) : (
          <>
            {lineText(line)}: <Refs refs={line.refs} />
          </>
        )}
      </span>
      <Avatar name={line.author} />
    </li>
  );
}

function Feed({ project, nowMs }: { project: ProjectExport; nowMs: number }) {
  const [all, setAll] = useState(false);
  const days = groupActivity(project.activity, nowMs);
  const total = days.reduce((n, d) => n + d.lines.length, 0);
  let budget = all ? Infinity : FEED_CAP;
  const shown = days
    .map((d) => {
      const lines = d.lines.slice(0, Math.max(0, budget));
      budget -= lines.length;
      return { ...d, lines };
    })
    .filter((d) => d.lines.length > 0);
  return (
    <Section
      title="Recent activity"
      count={total}
      actions={
        total > FEED_CAP ? (
          <button type="button" className="link-btn small" onClick={() => setAll(!all)} aria-expanded={all}>
            {all ? "Show fewer" : `Show all ${total}`}
          </button>
        ) : null
      }
    >
      {total === 0 ? (
        <Empty>No commits in the project factory yet.</Empty>
      ) : (
        <div className="card flush" data-testid="activity-feed">
          {shown.map((d) => (
            <div key={d.key} className="feed-day">
              <div className="label feed-day-label">{d.label}</div>
              <ul className="plain">
                {d.lines.map((l) => (
                  <FeedLine key={l.key} line={l} nowMs={nowMs} today={d.label === "Today"} />
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

export function Overview({ project }: { project: ProjectExport; query: Record<string, string> }) {
  const nowMs = useNow();
  const { flash } = useData();
  const { viewAs } = usePrefs();
  const stories = new Map(project.stories.map((s) => [s.id, s]));
  // "Yours" is what the driver holds: an item about their own assignment, or an item without a driver on a story they work on.
  const mineStory = new Set(viewAs ? project.assignments.filter((a) => a.driver === viewAs).map((a) => a.story) : []);
  const isMine = (i: AttentionItem) => viewAs !== null && (i.driver === null ? i.story !== null && mineStory.has(i.story) : i.driver === viewAs);
  const items = sortMine(attentionItems(project, nowMs), isMine);
  const live = liveAssignments(project, nowMs);
  const ready = readyTasks(project);

  return (
    <div className="page">
      <Strip project={project} attentionTone={items.length === 0 ? undefined : items.some((i) => i.tone === "danger") ? "tone-danger" : "tone-warn"} attention={items.length} live={live.length} ready={ready.length} nowMs={nowMs} />
      <div className="overview-cols">
        <div className="overview-col">
          <Section title="Needs attention" count={items.length} testId="attention-section">
            {items.length === 0 ? (
              <Empty>Nothing needs a driver right now.</Empty>
            ) : (
              <ul className="card flush plain attn-list" data-testid="attention-list">
                {items.map((i) => (
                  <AttentionRow key={i.key} item={i} mine={isMine(i)} nowMs={nowMs} flash={i.story !== null && flash.project.assignments.has(`${i.story}/${i.task ?? "_plan"}`)} />
                ))}
              </ul>
            )}
          </Section>
        </div>
        <div className="overview-col">
          <Section title="Working now" count={live.length}>
            {live.length === 0 ? (
              <Empty>Nobody is working on a task right now.</Empty>
            ) : (
              <ul className="plain col gap-3">
                {live.map((a) => (
                  <WorkingCard key={`${a.story}/${a.task}`} a={a} story={stories.get(a.story)} nowMs={nowMs} flash={flash.project.assignments.has(`${a.story}/${a.task}`)} />
                ))}
              </ul>
            )}
          </Section>
          <Section title="Ready to start" count={ready.length}>
            {ready.length === 0 ? (
              <Empty>No task is ready to start.</Empty>
            ) : (
              <ul className="list">
                {ready.map((r) => (
                  <ReadyRow key={`${r.story.id}/${r.task.id}`} r={r} />
                ))}
              </ul>
            )}
          </Section>
          <Feed project={project} nowMs={nowMs} />
        </div>
      </div>
    </div>
  );
}
