import type { ExportAssignment, ProjectExport, StoryStatus, StorySummary } from "@pf/schema";
import { effectiveTaskStatus, isInactiveAt } from "./time.ts";

export interface Filters {
  text: string;
  status: string;
  repo: string;
  area: string;
  driver: string;
  priority: string;
  inactive: boolean;
  unverified: boolean;
}

export const NO_FILTERS: Filters = { text: "", status: "", repo: "", area: "", driver: "", priority: "", inactive: false, unverified: false };

export function filtersFromQuery(query: Record<string, string>): Filters {
  return {
    text: query.text ?? "",
    status: query.status ?? "",
    repo: query.repo ?? "",
    area: query.area ?? "",
    driver: query.driver ?? "",
    priority: query.priority ?? "",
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

/** Cancelled stories are hidden unless the status filter asks for them. */
export function matchesFilters(
  story: StorySummary,
  assignments: readonly ExportAssignment[],
  f: Filters,
  nowMs: number,
): boolean {
  const mine = assignments.filter((a) => a.story === story.id);
  if (f.status ? story.status !== f.status : story.status === "cancelled") return false;
  if (f.text) {
    const needle = f.text.trim().toLowerCase();
    const hay = [story.id, story.title, ...story.repos, ...story.tasks.flatMap((t) => [t.id, t.title])].join("\n").toLowerCase();
    if (!hay.includes(needle)) return false;
  }
  if (f.repo && !story.repos.includes(f.repo) && !story.tasks.some((t) => t.repo === f.repo)) return false;
  if (f.area && !story.tasks.some((t) => t.impacted_areas.includes(f.area))) return false;
  if (f.driver && !mine.some((a) => a.driver === f.driver)) return false;
  if (f.priority && String(story.priority) !== f.priority) return false;
  if (f.inactive && !hasInactiveAssignment(story, mine, nowMs)) return false;
  if (f.unverified && !hasUnverifiedAcs(story)) return false;
  return true;
}

export const BOARD_COLUMNS = ["draft", "ready", "in_progress", "in_review", "done"] as const;
export type BoardColumn = (typeof BOARD_COLUMNS)[number] | "cancelled";

/** Blocked stories sit in Ready. */
export function columnOf(status: StoryStatus): BoardColumn {
  return status === "blocked" ? "ready" : status;
}

export interface FilterOptions {
  repos: string[];
  areas: string[];
  drivers: string[];
  priorities: number[];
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
  return { repos: sort(repos), areas: sort(areas), drivers: sort(drivers), priorities: [...priorities].sort((a, b) => a - b) };
}

export type SortKey = "id" | "title" | "status" | "priority" | "tasks" | "acs" | "tokens" | "activity";

export function sortStories(stories: StorySummary[], key: SortKey, dir: "asc" | "desc"): StorySummary[] {
  const value = (s: StorySummary): string | number => {
    switch (key) {
      case "id": return s.id;
      case "title": return s.title.toLowerCase();
      case "status": return s.status;
      case "priority": return s.priority;
      case "tasks": return s.tasks.length === 0 ? 0 : s.tasks.filter((t) => t.status === "done" || t.status === "dropped").length / s.tasks.length;
      case "acs": return s.ac_states.verified;
      case "tokens": return s.tokens.total;
      case "activity": return s.last_activity ?? "";
    }
  };
  const sign = dir === "asc" ? 1 : -1;
  return [...stories].sort((a, b) => {
    const va = value(a);
    const vb = value(b);
    const c = va < vb ? -1 : va > vb ? 1 : 0;
    return c !== 0 ? c * sign : a.priority - b.priority || a.id.localeCompare(b.id);
  });
}
