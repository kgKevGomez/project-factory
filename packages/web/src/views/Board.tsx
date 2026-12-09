import type { ExportAssignment, ProjectExport, StorySummary } from "@pf/schema";
import { useNow } from "../clock.ts";
import { useData } from "../data.ts";
import { Icon } from "../icons.tsx";
import type { ProjectChanges } from "../model/diff.ts";
import {
  BOARD_COLUMNS,
  GROUP_BYS,
  NO_FEATURE_FILTER,
  filtersFromQuery,
  groupByFromQuery,
  groupStories,
  matchesFilters,
  onBoard,
  type BoardColumn,
  type GroupBy,
  type StoryGroup,
} from "../model/filters.ts";
import { closedTasks } from "../model/graph.ts";
import { agoShort, isInactiveAt } from "../model/time.ts";
import { usePrefs } from "../prefs.ts";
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

function Columns({
  groups,
  project,
  nowMs,
  flash,
  viewAs,
  doneOpen,
  doneLocked,
}: {
  groups: StoryGroup[];
  project: ProjectExport;
  nowMs: number;
  flash: ProjectChanges;
  viewAs: string | null;
  /** Done stories are shown. Off by default: finished work stays out of the way. */
  doneOpen: boolean;
  /** The Status filter asks for done stories, so they cannot be collapsed. */
  doneLocked: boolean;
}) {
  const heldByMe = (s: StorySummary) => viewAs !== null && project.assignments.some((a) => a.story === s.id && a.driver === viewAs);
  const mineFirst = (stories: StorySummary[]) => {
    const mine = stories.filter(heldByMe);
    return mine.length > 0 ? [...mine, ...stories.filter((s) => !heldByMe(s))] : stories;
  };
  const toggleDone = () => setQuery({ done: doneOpen ? null : "1" });
  const byStatus = groups.some((g) => g.status);
  const card = (s: StorySummary, g: StoryGroup) => (
    <StoryCard
      key={s.id}
      story={s}
      featureTitle={g.feature ? null : (project.features.find((f) => f.id === s.feature)?.title ?? null)}
      showStatus={!byStatus}
      assignments={project.assignments.filter((a) => a.story === s.id)}
      nowMs={nowMs}
      flash={flash}
    />
  );
  const rail = byStatus && !doneOpen;
  const wide = groups.filter((g) => !(rail && g.status === "done")).length;
  return (
    <div className="board-scroll">
      <div className="board" style={{ gridTemplateColumns: `repeat(${Math.max(wide, 1)}, minmax(152px, 320px))${wide < groups.length ? " var(--sp-10)" : ""}` }}>
        {groups.map((g) => {
          if (g.status === "done" && rail) {
            return (
              <button
                key={g.key}
                type="button"
                className="done-rail"
                aria-expanded="false"
                title="Show the done stories"
                onClick={toggleDone}
                data-testid="board-column-done"
                data-collapsed="true"
              >
                <StatusDot status="done" />
                <span className="count">{g.stories.length}</span>
                <span className="rail-label">{g.label}</span>
                <Icon name="chevronRight" size={12} />
              </button>
            );
          }
          // Grouped by something other than status, done stories sit under a toggle at the end of their group.
          const done = byStatus ? [] : g.stories.filter((s) => s.status === "done");
          const items = mineFirst(byStatus ? g.stories : g.stories.filter((s) => s.status !== "done"));
          return (
            <section key={g.key} className="column" data-testid={`board-column-${g.key}`} data-collapsed="false" aria-label={g.label}>
              <h3 className={`column-head${g.feature || g.key === NO_FEATURE_FILTER ? " two-line" : ""}`}>
                {g.status ? <StatusDot status={g.status} /> : null}
                <span className="head-main">
                  <span className="truncate">{g.label}</span>
                  {g.feature?.target_date ? <span className="column-date muted xs truncate">Target {g.feature.target_date}</span> : null}
                </span>
                <span className="count">{items.length}</span>
                {g.status === "done" && !doneLocked ? (
                  <button type="button" className="icon-btn done-collapse" aria-expanded="true" aria-label="Hide the done stories" title="Hide the done stories" onClick={toggleDone} data-testid="done-collapse">
                    <Icon name="chevronRight" size={12} className="flip" />
                  </button>
                ) : null}
              </h3>
              <div className="column-cards">
                {items.map((s) => card(s, g))}
                {items.length === 0 && done.length === 0 ? <p className="column-empty muted small">No stories</p> : null}
                {done.length > 0 ? (
                  <button type="button" className="done-toggle small" aria-expanded={doneOpen} onClick={toggleDone} data-testid={`done-toggle-${g.key}`}>
                    <Icon name={doneOpen ? "chevronDown" : "chevronRight"} size={12} />
                    <StatusDot status="done" />
                    {done.length} done
                  </button>
                ) : null}
                {doneOpen ? done.map((s) => card(s, g)) : null}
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
  const { viewAs } = usePrefs();
  const asked = filtersFromQuery(query);
  const filters = (FILTER_STATUSES as readonly string[]).includes(asked.status) ? asked : { ...asked, status: "" };
  const group = groupByFromQuery(query.group);
  const total = project.stories.filter((s) => onBoard(s.status)).length;
  const matching = project.stories.filter((s) => matchesFilters(s, project.assignments, filters, nowMs, onBoard));
  const groups = groupStories(matching, project.assignments, group, filters.status === "cancelled", project.features);
  const doneLocked = filters.status === "done";
  return (
    <div className="page wide board-view">
      <StoryFilters project={project} filters={filters} shown={matching.length} total={total} statuses={FILTER_STATUSES}>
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
      ) : (
        <Columns groups={groups} project={project} nowMs={nowMs} flash={flash.project} viewAs={viewAs} doneOpen={query.done === "1" || doneLocked} doneLocked={doneLocked} />
      )}
    </div>
  );
}
