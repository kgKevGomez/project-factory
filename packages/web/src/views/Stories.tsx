import type { ExportAssignment, FeatureSummary, ProjectExport, StorySummary } from "@pf/schema";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useNow } from "../clock.ts";
import { useData } from "../data.ts";
import { Icon } from "../icons.tsx";
import {
  COLUMN_LABEL,
  GROUP_BYS,
  NO_FEATURE,
  NO_FEATURE_FILTER,
  NO_FILTERS,
  activeFilterCount,
  filterOptions,
  filtersFromQuery,
  filtersToQuery,
  groupByFromQuery,
  groupStories,
  matchesFilters,
  sortStories,
  type Filters,
  type GroupBy,
  type SortKey,
  type StoryGroup,
} from "../model/filters.ts";
import { frictionSummary, frictionTotal } from "../model/friction.ts";
import type { ProjectChanges } from "../model/diff.ts";
import { agoShort, formatTokens, isInactiveAt } from "../model/time.ts";
import { usePrefs } from "../prefs.ts";
import { navigate, setQuery, useStoryHref } from "../router.ts";
import { AcSummary, Agent, Avatar, Driver, Empty, Priority, Segmented, StatusDot, StatusPill, StoryId, StoryLink, TaskBar, Tokens, flashClass, statusLabel } from "../ui.tsx";
import "./stories.css";

const STATUSES = ["draft", "ready", "blocked", "in_progress", "in_review", "done", "cancelled"] as const;

type FilterKind = "status" | "repo" | "area" | "driver" | "priority" | "feature";
type FlagKind = "inactive" | "unverified";

const KIND_LABEL: Record<FilterKind, string> = {
  status: "Status",
  repo: "Repo",
  area: "Impacted area",
  driver: "Driver",
  priority: "Priority",
  feature: "Feature",
};
const FLAG_LABEL: Record<FlagKind, string> = {
  inactive: "Has an inactive assignment",
  unverified: "Has unverified acceptance criteria",
};
const GROUP_LABEL: Record<GroupBy, string> = { status: "Status", priority: "Priority", repo: "Repo", driver: "Driver", feature: "Feature" };

function applyFilters(filters: Filters, patch: Partial<Filters>): void {
  const next = filtersToQuery({ ...filters, ...patch });
  const reset: Record<string, string | null> = {};
  for (const k of Object.keys(filtersToQuery({ text: "x", status: "x", repo: "x", area: "x", driver: "x", priority: "x", feature: "x", inactive: true, unverified: true }))) {
    reset[k] = next[k] ?? null;
  }
  setQuery(reset);
}

function valueLabel(kind: FilterKind, value: string, features: readonly FeatureSummary[]): string {
  if (kind === "status") return statusLabel(value as (typeof STATUSES)[number]);
  if (kind === "priority") return `P${value}`;
  if (kind === "feature") return value === NO_FEATURE_FILTER ? NO_FEATURE : (features.find((f) => f.id === value)?.title ?? value);
  return value;
}

// ---- filter menu ----

function FilterMenu({ project, filters }: { project: ProjectExport; filters: Filters }) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<FilterKind | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const opts = useMemo(() => filterOptions(project), [project]);

  const close = (refocus: boolean) => {
    setOpen(false);
    setStep(null);
    if (refocus) trigger.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) close(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>("button")?.focus();
  }, [open, step]);

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const items = [...(menu.current?.querySelectorAll<HTMLElement>("button") ?? [])];
      const at = items.indexOf(document.activeElement as HTMLElement);
      const next = e.key === "ArrowDown" ? (at + 1) % items.length : (at - 1 + items.length) % items.length;
      items[next]?.focus();
    }
  };

  const choices: Record<FilterKind, { value: string; label: string }[]> = {
    status: STATUSES.map((s) => ({ value: s, label: statusLabel(s) })),
    repo: opts.repos.map((r) => ({ value: r, label: r })),
    area: opts.areas.map((r) => ({ value: r, label: r })),
    driver: opts.drivers.map((r) => ({ value: r, label: r })),
    priority: opts.priorities.map((p) => ({ value: String(p), label: `P${p}` })),
    feature: [...opts.features.map((f) => ({ value: f.id, label: f.title })), { value: NO_FEATURE_FILTER, label: NO_FEATURE }],
  };

  return (
    <div className="menu-root" ref={root}>
      <button
        ref={trigger}
        type="button"
        className="btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => (open ? close(false) : setOpen(true))}
        data-testid="filter-button"
      >
        <Icon name="filter" size={14} />
        Filter
      </button>
      {open ? (
        <div className="menu" id={menuId} role="menu" ref={menu} onKeyDown={onKey} data-testid="filter-menu">
          {step === null ? (
            <>
              {(Object.keys(KIND_LABEL) as FilterKind[]).map((k) => (
                <button key={k} type="button" role="menuitem" className="menu-item" onClick={() => setStep(k)}>
                  <span className="grow">{KIND_LABEL[k]}</span>
                  {filters[k] ? <span className="muted xs truncate">{valueLabel(k, filters[k], project.features)}</span> : null}
                </button>
              ))}
              <div className="menu-sep" role="separator" />
              {(Object.keys(FLAG_LABEL) as FlagKind[]).map((k) => (
                <button
                  key={k}
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={filters[k]}
                  className="menu-item"
                  onClick={() => {
                    applyFilters(filters, { [k]: !filters[k] });
                    close(true);
                  }}
                >
                  <span className="grow">{FLAG_LABEL[k]}</span>
                  {filters[k] ? <Icon name="check" size={14} /> : null}
                </button>
              ))}
            </>
          ) : (
            <>
              <button type="button" role="menuitem" className="menu-item menu-back" onClick={() => setStep(null)}>
                <span className="muted">Back</span>
                <span className="medium">{KIND_LABEL[step]}</span>
              </button>
              <div className="menu-sep" role="separator" />
              {choices[step].length === 0 ? <p className="menu-empty muted small">Nothing to pick from yet.</p> : null}
              {choices[step].map((c) => (
                <button
                  key={c.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={filters[step] === c.value}
                  className="menu-item"
                  onClick={() => {
                    applyFilters(filters, { [step]: filters[step] === c.value ? "" : c.value });
                    close(true);
                  }}
                >
                  <span className="grow truncate">{c.label}</span>
                  {filters[step] === c.value ? <Icon name="check" size={14} /> : null}
                </button>
              ))}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

// ---- toolbar ----

function Toolbar({
  project,
  filters,
  shown,
  view,
  group,
}: {
  project: ProjectExport;
  filters: Filters;
  shown: number;
  view: "board" | "table";
  group: GroupBy;
}) {
  const chips: { key: string; text: string; clear: Partial<Filters> }[] = [];
  for (const k of Object.keys(KIND_LABEL) as FilterKind[]) {
    if (filters[k]) chips.push({ key: k, text: `${KIND_LABEL[k]}: ${valueLabel(k, filters[k], project.features)}`, clear: { [k]: "" } });
  }
  for (const k of Object.keys(FLAG_LABEL) as FlagKind[]) {
    if (filters[k]) chips.push({ key: k, text: FLAG_LABEL[k], clear: { [k]: false } });
  }
  const count = activeFilterCount(filters);
  return (
    <div className="stories-toolbar" role="search">
      <label className="search">
        <Icon name="search" size={14} />
        <input
          type="search"
          className="input"
          value={filters.text}
          placeholder="Search stories, tasks, repos"
          aria-label="Search stories"
          onChange={(e) => applyFilters(filters, { text: e.target.value })}
          data-testid="stories-search"
        />
      </label>
      <FilterMenu project={project} filters={filters} />
      {chips.map((c) => (
        <span key={c.key} className="chip filter-chip" data-testid={`filter-chip-${c.key}`}>
          {c.text}
          <button type="button" aria-label={`Remove filter ${c.text}`} onClick={() => applyFilters(filters, c.clear)}>
            <Icon name="close" size={12} />
          </button>
        </span>
      ))}
      {count > 0 ? (
        <button type="button" className="link-btn small" onClick={() => applyFilters(filters, { ...NO_FILTERS })} data-testid="clear-filters">
          Clear
        </button>
      ) : null}
      <span className="muted small nowrap num" data-testid="stories-count">
        {shown} of {project.stories.length} stories
      </span>
      <div className="push row">
        {view === "board" ? (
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
        ) : null}
        <Segmented
          label="Layout"
          value={view}
          onChange={(v) => setQuery({ view: v === "board" ? null : v })}
          options={[
            { value: "board", label: "Board" },
            { value: "table", label: "Table" },
          ]}
        />
      </div>
    </div>
  );
}

// ---- board ----

function closedTasks(story: StorySummary): number {
  return story.tasks.filter((t) => t.status === "done" || t.status === "dropped").length;
}

function StoryCard({
  story,
  featureTitle,
  assignments,
  nowMs,
  flash,
}: {
  story: StorySummary;
  featureTitle: string | null;
  assignments: ExportAssignment[];
  nowMs: number;
  flash: ProjectChanges;
}) {
  const live = assignments.filter((a) => !isInactiveAt(a, nowMs));
  const inactive = assignments.filter((a) => isInactiveAt(a, nowMs));
  return (
    <StoryLink id={story.id} className={`card story-card${flashClass(flash.stories.has(story.id))}`} testId={`story-card-${story.id}`}>
      <div className="row between">
        <StoryId id={story.id} />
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
              {closedTasks(story)} of {story.tasks.length} {story.tasks.length === 1 ? "task" : "tasks"} closed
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
      {story.blocked_by_stories.length > 0 ? (
        <div className="col gap-1">
          {story.blocked_by_stories.map((id) => (
            <span key={id} className="blocked-by xs">
              Blocked by {id}
            </span>
          ))}
        </div>
      ) : null}
      {story.open_questions > 0 ? (
        <span className="muted xs">
          {story.open_questions} open {story.open_questions === 1 ? "question" : "questions"}
        </span>
      ) : null}
      {story.tokens.total > 0 || story.last_activity ? (
        <div className="card-foot xs muted">
          <span className="foot-left truncate">{story.tokens.total > 0 ? <Tokens total={story.tokens.total} /> : null}</span>
          {story.last_activity ? <span className="nowrap">{agoShort(story.last_activity, nowMs)}</span> : null}
        </div>
      ) : null}
    </StoryLink>
  );
}

function Board({
  groups,
  project,
  nowMs,
  flash,
  viewAs,
}: {
  groups: StoryGroup[];
  project: ProjectExport;
  nowMs: number;
  flash: ProjectChanges;
  viewAs: string | null;
}) {
  const heldByMe = (s: StorySummary) => viewAs !== null && project.assignments.some((a) => a.story === s.id && a.driver === viewAs);
  return (
    <div className="board-scroll">
      <div className="board" style={{ gridTemplateColumns: `repeat(${Math.max(groups.length, 1)}, minmax(152px, 320px))` }}>
        {groups.map((g) => {
          const mine = g.stories.filter(heldByMe);
          const items = mine.length > 0 ? [...mine, ...g.stories.filter((s) => !heldByMe(s))] : g.stories;
          return (
            <section key={g.key} className="column" data-testid={`backlog-column-${g.key}`} aria-label={g.label}>
              <h3 className={`column-head${g.feature || g.key === NO_FEATURE_FILTER ? " two-line" : ""}`}>
                {g.status ? <StatusDot status={g.status} /> : null}
                <span className="head-main">
                  <span className="truncate">{g.label}</span>
                  {g.feature?.target_date ? <span className="column-date muted xs truncate">Target {g.feature.target_date}</span> : null}
                </span>
                <span className="count">{items.length}</span>
              </h3>
              <div className="column-cards">
                {items.map((s) => (
                  <StoryCard
                    key={s.id}
                    story={s}
                    featureTitle={g.feature ? null : (project.features.find((f) => f.id === s.feature)?.title ?? null)}
                    assignments={project.assignments.filter((a) => a.story === s.id)}
                    nowMs={nowMs}
                    flash={flash}
                  />
                ))}
                {items.length === 0 ? <p className="column-empty muted small">No stories</p> : null}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

// ---- table ----

const COLUMNS: { key: SortKey | null; label: string; num?: boolean }[] = [
  { key: "title", label: "Story" },
  { key: "status", label: "Status" },
  { key: "priority", label: "Priority" },
  { key: "tasks", label: "Tasks" },
  { key: "acs", label: "ACs" },
  { key: null, label: "Drivers" },
  { key: "tokens", label: "Tokens", num: true },
  { key: "sessions", label: "Sessions", num: true },
  { key: "friction", label: "Friction", num: true },
  { key: "activity", label: "Activity" },
];

function AcCount({ states }: { states: StorySummary["ac_states"] }) {
  const total = states.verified + states.reported + states.none;
  if (total === 0) return null;
  const dots = [...Array<string>(states.verified).fill("ac-verified"), ...Array<string>(states.reported).fill("ac-reported"), ...Array<string>(states.none).fill("ac-none")];
  return (
    <span className="ac-summary" title={`${states.verified} of ${total} verified, ${states.reported} reported, ${states.none} with no evidence`}>
      <span className="ac-dots">{dots.map((d, i) => <i key={i} className={d} />)}</span>
      {states.verified}/{total}
    </span>
  );
}

function StoryTable({ stories, project, query, nowMs }: { stories: StorySummary[]; project: ProjectExport; query: Record<string, string>; nowMs: number }) {
  const storyHref = useStoryHref();
  const sort: SortKey = COLUMNS.find((c) => c.key !== null && c.key === query.sort)?.key ?? "priority";
  const dir = query.dir === "desc" ? "desc" : "asc";
  const rows = sortStories(stories, sort, dir);
  const click = (key: SortKey) => setQuery({ sort: key, dir: key === sort && dir === "asc" ? "desc" : "asc" });
  return (
    <div className="table-wrap">
      <table className="table middle stories-table" data-testid="stories-table">
        <thead>
          <tr>
            {COLUMNS.map((c) => (
              <th key={c.label} className={c.num ? "num" : undefined} aria-sort={c.key !== null && c.key === sort ? (dir === "asc" ? "ascending" : "descending") : undefined}>
                {c.key === null ? (
                  c.label
                ) : (
                  <button type="button" onClick={() => click(c.key as SortKey)}>
                    {c.label}
                    {c.key === sort ? <span aria-hidden="true">{dir === "asc" ? "↑" : "↓"}</span> : null}
                  </button>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => {
            const feature = project.features.find((f) => f.id === s.feature)?.title ?? "";
            const drivers = [...new Set(project.assignments.filter((a) => a.story === s.id).map((a) => a.driver))];
            const friction = frictionTotal(s.friction);
            return (
              <tr
                key={s.id}
                className="clickable"
                data-testid={`story-row-${s.id}`}
                onClick={(e) => {
                  if (!(e.target as HTMLElement).closest("a")) navigate(storyHref(s.id));
                }}
              >
                <td className="title-cell">
                  <div className="story-cell">
                    <StoryLink id={s.id} className="row-title" title={s.title}>{s.title}</StoryLink>
                    <div className="story-sub muted xs">
                      <StoryId id={s.id} />
                      {feature ? <span aria-hidden="true">·</span> : null}
                      {feature ? <span className="truncate" title={feature}>{feature}</span> : null}
                    </div>
                  </div>
                </td>
                <td>
                  <StatusPill status={s.status} />
                  {s.blocked_by_stories.length > 0 ? <div className="blocked-by xs">by {s.blocked_by_stories.join(", ")}</div> : null}
                </td>
                <td><Priority value={s.priority} /></td>
                <td>
                  <div className="row tasks-cell">
                    <div className="tasks-bar"><TaskBar tasks={s.tasks} nowMs={nowMs} thin /></div>
                    <span className="muted small num nowrap">{closedTasks(s)}/{s.tasks.length}</span>
                  </div>
                </td>
                <td><AcCount states={s.ac_states} /></td>
                <td>
                  {drivers.length > 0 ? (
                    <span className="avatars">
                      {drivers.map((d) => <Avatar key={d} name={d} />)}
                    </span>
                  ) : null}
                </td>
                <td className={`num${s.tokens.total === 0 ? " muted" : ""}`} title={`${s.tokens.total.toLocaleString("en-US")} tokens`}>{formatTokens(s.tokens.total)}</td>
                <td className="num">{s.session_count}</td>
                <td className={`num${friction === 0 ? " muted" : ""}`} title={frictionSummary(s.friction) || "No friction"}>{friction}</td>
                <td className="muted small nowrap">{s.last_activity ? agoShort(s.last_activity, nowMs) : null}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---- view ----

export function Stories({ project, query }: { project: ProjectExport; query: Record<string, string> }) {
  const nowMs = useNow();
  const { flash } = useData();
  const { viewAs } = usePrefs();
  const filters = filtersFromQuery(query);
  const view = query.view === "table" ? "table" : "board";
  const group = groupByFromQuery(query.group);
  const matching = project.stories.filter((s) => matchesFilters(s, project.assignments, filters, nowMs));
  const groups = groupStories(matching, project.assignments, group, filters.status === "cancelled", project.features);
  return (
    <div className="page wide stories">
      <Toolbar project={project} filters={filters} shown={matching.length} view={view} group={group} />
      {project.stories.length === 0 ? (
        <Empty>This project has no stories yet. They appear here as soon as the first one is written.</Empty>
      ) : matching.length === 0 ? (
        <div className="empty-block" data-testid="stories-empty">
          <Empty>No stories match these filters.</Empty>
          <button type="button" className="btn" onClick={() => applyFilters(filters, { ...NO_FILTERS })}>
            Clear filters
          </button>
        </div>
      ) : view === "table" ? (
        <StoryTable stories={matching} project={project} query={query} nowMs={nowMs} />
      ) : (
        <Board groups={groups} project={project} nowMs={nowMs} flash={flash.project} viewAs={viewAs} />
      )}
    </div>
  );
}
