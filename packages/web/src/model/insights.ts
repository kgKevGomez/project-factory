import type { Metrics, ProjectExport, SessionMetric } from "@pf/schema";
import { FRICTION_KINDS, addFriction, frictionLabel, frictionTotal, noFriction, type FrictionKind } from "./friction.ts";
import { formatSeconds, formatTokens } from "./time.ts";

type Friction = SessionMetric["friction"];
export type Source = Pick<ProjectExport, "metrics" | "stories">;

export type FindingTone = "neutral" | "info" | "warn";
export type FilterKey = "fstory" | "agent" | "driver" | "outcome";

export interface Finding {
  key: string;
  tone: FindingTone;
  text: string;
  /** The story the sentence is about, when it is about one. */
  story?: string;
  /** Table filters that show the sessions behind the sentence. */
  filter?: Partial<Record<FilterKey, string>>;
}

/** Sessions needed before a per-agent or per-driver comparison is stated. */
export const MIN_SESSIONS = 3;

export function dominantFriction(f: Friction): { kind: FrictionKind; count: number } | null {
  let best: { kind: FrictionKind; count: number } | null = null;
  for (const { key: kind } of FRICTION_KINDS) if (f[kind] > (best?.count ?? 0)) best = { kind, count: f[kind] };
  return best;
}

export function sumFriction(sessions: readonly SessionMetric[]): Friction {
  return sessions.reduce((sum, s) => addFriction(sum, s.friction), noFriction());
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const v = [...values].sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return v.length % 2 === 1 ? (v[mid] as number) : ((v[mid - 1] as number) + (v[mid] as number)) / 2;
}

export function modelTotal(m: Metrics["tokens_by_model"][number]): number {
  return m.input + m.output + m.cache_read + m.cache_write + m.reasoning;
}

export function totalTokens(metrics: Pick<Metrics, "tokens_by_model">): number {
  return metrics.tokens_by_model.reduce((n, m) => n + modelTotal(m), 0);
}

const pct = (part: number, whole: number): number => Math.round((part / whole) * 100);
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

function storyTokensFinding({ metrics }: Source): Finding | null {
  const total = metrics.tokens_by_story.reduce((n, s) => n + s.total, 0);
  const ranked = [...metrics.tokens_by_story].sort((a, b) => b.total - a.total);
  const top = ranked[0];
  if (!top || ranked.length < 2 || total === 0) return null;
  const share = pct(top.total, total);
  if (share < 25) return null;
  return { key: "story-share", tone: "info", story: top.story, text: `${top.story} accounts for ${share}% of the tokens counted per story (${formatTokens(top.total)} of ${formatTokens(total)}).` };
}

function frictionSessionFinding({ metrics }: Source): Finding | null {
  if (metrics.sessions.length < MIN_SESSIONS) return null;
  let top: SessionMetric | null = null;
  for (const s of metrics.sessions) if (!top || frictionTotal(s.friction) > frictionTotal(top.friction)) top = s;
  if (!top) return null;
  const total = frictionTotal(top.friction);
  const others = metrics.sessions.filter((s) => s !== top).map((s) => frictionTotal(s.friction));
  const typical = median(others) ?? 0;
  const dom = dominantFriction(top.friction);
  if (!dom || total < 5 || total < 2 * typical) return null;
  return {
    key: "friction-session",
    tone: "warn",
    story: top.story,
    filter: { fstory: top.story },
    text: `Session ${top.session} on ${top.story} has the most friction: ${total} events, mostly ${frictionLabel(dom.kind).toLowerCase()} (${dom.count}). The median session has ${typical}.`,
  };
}

function agentOutcomeFinding({ metrics }: Source): Finding | null {
  const byAgent = new Map<string, SessionMetric[]>();
  for (const s of metrics.sessions) if (s.model) byAgent.set(s.model, [...(byAgent.get(s.model) ?? []), s]);
  let pick: { agent: string; n: number; unfinished: number; completed: number } | null = null;
  for (const [agent, list] of byAgent) {
    if (list.length < MIN_SESSIONS) continue;
    const completed = list.filter((s) => s.outcome === "completed").length;
    const unfinished = list.filter((s) => s.outcome === "handed_off" || s.outcome === "abandoned").length;
    if (unfinished <= completed) continue;
    if (!pick || unfinished / list.length > pick.unfinished / pick.n) pick = { agent, n: list.length, unfinished, completed };
  }
  if (!pick) return null;
  return {
    key: "agent-outcomes",
    tone: "warn",
    filter: { agent: pick.agent },
    text: `${pick.agent} ended ${pick.unfinished} of ${plural(pick.n, "session")} handed off or abandoned and ${pick.completed} completed.`,
  };
}

function cacheFinding({ metrics }: Source): Finding | null {
  const total = totalTokens(metrics);
  const cache = metrics.tokens_by_model.reduce((n, m) => n + m.cache_read, 0);
  if (total === 0 || pct(cache, total) < 10) return null;
  return { key: "cache-share", tone: "neutral", text: `Cache reads make up ${pct(cache, total)}% of all tokens (${formatTokens(cache)} of ${formatTokens(total)}).` };
}

function driverFrictionFinding({ metrics }: Source): Finding | null {
  const byDriver = new Map<string, { n: number; touches: number }>();
  for (const s of metrics.sessions) {
    const d = byDriver.get(s.driver) ?? { n: 0, touches: 0 };
    d.n += 1;
    d.touches += s.friction.interruptions + s.friction.human_turns;
    byDriver.set(s.driver, d);
  }
  const rated = [...byDriver].filter(([, d]) => d.n >= 2).map(([driver, d]) => ({ driver, n: d.n, rate: d.touches / d.n }));
  if (rated.length < 2) return null;
  rated.sort((a, b) => b.rate - a.rate);
  const [top, ...rest] = rated as [(typeof rated)[number], ...typeof rated];
  const others = rest.reduce((n, r) => n + r.rate, 0) / rest.length;
  if (top.rate < 3 || top.rate < 2 * others) return null;
  return {
    key: "driver-touches",
    tone: "info",
    filter: { driver: top.driver },
    text: `${top.driver} has ${top.rate.toFixed(1)} interruptions and human turns per session over ${plural(top.n, "session")}; the other drivers average ${others.toFixed(1)}.`,
  };
}

/** Stories in the top third by both tokens and active time (needs at least six stories with both). */
export function expensiveAndSlow({ stories }: Pick<Source, "stories">): string[] {
  const used = stories.filter((s) => s.tokens.total > 0 && s.active_seconds > 0);
  if (used.length < 6) return [];
  const take = Math.max(1, Math.floor(used.length / 3));
  const topBy = (key: (s: (typeof used)[number]) => number) => new Set([...used].sort((a, b) => key(b) - key(a)).slice(0, take).map((s) => s.id));
  const byTokens = topBy((s) => s.tokens.total);
  const byTime = topBy((s) => s.active_seconds);
  return used.filter((s) => byTokens.has(s.id) && byTime.has(s.id)).sort((a, b) => b.tokens.total - a.tokens.total).map((s) => s.id);
}

function expensiveSlowFinding(source: Source): Finding | null {
  const ids = expensiveAndSlow(source);
  if (ids.length === 0) return null;
  const first = source.stories.find((s) => s.id === ids[0]);
  if (!first) return null;
  const named = ids.slice(0, 3).join(", ");
  const text =
    ids.length === 1
      ? `${first.id} is in the top third of stories for both tokens (${formatTokens(first.tokens.total)}) and active time (${formatSeconds(first.active_seconds)}).`
      : `${named} are in the top third of stories for both tokens and active time.`;
  return { key: "expensive-slow", tone: "info", text, story: first.id };
}

/** Plain sentences computed from the numbers. A sentence appears only when the data clearly supports it. */
export function findings(source: Source): Finding[] {
  return [storyTokensFinding, frictionSessionFinding, agentOutcomeFinding, cacheFinding, driverFrictionFinding, expensiveSlowFinding]
    .map((f) => f(source))
    .filter((f): f is Finding => f !== null);
}

// ---- headline numbers ----

export interface Headline {
  tokens: number;
  sessions: number;
  completed: number;
  activeSeconds: number;
  /** Tokens per done story, or null with no done story that used tokens. */
  tokensPerDone: { value: number; stories: number } | null;
  readyToDoneMedian: number | null;
}

export function headline({ metrics, stories }: Source): Headline {
  const done = stories.filter((s) => s.status === "done" && s.tokens.total > 0);
  return {
    tokens: totalTokens(metrics),
    sessions: metrics.sessions.length,
    completed: metrics.sessions.filter((s) => s.outcome === "completed").length,
    activeSeconds: metrics.sessions.reduce((n, s) => n + s.active_seconds, 0),
    tokensPerDone: done.length === 0 ? null : { value: Math.round(done.reduce((n, s) => n + s.tokens.total, 0) / done.length), stories: done.length },
    readyToDoneMedian: median(metrics.ready_to_done_seconds.map((r) => r.seconds)),
  };
}

// ---- over time ----

export interface DayBucket {
  day: string;
  tokens: number;
  sessions: number;
  friction: number;
}

/** Sessions with an end time, summed per local calendar day, days with no session included between the first and the last. */
export function byDay(sessions: readonly SessionMetric[]): DayBucket[] {
  const key = (ms: number): string => {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const map = new Map<string, DayBucket>();
  let lo = Infinity;
  let hi = -Infinity;
  for (const s of sessions) {
    if (!s.ended_at) continue;
    const ms = Date.parse(s.ended_at);
    if (Number.isNaN(ms)) continue;
    lo = Math.min(lo, ms);
    hi = Math.max(hi, ms);
    const k = key(ms);
    const b = map.get(k) ?? { day: k, tokens: 0, sessions: 0, friction: 0 };
    b.tokens += s.tokens;
    b.sessions += 1;
    b.friction += frictionTotal(s.friction);
    map.set(k, b);
  }
  if (map.size === 0) return [];
  const out: DayBucket[] = [];
  const start = new Date(lo);
  start.setHours(12, 0, 0, 0);
  for (let t = start.getTime(); out.length < 400; t += 86_400_000) {
    const k = key(t);
    out.push(map.get(k) ?? { day: k, tokens: 0, sessions: 0, friction: 0 });
    if (k >= key(hi)) break;
  }
  return out;
}

// ---- table ----

export type SortKey = "session" | "ended" | "story" | "who" | "outcome" | "active" | "tokens" | FrictionKind | "friction";
export const SORT_KEYS: readonly SortKey[] = ["session", "ended", "story", "who", "outcome", "active", "tokens", ...FRICTION_KINDS.map((k) => k.key), "friction"];
export type Filters = Partial<Record<FilterKey, string>>;

export function filterSessions(sessions: readonly SessionMetric[], f: Filters): SessionMetric[] {
  return sessions.filter(
    (s) => (!f.fstory || s.story === f.fstory) && (!f.agent || s.model === f.agent) && (!f.driver || s.driver === f.driver) && (!f.outcome || s.outcome === f.outcome),
  );
}

function sortValue(s: SessionMetric, key: SortKey): string | number {
  switch (key) {
    case "session": return s.session;
    case "ended": return s.ended_at ? Date.parse(s.ended_at) : -Infinity;
    case "story": return `${s.story}/${s.task}`;
    case "who": return `${s.driver} ${s.model ?? ""}`;
    case "outcome": return s.outcome;
    case "active": return s.active_seconds;
    case "tokens": return s.tokens;
    case "friction": return frictionTotal(s.friction);
    default: return s.friction[key];
  }
}

export function sortSessions(sessions: readonly SessionMetric[], key: SortKey, dir: "asc" | "desc"): SessionMetric[] {
  const sign = dir === "asc" ? 1 : -1;
  return [...sessions].sort((a, b) => {
    const x = sortValue(a, key);
    const y = sortValue(b, key);
    const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
    return c === 0 ? a.session.localeCompare(b.session) : c * sign;
  });
}
