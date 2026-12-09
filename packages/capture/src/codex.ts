import { join } from "node:path";
import { arr, defineAdapter, jsonLines, listFiles, num, obj, str, time } from "./adapter.ts";
import type { Ev, Parsed } from "./events.ts";

const TOP_TYPES = new Set(["session_meta", "turn_context", "response_item", "event_msg", "compacted"]);

interface Totals {
  input: number;
  cached: number;
  output: number;
  reasoning: number;
  total: number;
}

function totals(v: unknown): Totals | undefined {
  const u = obj(v);
  if (!u) return undefined;
  return {
    input: num(u.input_tokens),
    cached: num(u.cached_input_tokens),
    output: num(u.output_tokens),
    reasoning: num(u.reasoning_output_tokens),
    total: num(u.total_tokens),
  };
}

function commandKey(v: unknown): string | undefined {
  if (Array.isArray(v)) return v.map(String).join(" ");
  return str(v);
}

function parse(text: string): Parsed {
  const events: Ev[] = [];
  let transcriptId: string | null = null;
  let cwd: string | null = null;
  let model: string | null = null;
  let prev: Totals | undefined;
  const assessed = new Set<string>();

  for (const rec of jsonLines(text)) {
    const type = str(rec.type);
    const payload = obj(rec.payload);
    if (!type || !payload || !TOP_TYPES.has(type)) continue;
    if (type === "session_meta") {
      transcriptId ??= str(payload.id) ?? null;
      cwd ??= str(payload.cwd) ?? null;
    }
    const t = time(rec.timestamp);
    if (t === null) continue;
    events.push({ k: "mark", t });
    const kind = str(payload.type);

    if (type === "turn_context") {
      model = str(payload.model) ?? model;
    } else if (type === "compacted") {
      events.push({ k: "compaction", t });
    } else if (type === "response_item") {
      if (kind === "function_call" || kind === "custom_tool_call") {
        const name = str(payload.name);
        if (name) {
          events.push({ k: "tool", t, name: name.toLowerCase() });
          if (name === "spawn_agent") events.push({ k: "subagent", t, n: 1 });
        }
      }
    } else if (type === "event_msg") {
      if (kind === "user_message") events.push({ k: "human", t });
      else if (kind === "turn_aborted") events.push({ k: "interrupt", t });
      else if (kind === "patch_apply_end") events.push({ k: "result", t, ok: payload.success !== false });
      else if (kind === "guardian_assessment") {
        const id = str(payload.id);
        const status = str(payload.status);
        if ((status === "denied" || status === "rejected") && id && !assessed.has(id)) {
          assessed.add(id);
          events.push({ k: "denial", t });
        }
      } else if (kind === "exec_command_end") {
        if (payload.source === "user_shell") continue;
        const command = commandKey(payload.command);
        if (payload.status === "declined") events.push({ k: "denial", t });
        else {
          const ok = payload.exit_code === undefined || payload.exit_code === null || payload.exit_code === 0;
          events.push(command === undefined ? { k: "result", t, ok } : { k: "result", t, ok, command });
        }
      } else if (kind === "token_count") {
        const info = obj(payload.info);
        const total = totals(info?.total_token_usage);
        if (!total || !model) continue;
        if (prev && prev.total === total.total && prev.input === total.input && prev.output === total.output) continue;
        let delta: Totals;
        if (prev && total.total >= prev.total) {
          delta = {
            input: total.input - prev.input,
            cached: total.cached - prev.cached,
            output: total.output - prev.output,
            reasoning: total.reasoning - prev.reasoning,
            total: total.total - prev.total,
          };
        } else {
          delta = totals(info?.last_token_usage) ?? total;
        }
        prev = total;
        events.push({
          k: "req",
          t,
          model,
          input: Math.max(0, delta.input - delta.cached),
          cache_read: delta.cached,
          cache_write: 0,
          output: delta.output,
          reasoning: delta.reasoning,
        });
      }
    }
  }
  return { transcriptId, cwd, events };
}

export const codex = defineAdapter({
  parse,
  detect(text) {
    let n = 0;
    for (const rec of jsonLines(text)) {
      if (typeof rec.type === "string" && TOP_TYPES.has(rec.type) && obj(rec.payload)) return true;
      if (++n >= 50) break;
    }
    return false;
  },
  cwdOf(text) {
    for (const rec of jsonLines(text)) {
      if (rec.type === "session_meta") return str(obj(rec.payload)?.cwd) ?? null;
    }
    return null;
  },
  candidates: (home) => listFiles(join(home, ".codex", "sessions"), (n) => n.startsWith("rollout-") && n.endsWith(".jsonl"), 3),
});
