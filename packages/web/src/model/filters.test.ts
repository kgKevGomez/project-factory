import { expect, test } from "bun:test";
import { frictionTotal } from "./friction.ts";
import { buildSample } from "../sample/index.ts";
import { NO_FILTERS, columnOf, groupByFromQuery, groupStories, filterOptions, filtersFromQuery, filtersToQuery, matchesFilters, sortStories, type Filters } from "./filters.ts";

const AT = new Date("2026-12-09T12:00:00Z");
const NOW = AT.getTime();
const { project } = buildSample(AT);

function ids(f: Partial<Filters>, now = NOW): string[] {
  return project.stories.filter((s) => matchesFilters(s, project.assignments, { ...NO_FILTERS, ...f }, now)).map((s) => s.id).sort();
}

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

test("every status is its own column, blocked included", () => {
  expect(columnOf("blocked")).toBe("blocked");
  expect(columnOf("in_progress")).toBe("in_progress");
});

test("status groups are the six fixed columns, cancelled only when asked", () => {
  const live = project.stories.filter((s) => s.status !== "cancelled");
  const groups = groupStories(live, project.assignments, "status", false);
  expect(groups.map((g) => g.key)).toEqual(["draft", "ready", "blocked", "in_progress", "in_review", "done"]);
  expect(groups.find((g) => g.key === "blocked")?.stories.map((s) => s.id).sort()).toEqual(["s-4d04", "s-fa0f"]);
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

test("sorting is by key and direction, ties by priority then id", () => {
  expect(sortStories(project.stories, "priority", "asc").map((s) => s.id).slice(0, 2)).toEqual(["s-5e05", "s-3c03"]);
  expect(sortStories(project.stories, "priority", "desc")[0]?.id).toBe("s-ca0a");
  expect(sortStories(project.stories, "tokens", "desc")[0]?.id).toBe("s-5e05");
  expect(sortStories(project.stories, "title", "asc")[0]?.title).toBe("Audit log for invoice edits");
});

test("sorting by sessions and friction uses the story's counters", () => {
  const bySessions = sortStories(project.stories, "sessions", "desc");
  expect(bySessions[0]?.session_count).toBe(Math.max(...project.stories.map((s) => s.session_count)));
  const byFriction = sortStories(project.stories, "friction", "desc");
  expect(frictionTotal(byFriction[0]!.friction)).toBe(Math.max(...project.stories.map((s) => frictionTotal(s.friction))));
  expect(frictionTotal({ human_turns: 1, interruptions: 2, tool_errors: 3, permission_denials: 4, compactions: 5, fail_loops: 6 })).toBe(21);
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
