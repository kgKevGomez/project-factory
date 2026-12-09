import { expect, test } from "bun:test";
import type { ProjectExport } from "@pf/schema";
import { buildSample } from "../sample/index.ts";
import { diffProjects, diffStories } from "./diff.ts";

const AT = new Date("2026-12-09T12:00:00Z");
const base = () => structuredClone(buildSample(AT).project);

function story(p: ProjectExport, id: string) {
  const s = p.stories.find((x) => x.id === id);
  if (!s) throw new Error(id);
  return s;
}

test("the first export highlights nothing", () => {
  const c = diffProjects(null, base());
  expect([c.stories.size, c.tasks.size, c.assignments.size]).toEqual([0, 0, 0]);
});

test("identical exports change nothing, even when only generated_at moves", () => {
  const next = base();
  next.generated_at = "2026-12-09T12:00:30Z";
  const c = diffProjects(base(), next);
  expect([c.stories.size, c.tasks.size, c.assignments.size]).toEqual([0, 0, 0]);
});

test("a renewed assignment highlights the assignment but not the task or story", () => {
  const next = base();
  const t = story(next, "s-5e05").tasks.find((x) => x.id === "t2");
  if (!t?.assignment) throw new Error("sample changed");
  t.assignment = { ...t.assignment, expires_at: "2099-01-01T00:00:00Z" };
  const a = next.assignments.find((x) => x.story === "s-5e05" && x.task === "t2");
  if (a) a.expires_at = "2099-01-01T00:00:00Z";
  const c = diffProjects(base(), next);
  expect([...c.assignments]).toEqual(["s-5e05/t2"]);
  expect(c.tasks.size).toBe(0);
  expect(c.stories.size).toBe(0);
});

test("a task status change highlights that task, and a story change only the story", () => {
  const next = base();
  const s = story(next, "s-3c03");
  const t1 = s.tasks[0];
  if (!t1) throw new Error("sample changed");
  t1.status = "in_review";
  const c1 = diffProjects(base(), next);
  expect([...c1.tasks]).toEqual(["s-3c03/t1"]);
  expect(c1.stories.size).toBe(0);

  const next2 = base();
  story(next2, "s-9c09").tokens.total += 10;
  const c2 = diffProjects(base(), next2);
  expect([...c2.stories]).toEqual(["s-9c09"]);
  expect(c2.tasks.size).toBe(0);
});

test("a new story and its tasks are highlighted; a new planning assignment too", () => {
  const prev = base();
  const next = base();
  const added = structuredClone(story(next, "s-3c03"));
  added.id = "s-aaaa";
  next.stories.push(added);
  next.assignments.push({ story: "s-9c09", task: "_plan", planning: true, driver: "li@acme.com", host: "h", model: null, assigned_at: "2026-12-09T11:00:00Z", expires_at: "2026-12-09T13:00:00Z", inactive: false, took_over_from: null, accepted_overlaps: [] });
  const c = diffProjects(prev, next);
  expect([...c.stories]).toEqual(["s-aaaa"]);
  expect([...c.tasks].sort()).toEqual(["s-aaaa/t1", "s-aaaa/t2"]);
  expect([...c.assignments]).toEqual(["s-9c09/_plan"]);
});

test("story files report changed tasks, criteria and sessions", () => {
  const b = structuredClone(buildSample(AT).stories["s-5e05"]);
  if (!b) throw new Error("sample changed");
  const next = structuredClone(b);
  const ac = next.acceptance[2];
  if (!ac) throw new Error("sample changed");
  ac.state = "reported";
  const t = next.tasks[0];
  if (!t) throw new Error("sample changed");
  t.body += "\nmore";
  const first = next.sessions[0];
  if (!first) throw new Error("sample changed");
  first.human_rating = 1;
  const c = diffStories(b, next);
  expect([...c.acs]).toEqual(["ac-3"]);
  expect([...c.tasks]).toEqual(["t1"]);
  expect([...c.sessions]).toEqual([first.record.id]);
  expect(diffStories(undefined, next).acs.size).toBe(0);
});
