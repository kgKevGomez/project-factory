import { expect, test } from "bun:test";
import { buildSample } from "../sample/index.ts";
import { NO_FILTERS, byPriority, doneWithin, donePeriodFromQuery, groupByFromQuery, groupStories, filterOptions, filtersFromQuery, filtersToQuery, inBacklog, matchesFilters, onBoard, storyView, type Filters } from "./filters.ts";

const AT = new Date("2026-12-09T12:00:00Z");
const NOW = AT.getTime();
const { project } = buildSample(AT);

function ids(f: Partial<Filters>, now = NOW): string[] {
  return project.stories.filter((s) => matchesFilters(s, project.assignments, { ...NO_FILTERS, ...f }, now)).map((s) => s.id).sort();
}

test("the period for done stories leaves out only stories signed off before it began", () => {
  const day = 24 * 3600 * 1000;
  const done = (daysAgo: number) => ({ status: "done" as const, done_at: new Date(NOW - daysAgo * day).toISOString() });
  expect(doneWithin(done(13), "2w", NOW)).toBe(true);
  expect(doneWithin(done(15), "2w", NOW)).toBe(false);
  expect(doneWithin(done(15), "30d", NOW)).toBe(true);
  expect(doneWithin(done(31), "30d", NOW)).toBe(false);
  expect(doneWithin(done(89), "3m", NOW)).toBe(true);
  expect(doneWithin(done(91), "3m", NOW)).toBe(false);
  expect(doneWithin(done(4000), "all", NOW)).toBe(true);
  // Work that is not done is never left out, whatever its dates.
  expect(doneWithin({ status: "in_review", done_at: null }, "2w", NOW)).toBe(true);
  expect(donePeriodFromQuery(undefined)).toBe("2w");
  expect(donePeriodFromQuery("3m")).toBe("3m");
  expect(donePeriodFromQuery("1")).toBe("2w");
  // The sample signs stories off 2 and 12 days ago: both are within two weeks.
  expect(project.stories.filter((s) => s.status === "done").every((s) => s.done_at !== null && doneWithin(s, "2w", NOW))).toBe(true);
});

test("cancelled stories are hidden unless the status filter asks for them", () => {
  expect(ids({})).not.toContain("s-ca0a");
  expect(ids({}).length).toBe(project.stories.length - 1);
  expect(ids({ status: "cancelled" })).toEqual(["s-ca0a"]);
});

test("status filter matches the story status, blocked included", () => {
  expect(ids({ status: "blocked" })).toEqual(["s-4d04", "s-fa0f"]);
  expect(ids({ status: "draft" })).toEqual(["s-d001"]);
});

test("text matches id, title, task titles and repos, ignoring case", () => {
  expect(ids({ text: "CSV" })).toEqual(["s-4d04", "s-5e05"]);
  expect(ids({ text: "s-5e05" })).toEqual(["s-5e05"]);
  expect(ids({ text: "bounce" })).toEqual(["s-6f06"]);
  expect(ids({ text: "  statement " })).toEqual(["s-8d08"]);
  expect(ids({ text: "no such thing" })).toEqual([]);
});

test("repo and impacted area filters look at stories and their tasks", () => {
  expect(ids({ repo: "web" })).toEqual(["s-3c03", "s-6f06", "s-7a07", "s-8d08", "s-4d04", "s-fa0f"].sort());
  expect(ids({ area: "email" })).toEqual(["s-6f06"]);
  expect(ids({ area: "reporting" })).toEqual(["s-fa0f"]);
});

test("driver filter matches the drivers of the story's assignments", () => {
  expect(ids({ driver: "kevin@acme.com" })).toEqual(["s-5e05"]);
  expect(ids({ driver: "ana@acme.com" })).toEqual(["s-6f06"]);
  expect(ids({ driver: "li@acme.com" })).toEqual(["s-3c03"]);
});

test("priority filter is an exact match", () => {
  expect(ids({ priority: "0" })).toEqual(["s-5e05"]);
  expect(ids({ priority: "2" })).toEqual(["s-4d04", "s-6f06", "s-8d08", "s-d001"].sort());
});

test("the inactive filter follows the browser clock, not the export", () => {
  expect(ids({ inactive: true })).toEqual(["s-6f06"]);
  const later = NOW + 3 * 3600 * 1000;
  expect(ids({ inactive: true }, later).sort()).toEqual(["s-3c03", "s-5e05", "s-6f06"]);
  expect(ids({ inactive: true }, NOW - 24 * 3600 * 1000)).toEqual(["s-6f06"]);
});

test("the unverified filter keeps stories with a criterion that is not verified", () => {
  const got = ids({ unverified: true });
  expect(got).toContain("s-5e05");
  expect(got).toContain("s-3c03");
  expect(got).not.toContain("s-7a07");
  expect(got).not.toContain("s-9c09");
});

test("filters combine", () => {
  expect(ids({ repo: "api", priority: "2", unverified: true })).toEqual(["s-4d04", "s-6f06"]);
});

test("filters survive a query round trip with only non-default values", () => {
  const f: Filters = { ...NO_FILTERS, text: "x y", status: "ready", inactive: true, priority: "1" };
  expect(filtersToQuery(f)).toEqual({ text: "x y", status: "ready", priority: "1", inactive: "1" });
  expect(filtersFromQuery(filtersToQuery(f))).toEqual(f);
  expect(filtersToQuery(NO_FILTERS)).toEqual({});
});

test("the Board holds ready, under way and done stories; the Backlog holds drafts, blocked and ready ones", () => {
  const scoped = (scope: typeof onBoard) => project.stories.filter((s) => matchesFilters(s, project.assignments, NO_FILTERS, NOW, scope)).map((s) => s.status);
  expect(new Set(scoped(onBoard))).toEqual(new Set(["ready", "in_progress", "in_review", "done"]));
  expect(new Set(scoped(inBacklog))).toEqual(new Set(["draft", "blocked", "ready"]));
  expect(project.stories.filter((s) => matchesFilters(s, project.assignments, { ...NO_FILTERS, status: "cancelled" }, NOW, onBoard)).map((s) => s.id)).toEqual(["s-ca0a"]);
  expect(storyView(project, "s-d001")).toBe("backlog");
  expect(storyView(project, "s-4d04")).toBe("backlog");
  expect(storyView(project, "s-5e05")).toBe("board");
  expect(storyView(null, "s-5e05")).toBe("board");
});

test("status groups are the four Board columns, cancelled only when asked", () => {
  const live = project.stories.filter((s) => s.status !== "cancelled");
  const groups = groupStories(live, project.assignments, "status", false);
  expect(groups.map((g) => g.key)).toEqual(["ready", "in_progress", "in_review", "done"]);
  expect(groups.flatMap((g) => g.stories).some((s) => s.status === "draft" || s.status === "blocked")).toBe(false);
  const all = groupStories(project.stories, project.assignments, "status", true);
  expect(all.at(-1)?.key).toBe("cancelled");
  expect(all.at(-1)?.stories.map((s) => s.id)).toEqual(["s-ca0a"]);
});

test("other groupings put each story in exactly one group, unassigned last", () => {
  const byDriver = groupStories(project.stories, project.assignments, "driver", true);
  expect(byDriver.at(-1)?.label).toBe("No assignment");
  expect(byDriver.flatMap((g) => g.stories).length).toBe(project.stories.length);
  expect(new Set(byDriver.flatMap((g) => g.stories.map((s) => s.id))).size).toBe(project.stories.length);
  expect(byDriver.find((g) => g.label === "ana@acme.com")?.stories.map((s) => s.id)).toEqual(["s-6f06"]);
  const byPriority = groupStories(project.stories, project.assignments, "priority", true);
  expect(byPriority.map((g) => g.label)).toEqual(["P0", "P1", "P2", "P3", "P4"]);
  expect(groupStories(project.stories, project.assignments, "repo", true).flatMap((g) => g.stories).length).toBe(project.stories.length);
  expect(groupByFromQuery("nonsense")).toBe("status");
  expect(groupByFromQuery("repo")).toBe("repo");
});

test("filter options come from stories, tasks, areas and assignments", () => {
  const o = filterOptions(project);
  expect(o.drivers).toEqual(["ana@acme.com", "kevin@acme.com", "li@acme.com"]);
  expect(o.repos).toContain("infra");
  expect(o.areas).toContain("reporting");
  expect(o.priorities).toEqual([0, 1, 2, 3, 4]);
});

test("stories are ordered by priority, then id", () => {
  const ordered = [...project.stories].sort(byPriority);
  expect(ordered.map((s) => s.id).slice(0, 2)).toEqual(["s-5e05", "s-3c03"]);
  expect(ordered.at(-1)?.id).toBe("s-ca0a");
});

test("the Feature filter takes a Feature id or none", () => {
  const withFeature = project.stories.filter((s) => s.feature !== null);
  const first = project.features[0];
  if (!first || withFeature.length === 0) throw new Error("the sample has no Feature");
  expect(ids({ feature: first.id })).toEqual(project.stories.filter((s) => s.feature === first.id && s.status !== "cancelled").map((s) => s.id).sort());
  expect(ids({ feature: "none" }).every((id) => project.stories.find((s) => s.id === id)?.feature === null)).toBe(true);
  expect(filtersFromQuery(filtersToQuery({ ...NO_FILTERS, feature: "none" })).feature).toBe("none");
});

test("grouping by Feature lists Features in export order that have stories, then No Feature", () => {
  const groups = groupStories(project.stories, project.assignments, "feature", true, project.features);
  expect(groups.flatMap((g) => g.stories).length).toBe(project.stories.length);
  const keys = groups.map((g) => g.key);
  const order = project.features.map((f) => f.id).filter((id) => keys.includes(id));
  expect(keys.filter((k) => k !== "none")).toEqual(order);
  if (project.stories.some((s) => s.feature === null)) expect(groups.at(-1)).toMatchObject({ key: "none", label: "No Feature" });
  expect(groupByFromQuery("feature")).toBe("feature");
  expect(filterOptions(project).features).toEqual(project.features);
});
