import type { FeatureSummary, ProjectExport, StoryStatus } from "@pf/schema";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Icon } from "../icons.tsx";
import { NO_FEATURE, NO_FEATURE_FILTER, NO_FILTERS, activeFilterCount, filterOptions, filtersToQuery, type Filters } from "../model/filters.ts";
import { setQuery } from "../router.ts";
import { statusLabel } from "../ui.tsx";
import "./story-filters.css";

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

export function applyFilters(filters: Filters, patch: Partial<Filters>): void {
  const next = filtersToQuery({ ...filters, ...patch });
  const reset: Record<string, string | null> = {};
  for (const k of Object.keys(filtersToQuery({ text: "x", status: "x", repo: "x", area: "x", driver: "x", priority: "x", feature: "x", inactive: true, unverified: true }))) {
    reset[k] = next[k] ?? null;
  }
  setQuery(reset);
}

function valueLabel(kind: FilterKind, value: string, features: readonly FeatureSummary[]): string {
  if (kind === "status") return statusLabel(value as StoryStatus);
  if (kind === "priority") return `P${value}`;
  if (kind === "feature") return value === NO_FEATURE_FILTER ? NO_FEATURE : (features.find((f) => f.id === value)?.title ?? value);
  return value;
}

// ---- filter menu ----

function FilterMenu({ project, filters, statuses }: { project: ProjectExport; filters: Filters; statuses: readonly StoryStatus[] }) {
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
    status: statuses.map((s) => ({ value: s, label: statusLabel(s) })),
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
              {(Object.keys(KIND_LABEL) as FilterKind[]).filter((k) => k !== "status" || statuses.length > 0).map((k) => (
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

/**
 * The one row above a list of stories: search, the Filter menu, the filters in use, and how many stories are shown.
 * `statuses` are the ones the Status filter offers (none: no Status filter); `children` sit at the right end.
 */
export function StoryFilters({
  project,
  filters,
  shown,
  total,
  statuses,
  children,
}: {
  project: ProjectExport;
  filters: Filters;
  shown: number;
  total: number;
  statuses: readonly StoryStatus[];
  children?: ReactNode;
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
    <div className="story-filters" role="search">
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
      <FilterMenu project={project} filters={filters} statuses={statuses} />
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
        {shown} of {total} {total === 1 ? "story" : "stories"}
      </span>
      {children ? <div className="push row">{children}</div> : null}
    </div>
  );
}

/** Shown instead of the list when the filters leave nothing. */
export function NoMatch({ filters }: { filters: Filters }) {
  return (
    <div className="empty-block" data-testid="stories-empty">
      <p className="empty">No stories match these filters.</p>
      <button type="button" className="btn" onClick={() => applyFilters(filters, { ...NO_FILTERS })}>
        Clear filters
      </button>
    </div>
  );
}
