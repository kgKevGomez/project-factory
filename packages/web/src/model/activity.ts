import type { ActivityEntry } from "@pf/schema";
import { parseTime } from "./time.ts";

/** A reference to a story, or to one of its tasks, found in a commit subject. */
export interface ActivityRef {
  story: string;
  task: string | null;
}

export interface ParsedSubject {
  ref: ActivityRef | null;
  /** What the commit did, without the `pf(...)` prefix. */
  rest: string;
}

/** `pf(s-2b02/t1): file sessions` or `pf(s-2b02): create story`; anything else is free text. Planning (`_plan`) has no task. */
export function parseSubject(subject: string): ParsedSubject {
  const m = /^pf\((s-[0-9a-f]+)(?:\/([^)]+))?\):\s*(.*)$/.exec(subject);
  if (!m) return { ref: null, rest: subject };
  const task = m[2];
  return { ref: { story: m[1] as string, task: task && task !== "_plan" ? task : null }, rest: m[3] ?? "" };
}

/** One line of the feed: one commit, or consecutive commits of one kind by one author on one day. */
export interface ActivityLine {
  /** The newest commit; stable for list keys. */
  key: string;
  /** The newest time of the line. */
  at: string;
  author: string;
  count: number;
  /** What was done; null for free text. */
  kind: string | null;
  /** The refs of the line, each once, newest first. */
  refs: ActivityRef[];
  /** The whole subject of a free text commit. */
  text: string;
}

export interface ActivityDay {
  key: string;
  label: string;
  lines: ActivityLine[];
}

const pad = (n: number): string => String(n).padStart(2, "0");

/** The local calendar day of a time, `YYYY-MM-DD`. */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function dayLabel(ms: number, nowMs: number): string {
  const day = dayKey(ms);
  if (day === dayKey(nowMs)) return "Today";
  const yesterday = new Date(nowMs);
  yesterday.setDate(yesterday.getDate() - 1);
  if (day === dayKey(yesterday.getTime())) return "Yesterday";
  const d = new Date(ms);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

const sameRef = (a: ActivityRef, b: ActivityRef): boolean => a.story === b.story && a.task === b.task;

/** Entries newest first, merged and grouped by day. */
export function groupActivity(entries: readonly ActivityEntry[], nowMs: number): ActivityDay[] {
  const sorted = [...entries].sort((a, b) => parseTime(b.at) - parseTime(a.at));
  const days: ActivityDay[] = [];
  for (const e of sorted) {
    const ms = parseTime(e.at);
    const key = dayKey(ms);
    let day = days[days.length - 1];
    if (!day || day.key !== key) {
      day = { key, label: dayLabel(ms, nowMs), lines: [] };
      days.push(day);
    }
    const { ref, rest } = parseSubject(e.subject);
    const kind = ref ? rest : null;
    const last = day.lines[day.lines.length - 1];
    if (last && kind !== null && last.kind === kind && last.author === e.author) {
      last.count += 1;
      if (ref && !last.refs.some((r) => sameRef(r, ref))) last.refs.push(ref);
      continue;
    }
    day.lines.push({ key: e.commit, at: e.at, author: e.author, count: 1, kind, refs: ref ? [ref] : [], text: ref ? "" : e.subject });
  }
  return days;
}

/** The sentence of a merged line, without its refs: "6 stories created", or the commit's own wording. */
export function lineText(line: ActivityLine): string {
  if (line.kind === null) return line.text;
  if (line.count === 1) return line.kind;
  if (line.kind === "create story") return `${line.count} stories created`;
  return `${line.kind} (${line.count} commits)`;
}
