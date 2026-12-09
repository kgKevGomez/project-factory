import type { TaskSummary } from "@pf/schema";

const CLOSED = new Set<TaskSummary["status"]>(["done", "dropped"]);

/**
 * What a blocked task is blocked by right now, so "Blocked" never stands alone: the tasks it depends on that are not
 * closed yet, or, when those are all closed, the stories its story still waits on.
 * `blocked_by` in the records is everything a task depends on, finished or not; this is the part that still holds it.
 */
export function taskBlockers(tasks: readonly Pick<TaskSummary, "id" | "status">[], blockedByStories: readonly string[], task: Pick<TaskSummary, "blocked_by">): string[] {
  const unfinished = task.blocked_by.filter((id) => {
    const t = tasks.find((x) => x.id === id);
    return !t || !CLOSED.has(t.status);
  });
  return unfinished.length > 0 ? unfinished : [...blockedByStories];
}

/** "Blocked by t1, t3"; plain "Blocked" only when nothing is named. */
export function blockedByText(blockers: readonly string[]): string {
  return blockers.length > 0 ? `Blocked by ${blockers.join(", ")}` : "Blocked";
}
