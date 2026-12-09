import type { Friction, ModelUsage } from "@pf/schema";

export interface Window {
  from: Date;
  to: Date;
}

export interface CapturedSession {
  transcriptId: string;
  transcriptPath: string;
  sha256: string;
  bytes: number;
  started_at: string | null;
  ended_at: string | null;
  active_seconds: number;
  model: string | null;
  models: ModelUsage[];
  skills: string[];
  tools: Record<string, number>;
  subagents: number;
  friction: Friction;
}

export interface Tokens {
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
  reasoning: number;
}

/** What an adapter reads out of a transcript, in file order. `t` is epoch milliseconds. */
export type Ev =
  | { k: "mark"; t: number }
  | ({ k: "req"; t: number; model: string } & Tokens)
  | { k: "tool"; t: number; name: string }
  | { k: "result"; t: number; ok: boolean; command?: string }
  | { k: "human" | "interrupt" | "denial" | "compaction"; t: number }
  | { k: "subagent"; t: number; n: number }
  | { k: "skill"; t: number; name: string };

export interface Parsed {
  transcriptId: string | null;
  cwd: string | null;
  events: Ev[];
}

export const ACTIVE_GAP_MS = 5 * 60 * 1000;

export function isoSeconds(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 19)}Z`;
}

function inside(t: number, window: Window | undefined): boolean {
  return !window || (t >= window.from.getTime() && t <= window.to.getTime());
}

/** The model of the last request in the transcript, ignoring any window. */
export function lastRequestModel(events: Ev[]): string | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e && e.k === "req") return e.model;
  }
  return null;
}

export interface Summary {
  started_at: string | null;
  ended_at: string | null;
  active_seconds: number;
  model: string | null;
  models: ModelUsage[];
  skills: string[];
  tools: Record<string, number>;
  subagents: number;
  friction: Friction;
}

export function summarise(events: Ev[], window: Window | undefined): Summary {
  const marks: number[] = [];
  const usage = new Map<string, ModelUsage>();
  const skills = new Set<string>();
  const tools: Record<string, number> = {};
  let subagents = 0;
  let humans = 0;
  const friction: Friction = { human_turns: 0, interruptions: 0, tool_errors: 0, permission_denials: 0, compactions: 0, fail_loops: 0 };
  let loopCommand: string | null = null;
  let loopLength = 0;
  const endLoop = () => {
    if (loopLength >= 3) friction.fail_loops++;
    loopCommand = null;
    loopLength = 0;
  };

  for (const e of events) {
    if (!inside(e.t, window)) continue;
    marks.push(e.t);
    switch (e.k) {
      case "mark":
        break;
      case "req": {
        let u = usage.get(e.model);
        if (!u) {
          u = { model: e.model, requests: 0, input: 0, output: 0, cache_read: 0, cache_write: 0, reasoning: 0 };
          usage.set(e.model, u);
        }
        u.requests++;
        u.input += e.input;
        u.output += e.output;
        u.cache_read += e.cache_read;
        u.cache_write += e.cache_write;
        u.reasoning += e.reasoning;
        break;
      }
      case "tool":
        tools[e.name] = (tools[e.name] ?? 0) + 1;
        break;
      case "result":
        if (!e.ok) friction.tool_errors++;
        if (e.command !== undefined) {
          if (e.ok) endLoop();
          else if (e.command === loopCommand) loopLength++;
          else {
            endLoop();
            loopCommand = e.command;
            loopLength = 1;
          }
        }
        break;
      case "human":
        humans++;
        break;
      case "interrupt":
        friction.interruptions++;
        break;
      case "denial":
        friction.permission_denials++;
        break;
      case "compaction":
        friction.compactions++;
        break;
      case "subagent":
        subagents += e.n;
        break;
      case "skill":
        skills.add(e.name);
        break;
    }
  }
  endLoop();
  friction.human_turns = Math.max(0, humans - 1);

  marks.sort((a, b) => a - b);
  let active = 0;
  for (let i = 1; i < marks.length; i++) {
    const gap = (marks[i] as number) - (marks[i - 1] as number);
    if (gap <= ACTIVE_GAP_MS) active += gap;
  }

  const models = [...usage.values()];
  const best = [...models].sort((a, b) => b.requests - a.requests || b.output - a.output)[0];
  const first = marks[0];
  const last = marks[marks.length - 1];
  return {
    started_at: first === undefined ? null : isoSeconds(first),
    ended_at: last === undefined ? null : isoSeconds(last),
    active_seconds: Math.floor(active / 1000),
    model: best ? best.model : null,
    models,
    skills: [...skills],
    tools,
    subagents,
    friction,
  };
}
