import { join } from "node:path";
import { arr, defineAdapter, jsonLines, listFiles, num, obj, str, time } from "./adapter.ts";
import type { Ev, Parsed } from "./events.ts";

function usageEvent(t: number, model: string, usage: Record<string, unknown>): Ev | null {
  const ev = {
    k: "req" as const,
    t,
    model,
    input: num(usage.input),
    output: num(usage.output),
    cache_read: num(usage.cacheRead),
    cache_write: num(usage.cacheWrite),
    reasoning: num(usage.reasoningTokens),
  };
  return ev.input + ev.output + ev.cache_read + ev.cache_write === 0 ? null : ev;
}

/** The `session` record; a `title` record may precede it. */
function sessionHeader(text: string): Record<string, unknown> | null {
  let n = 0;
  for (const rec of jsonLines(text)) {
    if (rec.type === "session") return typeof rec.cwd === "string" && typeof rec.id === "string" ? rec : null;
    if (++n >= 5) break;
  }
  return null;
}

function parse(text: string): Parsed {
  const events: Ev[] = [];
  let transcriptId: string | null = null;
  let cwd: string | null = null;
  const requests = new Set<string>();
  const calls = new Map<string, { command?: string }>();

  for (const rec of jsonLines(text)) {
    const type = str(rec.type);
    if (type === "session") {
      transcriptId ??= str(rec.id) ?? null;
      cwd ??= str(rec.cwd) ?? null;
    }
    const t = time(rec.timestamp);
    if (t === null || type === "session" || type === "title") continue;
    events.push({ k: "mark", t });

    if (type === "compaction") events.push({ k: "compaction", t });
    else if (type === "model_usage") {
      const model = str(rec.model);
      const usage = obj(rec.usage);
      const key = `usage:${str(rec.id) ?? t}`;
      if (!model || !usage || requests.has(key)) continue;
      requests.add(key);
      const ev = usageEvent(t, model, usage);
      if (ev) events.push(ev);
    } else if (type === "message") {
      const message = obj(rec.message);
      const role = str(message?.role);
      if (!message) continue;
      if (role === "user") events.push({ k: "human", t });
      else if (role === "toolResult") {
        const call = calls.get(String(message.toolCallId ?? ""));
        const ok = message.isError !== true;
        events.push(call?.command === undefined ? { k: "result", t, ok } : { k: "result", t, ok, command: call.command });
      } else if (role === "assistant") {
        if (message.stopReason === "aborted") events.push({ k: "interrupt", t });
        const model = str(message.model);
        const usage = obj(message.usage);
        const key = `msg:${str(message.responseId) ?? str(message.requestId) ?? str(rec.id) ?? t}`;
        if (model && usage && !requests.has(key)) {
          requests.add(key);
          const ev = usageEvent(t, model, usage);
          if (ev) events.push(ev);
        }
        for (const block of arr(message.content)) {
          const b = obj(block);
          if (!b || b.type !== "toolCall") continue;
          const id = str(b.id);
          if (id && calls.has(id)) continue;
          const name = String(b.name ?? "unknown").toLowerCase();
          const args = obj(b.arguments);
          if (id) calls.set(id, name === "bash" && str(args?.command) ? { command: str(args?.command) as string } : {});
          events.push({ k: "tool", t, name });
          if (name === "task") events.push({ k: "subagent", t, n: Math.max(1, arr(args?.tasks).length) });
          if (name === "read") {
            const path = str(args?.path);
            const skill = path?.startsWith("skill://") ? path.slice("skill://".length).split("/")[0] : undefined;
            if (skill) events.push({ k: "skill", t, name: skill });
          }
        }
      }
    }
  }
  return { transcriptId, cwd, events };
}

export const omp = defineAdapter({
  parse,
  detect(text) {
    return sessionHeader(text) !== null;
  },
  cwdOf(text) {
    return str(sessionHeader(text)?.cwd) ?? null;
  },
  candidates: (home) => listFiles(join(home, ".omp", "agent", "sessions"), (n) => n.endsWith(".jsonl"), 1),
});
