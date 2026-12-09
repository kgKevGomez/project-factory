import type { ProjectExport, StorySummary } from "@pf/schema";
import { Fragment, type ReactNode } from "react";
import { useNow } from "../clock.ts";
import { useData } from "../data.ts";
import { Icon } from "../icons.tsx";
import { backlogSections, pickUpPrompt, type BacklogRow } from "../model/backlog.ts";
import { BACKLOG_STATUSES, activeFilterCount, filtersFromQuery, inBacklog, matchesFilters, type BacklogStatus } from "../model/filters.ts";
import { closedTasks } from "../model/graph.ts";
import { CopyCommand, CopyPrompt, Empty, Priority, StatusDot, StoryId, StoryLink, flashClass, statusLabel } from "../ui.tsx";
import { NoMatch, StoryFilters } from "./StoryFilters.tsx";
import "./backlog.css";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const SECTIONS: Record<BacklogStatus, { title: string; hint: (rows: readonly BacklogRow[]) => string; empty: string }> = {
  draft: {
    title: "Draft",
    hint: (rows) => {
      const met = rows.filter((r) => r.unmet.length === 0).length;
      if (met === 0) return "Not ready yet. None meets the Definition of Ready so far.";
      return `Not ready yet. ${met} of ${rows.length} ${met === 1 ? "meets" : "meet"} the Definition of Ready and can be marked ready.`;
    },
    empty: "No story is in draft. A new story starts here and stays until it is marked ready.",
  },
  blocked: {
    title: "Blocked",
    hint: () => "Ready, but waiting on other work. Each one names the unfinished stories ahead of it, first to finish on the left.",
    empty: "No ready story is waiting on other work.",
  },
  ready: {
    title: "Ready",
    hint: () => "Can be picked up now. These are the first column of the Board.",
    empty: "No story is ready to be picked up. Marking a draft ready puts it here, or under Blocked while it waits on other work.",
  },
};

// ---- the work ahead of a story ----

/** One story that has to finish first. Its status is said once, with how far it is when it is under way. */
function Step({ story }: { story: StorySummary }) {
  const progress = story.status === "in_progress" || story.status === "in_review";
  return (
    <StoryLink id={story.id} className="chip bl-step" title={story.title} testId={`ahead-${story.id}`}>
      <StatusDot status={story.status} />
      <span className="mono">{story.id}</span>
      <span className="truncate">{story.title}</span>
      <span className="muted nowrap">
        {statusLabel(story.status)}
        {progress && story.tasks.length > 0 ? `, ${closedTasks(story.tasks)} of ${story.tasks.length} tasks closed` : ""}
      </span>
    </StoryLink>
  );
}

function Ahead({ label, steps }: { label: string; steps: readonly StorySummary[][] }) {
  return (
    <div className="bl-ahead" data-testid="backlog-ahead">
      <span className="bl-ahead-label small">{label}</span>
      {steps.map((step, i) => (
        <Fragment key={step[0]?.id ?? i}>
          {step.map((s, j) =>
            i > 0 && j === 0 ? (
              // The arrow stays with the story it leads to when the line wraps.
              <span key={s.id} className="bl-next">
                <Icon name="arrowRight" size={12} title="then" className="bl-then" />
                <Step story={s} />
              </span>
            ) : (
              <Step key={s.id} story={s} />
            ),
          )}
        </Fragment>
      ))}
    </div>
  );
}

// ---- rows ----

function Note({ icon, tone, children }: { icon?: "check" | "close" | "question"; tone?: string; children: ReactNode }) {
  return (
    <span className={`bl-note small${tone ? ` ${tone} tone-text` : " text-2"}`}>
      {icon ? <Icon name={icon} size={12} /> : null}
      {children}
    </span>
  );
}

function Row({ row, status, feature, flash }: { row: BacklogRow; status: BacklogStatus; feature: string | null; flash: boolean }) {
  const { story, unmet, ahead } = row;
  const questions = story.open_questions > 0 ? <Note icon="question">{plural(story.open_questions, "open question", "open questions")}</Note> : null;
  const planned = <Note>{story.tasks.length === 0 ? "No tasks planned" : `${plural(story.tasks.length, "task", "tasks")} planned`}</Note>;
  const startable = story.tasks.filter((t) => t.ready_to_start).length;
  // Marking a story ready is the driver's step, so it is a command; starting work is a line for the agent, which runs pf itself.
  const ready = status === "draft" && unmet.length === 0 ? `pf story ready ${story.id}` : null;
  const pickUp = status === "ready" ? pickUpPrompt(story) : null;
  return (
    <li className={`bl-row${flashClass(flash)}`} data-testid={`backlog-row-${story.id}`}>
      <div className="bl-line">
        <StoryId id={story.id} />
        <StoryLink id={story.id} className="bl-title truncate" title={story.title}>
          {story.title}
        </StoryLink>
        {feature ? <span className="bl-feature muted small truncate" title={feature}>{feature}</span> : null}
        <span className="push">
          <Priority value={story.priority} />
        </span>
      </div>
      <div className="bl-line bl-needs">
        {status === "draft" ? (
          <>
            {unmet.length === 0 ? (
              <Note icon="check" tone="tone-ok">Meets the Definition of Ready</Note>
            ) : (
              unmet.map((label) => (
                <Note key={label} icon="close" tone="tone-warn">
                  {label}
                </Note>
              ))
            )}
            {questions}
            {planned}
          </>
        ) : status === "blocked" ? (
          <>
            {planned}
            {questions}
          </>
        ) : (
          <>
            <Note>
              {story.tasks.length === 0
                ? "No tasks planned: starting it creates the first task"
                : `${startable} of ${plural(story.tasks.length, "task", "tasks")} ready to start`}
            </Note>
            {questions}
          </>
        )}
        {ready || pickUp ? (
          <span className="push bl-cmd">
            {ready ? <CopyCommand command={ready} label="Run" /> : null}
            {pickUp ? <CopyPrompt text={pickUp} /> : null}
          </span>
        ) : null}
      </div>
      {ahead.length > 0 ? <Ahead label={status === "draft" ? "Once ready, blocked by" : "Blocked by"} steps={ahead} /> : null}
    </li>
  );
}

// ---- view ----

export function Backlog({ project, query }: { project: ProjectExport; query: Record<string, string> }) {
  const nowMs = useNow();
  const { flash } = useData();
  // The sections are the statuses, so there is no status filter here.
  const filters = { ...filtersFromQuery(query), status: "" };
  const total = project.stories.filter((s) => inBacklog(s.status)).length;
  const matching = project.stories.filter((s) => matchesFilters(s, project.assignments, filters, nowMs, inBacklog));
  const sections = backlogSections(matching, project.stories);
  const filtered = activeFilterCount(filters) > 0;
  const featureTitle = (s: StorySummary) => project.features.find((f) => f.id === s.feature)?.title ?? null;
  return (
    <div className="page backlog">
      <StoryFilters project={project} filters={filters} shown={matching.length} total={total} statuses={[]} />
      {project.stories.length === 0 ? (
        <Empty>This project has no stories yet. They appear here as soon as the first one is written.</Empty>
      ) : filtered && matching.length === 0 ? (
        <NoMatch filters={filters} />
      ) : (
        BACKLOG_STATUSES.map((status) => {
          const rows = sections[status];
          const meta = SECTIONS[status];
          return (
            <section key={status} className="section" data-testid={`backlog-section-${status}`}>
              <div className="section-head bl-head">
                <StatusDot status={status} />
                <h2>{meta.title}</h2>
                <span className="count">{rows.length}</span>
                {rows.length > 0 ? <span className="bl-hint muted small">{meta.hint(rows)}</span> : null}
              </div>
              {rows.length === 0 ? (
                <Empty>{filtered ? `No ${meta.title.toLowerCase()} story matches these filters.` : meta.empty}</Empty>
              ) : (
                <ul className="card flush bl-list">
                  {rows.map((row) => (
                    <Row key={row.story.id} row={row} status={status} feature={featureTitle(row.story)} flash={flash.project.stories.has(row.story.id)} />
                  ))}
                </ul>
              )}
            </section>
          );
        })
      )}
    </div>
  );
}
