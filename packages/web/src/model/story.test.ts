import { expect, test } from "bun:test";
import type { Evidence } from "@pf/schema";
import { checkDetail, newest, splitEvidence } from "./story.ts";

const ev = (id: string, who: "agent" | "ci", at: string) => ({ id, created_at: at, produced_by: { type: who, session: null, who: null } }) as unknown as Evidence;

test("splitEvidence separates agent reports from verified items, newest first", () => {
  const { report, verified } = splitEvidence([ev("a", "agent", "2026-01-01T00:00:00Z"), ev("b", "agent", "2026-01-02T00:00:00Z"), ev("c", "ci", "2026-01-03T00:00:00Z")]);
  expect(report.map((e) => e.id)).toEqual(["b", "a"]);
  expect(verified.map((e) => e.id)).toEqual(["c"]);
  expect(newest([])).toBeNull();
});

test("checkDetail counts closed tasks and sign-off", () => {
  const story = {
    tasks: [{ closed: { at: "", by: "", outcome: "done" }, summary: { prs: [] } }, { closed: null, summary: { prs: [{ state: "merged", merged_sha: null }, { state: "open", merged_sha: null }] } }],
    acceptance: [],
    signoff: null,
  } as never;
  expect(checkDetail("Every task is closed", story)).toBe("1 of 2 closed");
  expect(checkDetail("Every pull request is merged", story)).toBe("1 of 2 merged");
  expect(checkDetail("Signed off by a driver", story)).toBe("not yet");
  expect(checkDetail("Something else", story)).toBeNull();
});
