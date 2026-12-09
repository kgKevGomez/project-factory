import { expect, test } from "bun:test";
import type { StorySummary } from "@pf/schema";
import { filterRecords, kindsPresent, sortRecords, storiesWithQuestions, type DiscoveryRecord } from "./discovery.ts";

const rec = (id: string, date: string, kind: DiscoveryRecord["kind"], title = id): DiscoveryRecord =>
  ({ id, date, kind, title, author: "kevin@acme.com", stakeholders: [{ name: "Ana Ruiz", role: "Finance lead" }], body: "Text about invoices", stories: [] }) as DiscoveryRecord;
const story = (id: string, status: string, priority: number, open_questions: number) => ({ id, status, priority, open_questions }) as unknown as StorySummary;

test("records are newest first and kinds keep a fixed order", () => {
  const rs = [rec("a", "2026-01-01", "decision"), rec("b", "2026-03-01", "interview"), rec("c", "2026-02-01", "workshop")];
  expect(sortRecords(rs).map((r) => r.id)).toEqual(["b", "c", "a"]);
  expect(kindsPresent(rs)).toEqual(["interview", "workshop", "decision"]);
});

test("filter matches title, stakeholders and body, and the kind", () => {
  const rs = [rec("a", "2026-01-01", "decision", "Currency"), rec("b", "2026-03-01", "interview", "Billing")];
  expect(filterRecords(rs, "finance lead", "").length).toBe(2);
  expect(filterRecords(rs, "curr", "").map((r) => r.id)).toEqual(["a"]);
  expect(filterRecords(rs, "", "interview").map((r) => r.id)).toEqual(["b"]);
});

test("open questions: drafts last, done and cancelled left out", () => {
  const ss = [story("d", "draft", 1, 1), story("x", "done", 1, 2), story("r", "ready", 2, 2), story("p", "in_progress", 1, 1), story("n", "ready", 1, 0)];
  expect(storiesWithQuestions(ss).map((s) => s.id)).toEqual(["p", "r", "d"]);
});
