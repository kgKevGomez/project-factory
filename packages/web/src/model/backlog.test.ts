import { expect, test } from "bun:test";
import type { StorySummary } from "@pf/schema";
import { buildSample } from "../sample/index.ts";
import { backlogSections, pickUpPrompt, workAhead } from "./backlog.ts";
import { inBacklog } from "./filters.ts";

const { project } = buildSample(new Date("2026-12-09T12:00:00Z"));
const byId = new Map(project.stories.map((s) => [s.id, s]));
const story = (id: string): StorySummary => {
  const s = byId.get(id);
  if (!s) throw new Error(`the sample has no story ${id}`);
  return s;
};
const ids = (steps: readonly StorySummary[][]) => steps.map((step) => step.map((s) => s.id));

test("work ahead lists every unfinished story a story waits on, as steps, first to finish first", () => {
  expect(ids(workAhead(story("s-4d04"), byId))).toEqual([["s-5e05"]]);
  // s-fa0f waits on s-4d04 (itself behind s-5e05) and on s-8d08: the two nothing holds back are step one, by priority.
  expect(ids(workAhead(story("s-fa0f"), byId))).toEqual([["s-5e05", "s-8d08"], ["s-4d04"]]);
  expect(workAhead(story("s-3c03"), byId)).toEqual([]);
  // Done stories a story depends on are not ahead of it.
  expect(workAhead(story("s-5e05"), byId)).toEqual([]);
});

test("work ahead survives a dependency cycle and a dependency on a missing story", () => {
  const loop = new Map<string, StorySummary>([
    ["s-000a", { ...story("s-4d04"), id: "s-000a", blocked_by_stories: ["s-000b", "s-gone"] }],
    ["s-000b", { ...story("s-4d04"), id: "s-000b", blocked_by_stories: ["s-000a"] }],
  ]);
  expect(ids(workAhead(loop.get("s-000a") as StorySummary, loop))).toEqual([["s-000b"]]);
});

test("the Backlog sections order stories by how close they are to being picked up", () => {
  const shown = project.stories.filter((s) => inBacklog(s.status));
  const sections = backlogSections(shown, project.stories);
  expect(sections.draft.map((r) => r.story.id)).toEqual(["s-d001"]);
  expect(sections.draft[0]?.unmet).toEqual(["At least one acceptance criterion"]);
  expect(sections.blocked.map((r) => r.story.id)).toEqual(["s-4d04", "s-fa0f"]);
  expect(sections.ready.map((r) => r.story.id)).toEqual(["s-3c03"]);
  expect(sections.ready[0]?.unmet).toEqual([]);

  const met = { ...story("s-d001"), id: "s-d002", priority: 9, definition_of_ready: [{ label: "At least one acceptance criterion", passed: true }] };
  expect(backlogSections([...shown, met], project.stories).draft.map((r) => r.story.id)).toEqual(["s-d002", "s-d001"]);
});

test("work ahead is found even when a filter hides it", () => {
  const sections = backlogSections([story("s-fa0f")], project.stories);
  expect(ids(sections.blocked[0]?.ahead ?? [])).toEqual([["s-5e05", "s-8d08"], ["s-4d04"]]);
});

test("the line for the agent names the first task that is ready to start, or the story when it has no tasks", () => {
  const ready = story("s-3c03");
  const first = ready.tasks.find((t) => t.ready_to_start);
  expect(pickUpPrompt(ready)).toBe(`Work on task s-3c03/${first?.id}.`);
  expect(pickUpPrompt({ id: "s-0001", tasks: [] })).toBe("Work on story s-0001.");
  expect(pickUpPrompt({ id: "s-0001", tasks: ready.tasks.map((t) => ({ ...t, ready_to_start: false })) })).toBeNull();
});
