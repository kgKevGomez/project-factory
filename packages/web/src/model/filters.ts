import type { ExportAssignment, FeatureSummary, ProjectExport, StoryStatus, StorySummary } from "@pf/schema";
import { effectiveTaskStatus, isInactiveAt } from "./time.ts";

export interface Filters {
  text: string;
  status: string;
  repo: string;
  area: string;
  driver: string;
  priority: string;
  /** A Feature id, or `none` for stories that belong to no Feature. */
  feature: string;
  inactive: boolean;
  unverified: boolean;
}

export const NO_FEATURE_FILTER = "none";

export const NO_FILTERS: Filters = { text: "", status: "", repo: "", area: "", driver: "", priority: "", feature: "", inactive: false, unverified: false };

export function filtersFromQuery(query: Record<string, string>): Filters {
  return {
    text: query.text ?? "",
    status: query.status ?? "",
    repo: query.repo ?? "",
    area: query.area ?? "",
    driver: query.driver ?? "",
    priority: query.priority ?? "",
    feature: query.feature ?? "",
    inactive: query.inactive === "1",
    unverified: query.unverified === "1",
  };
}

/** Only non-default values, so links stay short. */
export function filtersToQuery(f: Filters): Record<string, string> {
  const q: Record<string, string> = {};
  if (f.text) q.text = f.text;
  if (f.status) q.status = f.status;
  if (f.repo) q.repo = f.repo;
  if (f.area) q.area = f.area;
  if (f.driver) q.driver = f.driver;
  if (f.priority) q.priority = f.priority;
  if (f.feature) q.feature = f.feature;
  if (f.inactive) q.inactive = "1";
  if (f.unverified) q.unverified = "1";
  return q;
}

export function activeFilterCount(f: Filters): number {
  return Object.keys(filtersToQuery(f)).length;
}

export function assignmentsOf(project: Pick<ProjectExport, "assignments">, storyId: string): ExportAssignment[] {
  return project.assignments.filter((a) => a.story === storyId);
}

export function hasInactiveAssignment(story: StorySummary, assignments: readonly ExportAssignment[], nowMs: number): boolean {
  return (
    assignments.some((a) => a.story === story.id && isInactiveAt(a, nowMs)) ||
    story.tasks.some((t) => effectiveTaskStatus(t, nowMs) === "inactive")
  );
}

export function hasUnverifiedAcs(story: StorySummary): boolean {
  return story.ac_states.none + story.ac_states.reported > 0;
}

/** The Board holds the stories that can be picked up or have been: ready, under way and done. */
export const BOARD_COLUMNS = ["ready", "in_progress", "in_review", "done"] as const;
export type BoardColumn = (typeof BOARD_COLUMNS)[number] | "cancelled";

/** The Backlog holds the stories on their way to being picked up: drafts, ready ones that wait on other work, and ready ones. */
export const BACKLOG_STATUSES = ["draft", "blocked", "ready"] as const;
export type BacklogStatus = (typeof BACKLOG_STATUSES)[number];

export function onBoard(status: StoryStatus): boolean {
  return (BOARD_COLUMNS as readonly string[]).includes(status);
}

export function inBacklog(status: StoryStatus): boolean {
  return (BACKLOG_STATUSES as readonly string[]).includes(status);
}

/** The view that lists a story: the Backlog until it can be picked up, the Board after that. */
export function storyView(project: Pick<ProjectExport, "stories"> | null, id: string): "board" | "backlog" {
  const status = project?.stories.find((s) => s.id === id)?.status;
  return status === "draft" || status === "blocked" ? "backlog" : "board";
}

const notCancelled = (status: StoryStatus): boolean => status !== "cancelled";

/**
 * With no status filter a story must be in `scope` (by default everything but cancelled stories);
 * a status filter names exactly the status wanted, which is how cancelled stories are asked for.
 */
export function matchesFilters(
  story: StorySummary,
  assignments: readonly ExportAssignment[],
  f: Filters,
  nowMs: number,
  scope: (status: StoryStatus) => boolean = notCancelled,
): boolean {
  const mine = assignments.filter((a) => a.story === story.id);
  if (f.status ? story.status !== f.status : !scope(story.status)) return false;
  if (f.text) {
    const needle = f.text.trim().toLowerCase();
    const hay = [story.id, story.title, ...story.repos, ...story.tasks.flatMap((t) => [t.id, t.title])].join("\n").toLowerCase();
    if (!hay.includes(needle)) return false;
  }
  if (f.repo && !story.repos.includes(f.repo) && !story.tasks.some((t) => t.repo === f.repo)) return false;
  if (f.area && !story.tasks.some((t) => t.impacted_areas.includes(f.area))) return false;
  if (f.driver && !mine.some((a) => a.driver === f.driver)) return false;
  if (f.priority && String(story.priority) !== f.priority) return false;
  if (f.feature && (story.feature ?? NO_FEATURE_FILTER) !== f.feature) return false;
  if (f.inactive && !hasInactiveAssignment(story, mine, nowMs)) return false;
  if (f.unverified && !hasUnverifiedAcs(story)) return false;
  return true;
}

export const COLUMN_LABEL: Record<BoardColumn, string> = {
  ready: "Ready",
  in_progress: "In progress",
  in_review: "In review",
  done: "Done",
  cancelled: "Cancelled",
};

export const GROUP_BYS = ["status", "priority", "repo", "driver", "feature"] as const;
export type GroupBy = (typeof GROUP_BYS)[number];

export function groupByFromQuery(value: string | undefined): GroupBy {
  return GROUP_BYS.find((g) => g === value) ?? "status";
}

export interface StoryGroup {
  key: string;
  label: string;
  /** Set when the group is a status column. */
  status?: BoardColumn;
  /** Set when the group is a Feature. */
  feature?: FeatureSummary;
  stories: StorySummary[];
}

export const NO_ASSIGNMENT = "No assignment";
export const NO_REPO = "No repo";
export const NO_FEATURE = "No Feature";

/** A story sits in one group: its first repo, its first assignment's driver. */
export function groupValue(story: StorySummary, assignments: readonly ExportAssignment[], by: Exclude<GroupBy, "status" | "feature">): string {
  switch (by) {
    case "priority": return `P${story.priority}`;
    case "repo": return story.repos[0] ?? NO_REPO;
    case "driver": return assignments.find((a) => a.story === story.id)?.driver ?? NO_ASSIGNMENT;
  }
}

/**
 * Board groups. By status the columns are fixed (cancelled only when `withCancelled`), and a story with another status is in none of them;
 * other groupings list the values that occur.
 * By Feature the groups are the Features that have stories, in `features` order, then "No Feature" (key `none`).
 * Inside a group stories are ordered by priority, then id.
 */
export function groupStories(
  stories: readonly StorySummary[],
  assignments: readonly ExportAssignment[],
  by: GroupBy,
  withCancelled: boolean,
  features: readonly FeatureSummary[] = [],
): StoryGroup[] {
  const ordered = [...stories].sort(byPriority);
  if (by === "status") {
    const cols: BoardColumn[] = withCancelled ? [...BOARD_COLUMNS, "cancelled"] : [...BOARD_COLUMNS];
    return cols.map((c) => ({ key: c, label: COLUMN_LABEL[c], status: c, stories: ordered.filter((s) => s.status === c) }));
  }
  if (by === "feature") {
    const groups: StoryGroup[] = features.map((f) => ({ key: f.id, label: f.title, feature: f, stories: ordered.filter((s) => s.feature === f.id) }));
    groups.push({ key: NO_FEATURE_FILTER, label: NO_FEATURE, stories: ordered.filter((s) => s.feature === null || !features.some((f) => f.id === s.feature)) });
    return groups.filter((g) => g.stories.length > 0);
  }
  const groups = new Map<string, StorySummary[]>();
  for (const s of ordered) {
    const v = groupValue(s, assignments, by);
    const list = groups.get(v);
    if (list) list.push(s);
    else groups.set(v, [s]);
  }
  const last = by === "driver" ? NO_ASSIGNMENT : by === "repo" ? NO_REPO : null;
  const keys = [...groups.keys()].sort((a, b) => {
    if (a === last) return 1;
    if (b === last) return -1;
    return by === "priority" ? Number(a.slice(1)) - Number(b.slice(1)) : a.localeCompare(b);
  });
  return keys.map((k) => ({ key: k, label: k, stories: groups.get(k) ?? [] }));
}

export interface FilterOptions {
  repos: string[];
  areas: string[];
  drivers: string[];
  priorities: number[];
  features: FeatureSummary[];
}

export function filterOptions(project: ProjectExport): FilterOptions {
  const repos = new Set(project.project.repos);
  const areas = new Set(project.project.areas.map((a) => a.name));
  const drivers = new Set<string>();
  const priorities = new Set<number>();
  for (const s of project.stories) {
    priorities.add(s.priority);
    for (const r of s.repos) repos.add(r);
    for (const t of s.tasks) {
      if (t.repo) repos.add(t.repo);
      for (const a of t.impacted_areas) areas.add(a);
    }
  }
  for (const a of project.assignments) drivers.add(a.driver);
  const sort = (s: Set<string>) => [...s].sort();
  return { repos: sort(repos), areas: sort(areas), drivers: sort(drivers), priorities: [...priorities].sort((a, b) => a - b), features: [...project.features] };
}

/** The order of stories everywhere they are listed: priority first, then id. */
export function byPriority(a: StorySummary, b: StorySummary): number {
  return a.priority - b.priority || a.id.localeCompare(b.id);
}

/** How far back the Board shows done stories, so finished work does not pile up on it. */
export const DONE_PERIODS = ["2w", "30d", "3m", "all"] as const;
export type DonePeriod = (typeof DONE_PERIODS)[number];

export const DONE_PERIOD_LABEL: Record<DonePeriod, string> = { "2w": "Last 2 weeks", "30d": "Last 30 days", "3m": "Last 3 months", all: "All time" };
const DONE_PERIOD_DAYS: Record<Exclude<DonePeriod, "all">, number> = { "2w": 14, "30d": 30, "3m": 90 };

export function donePeriodFromQuery(value: string | undefined): DonePeriod {
  return DONE_PERIODS.find((p) => p === value) ?? "2w";
}

/** False only for a done story signed off before the period began. */
export function doneWithin(story: Pick<StorySummary, "status" | "done_at">, period: DonePeriod, nowMs: number): boolean {
  if (story.status !== "done" || period === "all" || story.done_at === null) return true;
  return Date.parse(story.done_at) >= nowMs - DONE_PERIOD_DAYS[period] * 24 * 3600 * 1000;
}
