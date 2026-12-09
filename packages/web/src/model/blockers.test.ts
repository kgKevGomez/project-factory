import { expect, test } from "bun:test";
import { blockedByText, taskBlockers } from "./blockers.ts";

const tasks = [
  { id: "t1", status: "done" },
  { id: "t2", status: "assigned" },
  { id: "t3", status: "dropped" },
  { id: "t4", status: "blocked" },
] as const;

test("a task is blocked by the tasks it depends on that are not closed", () => {
  expect(taskBlockers(tasks, ["s-1a01"], { blocked_by: ["t1", "t2", "t4"] })).toEqual(["t2", "t4"]);
});

test("when its own tasks are closed, a blocked task is blocked by the stories its story waits on", () => {
  expect(taskBlockers(tasks, ["s-1a01"], { blocked_by: ["t1", "t3"] })).toEqual(["s-1a01"]);
  expect(taskBlockers(tasks, ["s-1a01", "s-2b02"], { blocked_by: [] })).toEqual(["s-1a01", "s-2b02"]);
});

test("a task that names an unknown task stays blocked by it", () => {
  expect(taskBlockers(tasks, [], { blocked_by: ["t9"] })).toEqual(["t9"]);
});

test("the label names the blockers", () => {
  expect(blockedByText(["t2", "t4"])).toBe("Blocked by t2, t4");
  expect(blockedByText([])).toBe("Blocked");
});
