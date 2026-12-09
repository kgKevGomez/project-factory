import type { ExportAssignment, ProjectExport, StorySummary } from "@pf/schema";
import { useNow } from "../clock.ts";
import { useData } from "../data.ts";
import {
  BOARD_COLUMNS,
  activeFilterCount,
  assignmentsOf,
  columnOf,
  filterOptions,
  filtersFromQuery,
  filtersToQuery,
  matchesFilters,
  sortStories,
  type BoardColumn,
  type Filters,
  type SortKey,
} from "../model/filters.ts";
import { effectiveTaskStatus, formatTokens, isInactiveAt, ago } from "../model/time.ts";
import type { ProjectChanges } from "../model/diff.ts";
import { storyHref } from "../model/route.ts";
import { replaceQuery } from "../router.ts";
import { StatusPill, Tokens, WarnIcon, flashClass, statusLabel } from "../ui.tsx";

const COLUMN_LABEL: Record<BoardColumn, string> = {
  draft: "Draft",
  ready: "Ready",
  in_progress: "In progress",
  in_review: "In review",
  done: "Done",
  cancelled: "Cancelled",
};

const STORY_STATUSES = ["draft", "ready", "blocked", "in_progress", "in_review", "done", "cancelled"] as const;

function AcSummary({ story }: { story: StorySummary }) {
  const { verified, reported, none } = story.ac_states;
  if (verified + reported + none === 0) return <span className="muted">no acceptance criteria</span>;
  return (
    <span className="acs" title="Acceptance criteria: verified, reported by the agent only, none">
      <span className="ac-n ac-verified">{verified} verified</span>
      <span className="ac-n ac-reported">{reported} reported</span>
      <span className="ac-n ac-none">{none} none</span>
    </span>
  );
}

export function TaskBar({ story, nowMs }: { story: StorySummary; nowMs: number }) {
  if (story.tasks.length === 0) return <div className="taskbar empty-bar" title="No tasks yet" />;
  return (
    <div className="taskbar">
      {story.tasks.map((t) => {
        const status = effectiveTaskStatus(t, nowMs);
        return <span key={t.id} className={`seg st-bg-${status}`} title={`${t.id} ${t.title}: ${statusLabel(status)}`} />;
      })}
    </div>
  );
}

function liveAssignments(assignments: ExportAssignment[], nowMs: number) {
  return assignments.filter((a) => !isInactiveAt(a, nowMs));
}

function Card({ story, assignments, nowMs, flash }: { story: StorySummary; assignments: ExportAssignment[]; nowMs: number; flash: ProjectChanges }) {
  const live = liveAssignments(assignments, nowMs);
  const inactive = assignments.filter((a) => isInactiveAt(a, nowMs));
  const blocked = story.status === "blocked";
  return (
    <a
      className={`card${blocked ? " dimmed" : ""}${flashClass(flash.stories.has(story.id))}`}
      href={storyHref(story.id)}
      data-testid={`story-card-${story.id}`}
      data-status={story.status}
    >
      <div className="card-top">
        <span className="story-id">{story.id}</span>
        <span className="prio" title="Priority, 0 is highest">
          P{story.priority}
        </span>
      </div>
      <div className="card-title">{story.title}</div>
      {blocked ? (
        <div className="badge blocked-by" title="Waiting for these stories to be done">
          Blocked by {story.blocked_by_stories.join(", ")}
        </div>
      ) : null}
      <TaskBar story={story} nowMs={nowMs} />
      <div className="card-line">
        <AcSummary story={story} />
      </div>
      {live.map((a) => (
        <div key={`${a.task}`} className={`assign-line${flashClass(flash.assignments.has(`${a.story}/${a.task}`))}`}>
          <span className="driver">{a.driver}</span>
          <span className="agent">{a.model ?? "agent not seen yet"}</span>
          <span className="muted">{a.planning ? "planning" : a.task}</span>
        </div>
      ))}
      {inactive.map((a) => (
        <div key={`${a.task}`} className="assign-line inactive-line">
          <WarnIcon title="Inactive assignment" />
          <span>
            Inactive: {a.driver} on {a.planning ? "planning" : a.task}
          </span>
        </div>
      ))}
      <div className="card-foot">
        <Tokens total={story.tokens.total} className="muted" />
        {story.open_questions > 0 ? <span className="muted">{story.open_questions} open {story.open_questions === 1 ? "question" : "questions"}</span> : null}
      </div>
    </a>
  );
}

function FilterBar({ project, filters, view }: { project: ProjectExport; filters: Filters; view: string }) {
  const opts = filterOptions(project);
  const set = (patch: Partial<Filters>, extra?: Record<string, string>) => {
    const keep: Record<string, string> = {};
    if (view === "table") keep.view = "table";
    const cur = new URLSearchParams(window.location.hash.split("?")[1] ?? "");
    for (const k of ["sort", "dir"]) {
      const v = cur.get(k);
      if (v) keep[k] = v;
    }
    replaceQuery({ ...keep, ...filtersToQuery({ ...filters, ...patch }), ...extra });
  };
  const select = (label: string, key: "status" | "repo" | "area" | "driver" | "priority", options: { value: string; label: string }[]) => (
    <label className="field">
      <span>{label}</span>
      <select value={filters[key]} onChange={(e) => set({ [key]: e.target.value })}>
        <option value="">Any</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
  const count = activeFilterCount(filters);
  return (
    <div className="filters" role="search">
      <label className="field grow">
        <span>Text</span>
        <input type="search" value={filters.text} placeholder="Story, task or repo" onChange={(e) => set({ text: e.target.value })} />
      </label>
      {select("Status", "status", STORY_STATUSES.map((s) => ({ value: s, label: statusLabel(s) })))}
      {select("Repo", "repo", opts.repos.map((r) => ({ value: r, label: r })))}
      {select("Impacted area", "area", opts.areas.map((r) => ({ value: r, label: r })))}
      {select("Driver", "driver", opts.drivers.map((r) => ({ value: r, label: r })))}
      {select("Priority", "priority", opts.priorities.map((p) => ({ value: String(p), label: `P${p}` })))}
      <label className="check">
        <input type="checkbox" checked={filters.inactive} onChange={(e) => set({ inactive: e.target.checked })} />
        Has an inactive assignment
      </label>
      <label className="check">
        <input type="checkbox" checked={filters.unverified} onChange={(e) => set({ unverified: e.target.checked })} />
        Has unverified ACs
      </label>
      {count > 0 ? (
        <button type="button" className="link-button" onClick={() => replaceQuery(view === "table" ? { view: "table" } : {})}>
          Clear filters
        </button>
      ) : null}
      <div className="seg-toggle" role="group" aria-label="Layout">
        <button type="button" aria-pressed={view !== "table"} onClick={() => set({}, {})} data-testid="view-board">
          Board
        </button>
        <button type="button" aria-pressed={view === "table"} onClick={() => set({}, { view: "table" })} data-testid="view-table">
          Table
        </button>
      </div>
    </div>
  );
}

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: "id", label: "ID" },
  { key: "title", label: "Title" },
  { key: "status", label: "Status" },
  { key: "priority", label: "Priority" },
  { key: "tasks", label: "Tasks" },
  { key: "acs", label: "ACs" },
  { key: "tokens", label: "Tokens" },
  { key: "activity", label: "Last activity" },
];

function StoryTable({ stories, project, query, nowMs }: { stories: StorySummary[]; project: ProjectExport; query: Record<string, string>; nowMs: number }) {
  const sort = (COLUMNS.find((c) => c.key === query.sort)?.key ?? "priority") as SortKey;
  const dir = query.dir === "desc" ? "desc" : "asc";
  const rows = sortStories(stories, sort, dir);
  const click = (key: SortKey) => {
    const nextDir = key === sort && dir === "asc" ? "desc" : "asc";
    replaceQuery({ ...query, sort: key, dir: nextDir });
  };
  return (
    <table className="table" data-testid="backlog-table">
      <thead>
        <tr>
          {COLUMNS.map((c) => (
            <th key={c.key} aria-sort={c.key === sort ? (dir === "asc" ? "ascending" : "descending") : "none"}>
              <button type="button" onClick={() => click(c.key)}>
                {c.label}
                {c.key === sort ? <span className="sort-mark">{dir === "asc" ? " ^" : " v"}</span> : null}
              </button>
            </th>
          ))}
          <th>Assignments</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((s) => {
          const mine = assignmentsOf(project, s.id);
          const closed = s.tasks.filter((t) => t.status === "done" || t.status === "dropped").length;
          return (
            <tr key={s.id} className={s.status === "blocked" ? "dimmed" : ""}>
              <td className="mono"><a href={storyHref(s.id)}>{s.id}</a></td>
              <td><a href={storyHref(s.id)}>{s.title}</a></td>
              <td><StatusPill status={s.status} /></td>
              <td>P{s.priority}</td>
              <td>{closed}/{s.tasks.length} closed</td>
              <td>{s.ac_states.verified}/{s.ac_states.verified + s.ac_states.reported + s.ac_states.none} verified</td>
              <td title={`${s.tokens.total.toLocaleString("en-US")} tokens`}>{formatTokens(s.tokens.total)}</td>
              <td>{s.last_activity ? ago(s.last_activity, nowMs) : <span className="muted">none</span>}</td>
              <td>
                {mine.map((a) => (
                  <div key={a.task} className={isInactiveAt(a, nowMs) ? "inactive-line" : ""}>
                    {isInactiveAt(a, nowMs) ? "inactive: " : ""}{a.driver} ({a.model ?? "no agent yet"}) {a.planning ? "planning" : a.task}
                  </div>
                ))}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function Backlog({ project, query }: { project: ProjectExport; query: Record<string, string> }) {
  const nowMs = useNow();
  const { flash } = useData();
  const filters = filtersFromQuery(query);
  const view = query.view === "table" ? "table" : "board";
  const matching = project.stories.filter((s) => matchesFilters(s, project.assignments, filters, nowMs));
  const columns: BoardColumn[] = filters.status === "cancelled" ? [...BOARD_COLUMNS, "cancelled"] : [...BOARD_COLUMNS];
  return (
    <main className="page wide">
      <FilterBar project={project} filters={filters} view={view} />
      <div className="summary muted">
        {matching.length} of {project.stories.length} stories
      </div>
      {view === "table" ? (
        <StoryTable stories={matching} project={project} query={query} nowMs={nowMs} />
      ) : (
        <div className={`board cols-${columns.length}`}>
          {columns.map((col) => {
            const items = sortStories(
              matching.filter((s) => columnOf(s.status) === col),
              "priority",
              "asc",
            );
            return (
              <section key={col} className="column" data-testid={`backlog-column-${col}`}>
                <h2 className={`col-head st-line-${col}`}>
                  {COLUMN_LABEL[col]}
                  <span className="count">{items.length}</span>
                </h2>
                <div className="cards">
                  {items.map((s) => (
                    <Card key={s.id} story={s} assignments={assignmentsOf(project, s.id)} nowMs={nowMs} flash={flash.project} />
                  ))}
                  {items.length === 0 ? <p className="empty small">No stories</p> : null}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </main>
  );
}
