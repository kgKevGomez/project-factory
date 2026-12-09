import type { ExportAssignment, StoryExport, TaskStatus, TaskSummary } from "@pf/schema";

/** Readers tolerate this much clock difference before calling an assignment inactive (SPEC section 8). */
export const EXPIRY_GRACE_MS = 5 * 60 * 1000;
/** The data counts as stale in the header after this long. */
export const STALE_AFTER_MS = 20 * 60 * 1000;

export function parseTime(iso: string): number {
  return Date.parse(iso);
}

export function inactiveAfter(expiresAt: string): number {
  return parseTime(expiresAt) + EXPIRY_GRACE_MS;
}

export function isInactiveAt(assignment: Pick<ExportAssignment, "expires_at">, nowMs: number): boolean {
  return nowMs > inactiveAfter(assignment.expires_at);
}

/**
 * What the interface calls a task's state. The export's `open` is never shown as such: an open task that can be taken
 * is "ready to start".
 */
export type TaskState = Exclude<TaskStatus, "open"> | "ready_to_start";

/**
 * The state to show for a task, or null when it has none worth showing: a task that nothing blocks and nobody holds, but
 * whose story cannot be worked on (it is still a draft). An assigned task whose assignment has expired by the browser
 * clock is inactive.
 */
export function effectiveTaskStatus(task: Pick<TaskSummary, "status" | "assignment" | "ready_to_start">, nowMs: number): TaskState | null {
  if (task.status === "assigned" && task.assignment && isInactiveAt(task.assignment, nowMs)) return "inactive";
  if (task.status === "open") return task.ready_to_start ? "ready_to_start" : null;
  return task.status;
}

export type AssignmentPhase = "live" | "expiring" | "inactive";

/** `expiring` is the grace period: past `expires_at` but not yet inactive. */
export function assignmentPhase(assignment: Pick<ExportAssignment, "expires_at">, nowMs: number): AssignmentPhase {
  if (isInactiveAt(assignment, nowMs)) return "inactive";
  return nowMs > parseTime(assignment.expires_at) ? "expiring" : "live";
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

/** Countdown to expiry, ticking with the clock; changes wording after `expires_at` and after the grace period. */
export function countdownText(assignment: Pick<ExportAssignment, "expires_at">, nowMs: number): string {
  const expires = parseTime(assignment.expires_at);
  switch (assignmentPhase(assignment, nowMs)) {
    case "live":
      return `expires in ${formatDuration(expires - nowMs)}`;
    case "expiring":
      return `expired, inactive in ${formatDuration(inactiveAfter(assignment.expires_at) - nowMs)}`;
    case "inactive":
      return `inactive for ${formatDuration(nowMs - expires)}`;
  }
}

export function ago(iso: string, nowMs: number): string {
  const diff = nowMs - parseTime(iso);
  if (diff < 0) return "in the future";
  if (diff < 5000) return "just now";
  return `${formatDuration(diff)} ago`;
}

/** How long ago, in one unit: "just now", "12m ago", "3h ago", "5d ago". For lists, where seconds are noise. */
export function agoShort(iso: string, nowMs: number): string {
  const diff = nowMs - parseTime(iso);
  if (diff < 0) return "in the future";
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export function isStale(generatedAt: string, nowMs: number): boolean {
  return nowMs - parseTime(generatedAt) > STALE_AFTER_MS;
}

export function formatClock(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}k`;
  return String(n);
}

/** A length of time for reading, not for counting down: "45s", "58m", "1h 4m", "13d", "2d 3h". */
export function formatSeconds(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  if (d > 0) return h > 0 ? `${d}d ${h}h` : `${d}d`;
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  if (m > 0) return `${m}m`;
  return `${total}s`;
}

export type StoryTask = StoryExport["tasks"][number];
