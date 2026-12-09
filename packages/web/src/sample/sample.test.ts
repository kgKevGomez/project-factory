import { expect, test } from "bun:test";
import { DiscoveryExport, ProjectExport, StoryExport, check } from "@pf/schema";
import { buildSample } from "./index.ts";

const AT = new Date("2026-12-09T12:00:00Z");

test("the sample bundle validates against the export schemas", () => {
  const b = buildSample(AT);
  expect(check(ProjectExport, b.project)).toEqual({ ok: true, value: b.project });
  expect(check(DiscoveryExport, b.discovery)).toEqual({ ok: true, value: b.discovery });
  for (const s of Object.values(b.stories)) {
    const r = check(StoryExport, s);
    expect(r.ok ? [] : r.errors).toEqual([]);
  }
  expect(Object.keys(b.stories).sort()).toEqual(b.project.stories.map((s) => s.id).sort());
});

test("the sample covers every story and task status", () => {
  const b = buildSample(AT);
  expect(new Set(b.project.stories.map((s) => s.status))).toEqual(
    new Set(["draft", "ready", "blocked", "in_progress", "in_review", "done", "cancelled"]),
  );
  const tasks = new Set(b.project.stories.flatMap((s) => s.tasks.map((t) => t.status)));
  expect(tasks).toEqual(new Set(["blocked", "open", "assigned", "inactive", "in_review", "done", "dropped"]));
  expect(b.project.stories.some((s) => s.tasks.some((t) => t.overlaps.length > 0 && t.ready_to_start))).toBe(true);
  expect(b.project.assignments.some((a) => a.planning)).toBe(true);
});
