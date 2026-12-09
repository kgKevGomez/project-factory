import { expect, test } from "bun:test";
import type { ProjectExport } from "@pf/schema";
import { buildSample } from "../sample/index.ts";
import { attentionItems, awaitsSignoff, driversOf, liveAssignments, readyTasks } from "./attention.ts";

const NOW = new Date("2026-12-09T12:00:00Z");
const sample = (): ProjectExport => structuredClone(buildSample(NOW).project);
const story = (p: ProjectExport, id: string) => {
  const s = p.stories.find((x) => x.id === id);
  if (!s) throw new Error(`no story ${id}`);
  return s;
};

test("the sample is ranked: inactive assignment, expiry, reviews, unverified criteria, questions, warnings", () => {
  const items = attentionItems(sample(), NOW.getTime());
  expect(items.map((i) => i.key)).toEqual([
    "inactive:s-6f06/t3",
    "expiring:s-3c03/_plan",
    "review:s-6f06/t2",
    "review:s-8d08/t1",
    "unverified:s-5e05",
    "unverified:s-6f06",
    "unverified:s-8d08",
    "questions:s-5e05",
    "questions:s-4d04",
    'warning:stories/s-6f06-email-reminders/tasks/t3.md:Unknown impacted area "emails"',
  ]);
  const inactive = items[0];
  expect(inactive?.action).toEqual({ by: "agent", text: "Take over task s-6f06/t3 and continue it. I am the driver and I ask for this take over." });
  expect(inactive?.driver).toBe("ana@acme.com");
  expect(inactive?.tone).toBe("danger");
  expect(items[2]?.link?.label).toBe("acme/web#19");
  expect(items[2]?.title).toBe("Pull requests waiting for review");
});

test("a planning assignment has no task, and no line for an agent once it is inactive", () => {
  const expiring = attentionItems(sample(), NOW.getTime()).find((i) => i.key === "expiring:s-3c03/_plan");
  expect(expiring?.task).toBeNull();
  const inactive = attentionItems(sample(), NOW.getTime() + 30 * 60_000).find((i) => i.key === "inactive:s-3c03/_plan");
  expect(inactive?.kind).toBe("inactive");
  expect(inactive?.action).toBeNull();
});

test("an assignment close to its expiry is flagged without a line to copy, and becomes inactive after it", () => {
  const p = sample();
  const live = p.assignments.find((a) => a.story === "s-5e05" && a.task === "t2");
  if (!live) throw new Error("no live assignment in the sample");
  expect(attentionItems(p, NOW.getTime()).some((i) => i.key === "expiring:s-5e05/t2")).toBe(false);
  live.expires_at = new Date(NOW.getTime() + 10 * 60_000).toISOString();
  const soon = attentionItems(p, NOW.getTime()).find((i) => i.key === "expiring:s-5e05/t2");
  expect(soon?.action).toBeNull();
  const later = attentionItems(p, NOW.getTime() + 30 * 60_000);
  expect(later.some((i) => i.key === "expiring:s-5e05/t2")).toBe(false);
  expect(later.some((i) => i.key === "inactive:s-5e05/t2")).toBe(true);
});

test("a story with closed tasks and verified criteria waits for sign-off only", () => {
  const p = sample();
  const s = story(p, "s-8d08");
  expect(awaitsSignoff(s)).toBe(false);
  for (const t of s.tasks) t.status = "done";
  s.ac_states = { none: 0, reported: 0, verified: 2 };
  expect(awaitsSignoff(s)).toBe(true);
  const item = attentionItems(p, NOW.getTime()).find((i) => i.kind === "signoff");
  expect(item?.action).toEqual({ by: "driver", text: "pf story signoff s-8d08" });
});

test("an error in the project factory ranks right after inactive assignments", () => {
  const p = sample();
  p.problems.push({ path: "stories/s-9z99.md", message: "unknown dependency s-0000", severity: "error" });
  const kinds = attentionItems(p, NOW.getTime()).map((i) => i.kind);
  expect(kinds.indexOf("error")).toBe(1);
  expect(kinds.at(-1)).toBe("warning");
});

test("draft, done and cancelled stories are not flagged for open questions", () => {
  const p = sample();
  expect(story(p, "s-d001").open_questions).toBeGreaterThan(0);
  story(p, "s-7a07").open_questions = 2;
  const keys = attentionItems(p, NOW.getTime()).map((i) => i.key);
  expect(keys).not.toContain("questions:s-d001");
  expect(keys).not.toContain("questions:s-7a07");
});

test("ready tasks come by story priority and say what they unblock", () => {
  const ready = readyTasks(sample());
  expect(ready.map((r) => `${r.story.id}/${r.task.id}`)).toEqual(["s-3c03/t1", "s-6f06/t4"]);
  expect(ready[0]?.unblocks).toEqual(["t2"]);
  expect(ready[1]?.unblocks).toEqual([]);
});

test("live assignments exclude inactive ones and put the first to expire on top", () => {
  expect(liveAssignments(sample(), NOW.getTime()).map((a) => `${a.story}/${a.task}`)).toEqual(["s-3c03/_plan", "s-5e05/t2"]);
});

test("drivers are everyone with an assignment or a session", () => {
  expect(driversOf(sample())).toEqual(["ana@acme.com", "kevin@acme.com", "li@acme.com"]);
});
