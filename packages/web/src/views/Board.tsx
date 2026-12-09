import type { ExportAssignment, ProjectExport, StorySummary } from "@pf/schema";
import { useNow } from "../clock.ts";
import { useData, useViewAs } from "../data.ts";
import { Icon } from "../icons.tsx";
import type { ProjectChanges } from "../model/diff.ts";
import {
  BOARD_COLUMNS,
  DONE_PERIODS,
  DONE_PERIOD_LABEL,
  GROUP_BYS,
  NO_FEATURE_FILTER,
  doneWithin,
  donePeriodFromQuery,
  filtersFromQuery,
  groupByFromQuery,
  groupStories,
  matchesFilters,
  onBoard,
  type BoardColumn,
  type DonePeriod,
  type GroupBy,
  type StoryGroup,
} from "../model/filters.ts";
import { closedTasks } from "../model/graph.ts";
import { agoShort, isInactiveAt } from "../model/time.ts";
import { setQuery } from "../router.ts";
import { AcSummary, Agent, Driver, Empty, Priority, StatusDot, StatusPill, StoryId, StoryLink, TaskBar, Tokens, flashClass } from "../ui.tsx";
import { NoMatch, StoryFilters } from "./StoryFilters.tsx";
import "./board.css";

/** The statuses the Status filter offers here. Drafts and blocked stories are in the Backlog. */
const FILTER_STATUSES: readonly BoardColumn[] = [...BOARD_COLUMNS, "cancelled"];
const GROUP_LABEL: Record<GroupBy, string> = { status: "Status", priority: "Priority", repo: "Repo", driver: "Driver", feature: "Feature" };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// ---- card ----

function StoryCard({
  story,
  featureTitle,
  showStatus,
  assignments,
  nowMs,
  flash,
}: {
  story: StorySummary;
  featureTitle: string | null;
  /** Off inside a status column, which already says it. */
  showStatus: boolean;
  assignments: ExportAssignment[];
  nowMs: number;
  flash: ProjectChanges;
}) {
  const live = assignments.filter((a) => !isInactiveAt(a, nowMs));
  const inactive = assignments.filter((a) => isInactiveAt(a, nowMs));
  const startable = story.tasks.filter((t) => t.ready_to_start).length;
  return (
    <StoryLink id={story.id} className={`card story-card${flashClass(flash.stories.has(story.id))}`} testId={`story-card-${story.id}`}>
      <div className="row between">
        <span className="row">
          <StoryId id={story.id} />
          {showStatus ? <StatusPill status={story.status} /> : null}
        </span>
        <Priority value={story.priority} />
      </div>
      <div className="col gap-1">
        <div className="story-title">{story.title}</div>
        {featureTitle ? <div className="story-feature muted small truncate" title={featureTitle}>{featureTitle}</div> : null}
      </div>
      <div className="col gap-1">
        {story.tasks.length > 0 ? (
          <>
            <TaskBar tasks={story.tasks} nowMs={nowMs} thin />
            <span className="muted xs">
              {closedTasks(story.tasks)} of {plural(story.tasks.length, "task", "tasks")} closed
              {startable > 0 ? `, ${startable} ready to start` : ""}
            </span>
          </>
        ) : (
          <span className="muted xs">No tasks yet</span>
        )}
      </div>
      <AcSummary states={story.ac_states} />
      {live.length + inactive.length > 0 ? (
        <div className="col gap-2">
          {live.map((a) => (
            <div key={`${a.task}-${a.planning}`} className={`assign${flashClass(flash.assignments.has(`${a.story}/${a.task}`))}`} title={`${a.driver} on ${a.planning ? "planning" : a.task}`}>
              <Driver name={a.driver} />
              <Agent model={a.model} />
            </div>
          ))}
          {inactive.map((a) => (
            <p key={`${a.task}-${a.planning}`} className="inactive-line tone-danger">
              <Icon name="warning" size={12} />
              Inactive: {a.driver} on {a.planning ? "planning" : a.task}
            </p>
          ))}
        </div>
      ) : null}
      {story.open_questions > 0 ? <span className="muted xs">{plural(story.open_questions, "open question", "open questions")}</span> : null}
      {story.tokens.total > 0 || story.last_activity ? (
        <div className="card-foot xs muted">
          <span className="foot-left truncate">{story.tokens.total > 0 ? <Tokens total={story.tokens.total} /> : null}</span>
          {story.last_activity ? <span className="nowrap">{agoShort(story.last_activity, nowMs)}</span> : null}
        </div>
      ) : null}
    </StoryLink>
  );
}

// ---- board ----

/** How far back done stories are shown. Two weeks unless the address says otherwise. */
function DonePeriodSelect({ period, compact }: { period: DonePeriod; compact?: boolean }) {
  return (
    <select
      className={`select${compact ? " done-period" : ""}`}
      value={period}
      aria-label="Show stories done in"
      onChange={(e) => setQuery({ done: e.target.value === "2w" ? null : e.target.value })}
      data-testid="done-period"
    >
      {DONE_PERIODS.map((p) => (
        <option key={p} value={p}>
          {DONE_PERIOD_LABEL[p]}
        </option>
      ))}
    </select>
  );
}

function Columns({
  groups,
  project,
  nowMs,
  flash,
  viewAs,
  period,
  earlier,
}: {
  groups: StoryGroup[];
  project: ProjectExport;
  nowMs: number;
  flash: ProjectChanges;
  viewAs: string | null;
  period: DonePeriod;
  /** Done stories that match the filters but were done before the period. */
  earlier: number;
}) {
  const heldByMe = (s: StorySummary) => viewAs !== null && project.assignments.some((a) => a.story === s.id && a.driver === viewAs);
  const byStatus = groups.some((g) => g.status);
  // The viewer's stories first; grouped by something other than status, done stories last.
  const rank = (s: StorySummary) => (!byStatus && s.status === "done" ? 2 : heldByMe(s) ? 0 : 1);
  return (
    <div className="board-scroll">
      <div className="board" style={{ gridTemplateColumns: `repeat(${Math.max(groups.length, 1)}, minmax(152px, 320px))` }}>
        {groups.map((g) => {
          const items = [...g.stories].sort((a, b) => rank(a) - rank(b));
          const isDone = g.status === "done";
          return (
            <section key={g.key} className="column" data-testid={`board-column-${g.key}`} aria-label={g.label}>
              <h3 className={`column-head${g.feature || g.key === NO_FEATURE_FILTER ? " two-line" : ""}`}>
                {g.status ? <StatusDot status={g.status} /> : null}
                <span className="head-main">
                  <span className="truncate">{g.label}</span>
                  {g.feature?.target_date ? <span className="column-date muted xs truncate">Target {g.feature.target_date}</span> : null}
                </span>
                {isDone ? <DonePeriodSelect period={period} compact /> : null}
                <span className="count">{items.length}</span>
              </h3>
              <div className="column-cards">
                {items.map((s) => (
                  <StoryCard
                    key={s.id}
                    story={s}
                    featureTitle={g.feature ? null : (project.features.find((f) => f.id === s.feature)?.title ?? null)}
                    showStatus={!byStatus}
                    assignments={project.assignments.filter((a) => a.story === s.id)}
                    nowMs={nowMs}
                    flash={flash}
                  />
                ))}
                {items.length === 0 ? (
                  <p className="column-empty muted small">
                    {isDone ? (period === "all" ? "No story is done yet." : `No story was done in the ${DONE_PERIOD_LABEL[period].toLowerCase()}.`) : "No stories"}
                  </p>
                ) : null}
                {isDone && earlier > 0 ? (
                  <button type="button" className="link-btn small done-earlier" onClick={() => setQuery({ done: "all" })} data-testid="done-earlier">
                    Show {earlier} done earlier
                  </button>
                ) : null}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

// ---- view ----

export function Board({ project, query }: { project: ProjectExport; query: Record<string, string> }) {
  const nowMs = useNow();
  const { flash } = useData();
  const viewAs = useViewAs();
  const asked = filtersFromQuery(query);
  const filters = (FILTER_STATUSES as readonly string[]).includes(asked.status) ? asked : { ...asked, status: "" };
  const group = groupByFromQuery(query.group);
  const period = donePeriodFromQuery(query.done);
  const total = project.stories.filter((s) => onBoard(s.status)).length;
  const matching = project.stories.filter((s) => matchesFilters(s, project.assignments, filters, nowMs, onBoard));
  const shown = matching.filter((s) => doneWithin(s, period, nowMs));
  const groups = groupStories(shown, project.assignments, group, filters.status === "cancelled", project.features);
  return (
    <div className="page wide board-view">
      <StoryFilters project={project} filters={filters} shown={shown.length} total={total} statuses={FILTER_STATUSES}>
        {group !== "status" ? (
          // By status the Done column carries this; otherwise there is no such column to put it on.
          <label className="row small text-2 nowrap">
            Done
            <DonePeriodSelect period={period} />
          </label>
        ) : null}
        <label className="row small text-2 nowrap">
          Group by
          <select className="select" value={group} onChange={(e) => setQuery({ group: e.target.value === "status" ? null : e.target.value })} data-testid="group-by">
            {GROUP_BYS.map((g) => (
              <option key={g} value={g}>
                {GROUP_LABEL[g]}
              </option>
            ))}
          </select>
        </label>
      </StoryFilters>
      {project.stories.length === 0 ? (
        <Empty>This project has no stories yet. They appear in the Backlog as soon as the first one is written.</Empty>
      ) : total === 0 && filters.status !== "cancelled" ? (
        <Empty>
          No story is on the Board yet. A story comes here once it is ready to be picked up; until then it is in the <a href="#/backlog">Backlog</a>.
        </Empty>
      ) : matching.length === 0 ? (
        <NoMatch filters={filters} />
      ) : groups.length === 0 ? (
        <Empty>Every story that matches was done before the {DONE_PERIOD_LABEL[period].toLowerCase()}. Widen "Done" to see them.</Empty>
      ) : (
        <Columns groups={groups} project={project} nowMs={nowMs} flash={flash.project} viewAs={viewAs} period={period} earlier={matching.length - shown.length} />
      )}
    </div>
  );
}
