import { expect, test } from "bun:test";
import type { TaskSummary } from "@pf/schema";
import { EXPIRY_GRACE_MS, assignmentPhase, countdownText, effectiveTaskStatus, formatDuration, isInactiveAt, isStale, formatTokens, agoShort } from "./time.ts";

const EXPIRES = "2026-12-09T12:00:00Z";
const T = Date.parse(EXPIRES);

function task(status: TaskSummary["status"], expires: string | null, readyToStart = false): Pick<TaskSummary, "status" | "assignment" | "ready_to_start"> {
  return {
    status,
    ready_to_start: readyToStart,
    assignment: expires
      ? { story: "s-1111", task: "t1", planning: false, driver: "a@x", host: "h", model: null, assigned_at: "2026-12-09T10:00:00Z", expires_at: expires, inactive: false, took_over_from: null, accepted_overlaps: [] }
      : null,
  };
}

test("an assignment is inactive only after expires_at plus the five-minute grace", () => {
  const a = { expires_at: EXPIRES };
  expect(isInactiveAt(a, T)).toBe(false);
  expect(isInactiveAt(a, T + EXPIRY_GRACE_MS)).toBe(false);
  expect(isInactiveAt(a, T + EXPIRY_GRACE_MS + 1)).toBe(true);
  expect(assignmentPhase(a, T - 1)).toBe("live");
  expect(assignmentPhase(a, T + 1000)).toBe("expiring");
  expect(assignmentPhase(a, T + EXPIRY_GRACE_MS + 1000)).toBe("inactive");
});

test("an assigned task shows as inactive once the browser clock passes the grace", () => {
  expect(effectiveTaskStatus(task("assigned", EXPIRES), T + 60_000)).toBe("assigned");
  expect(effectiveTaskStatus(task("assigned", EXPIRES), T + EXPIRY_GRACE_MS + 1)).toBe("inactive");
  expect(effectiveTaskStatus(task("done", EXPIRES), T + EXPIRY_GRACE_MS + 1)).toBe("done");
  expect(effectiveTaskStatus(task("blocked", null), T + 10 * EXPIRY_GRACE_MS)).toBe("blocked");
});

test("an open task is ready to start, or has no state while its story cannot be worked on", () => {
  expect(effectiveTaskStatus(task("open", null, true), T)).toBe("ready_to_start");
  expect(effectiveTaskStatus(task("open", null, false), T)).toBeNull();
});

test("countdown text follows the clock through live, expiring and inactive", () => {
  const a = { expires_at: EXPIRES };
  expect(countdownText(a, T - (3600 + 125) * 1000)).toBe("expires in 1h 2m");
  expect(countdownText(a, T - 65_000)).toBe("expires in 1m 5s");
  expect(countdownText(a, T - 9_000)).toBe("expires in 9s");
  expect(countdownText(a, T + 60_000)).toBe("expired, inactive in 4m 0s");
  expect(countdownText(a, T + EXPIRY_GRACE_MS + 120_000)).toBe("inactive for 7m 0s");
});

test("formatting helpers", () => {
  expect(formatDuration(-5)).toBe("0s");
  expect(formatDuration(26 * 3600 * 1000)).toBe("1d 2h");
  expect(formatTokens(999)).toBe("999");
  expect(formatTokens(4_700_000)).toBe("4.7M");
  expect(formatTokens(58_000)).toBe("58k");
});

test("data is stale after twenty minutes", () => {
  expect(isStale("2026-12-09T12:00:00Z", Date.parse("2026-12-09T12:20:00Z"))).toBe(false);
  expect(isStale("2026-12-09T12:00:00Z", Date.parse("2026-12-09T12:20:01Z"))).toBe(true);
});

test("the short relative time uses one unit", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");
  expect(agoShort("2026-12-09T11:59:30Z", now)).toBe("just now");
  expect(agoShort("2026-12-09T11:48:10Z", now)).toBe("11m ago");
  expect(agoShort("2026-12-09T08:10:00Z", now)).toBe("3h ago");
  expect(agoShort("2026-12-04T11:00:00Z", now)).toBe("5d ago");
  expect(agoShort("2026-12-09T12:00:01Z", now)).toBe("in the future");
});
