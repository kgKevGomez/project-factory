import { join } from "node:path";
import { arr, defineAdapter, jsonLines, listFiles, num, obj, str, time } from "./adapter.ts";
import type { Ev, Parsed } from "./events.ts";

const RECORD_TYPES = new Set(["user", "assistant", "system", "attachment"]);
const SYNTHETIC_TEXT = /^\s*<(local-command|command-name|command-message|system-reminder|task-notification)/;

function textOf(content: unknown): string[] {
  if (typeof content === "string") return [content];
  const out: string[] = [];
  for (const block of arr(content)) {
    const b = obj(block);
    if (b?.type === "text" && typeof b.text === "string") out.push(b.text);
  }
  return out;
}

function parse(text: string): Parsed {
  const events: Ev[] = [];
  let transcriptId: string | null = null;
  let cwd: string | null = null;
  const requests = new Map<string, number>();
  const calls = new Map<string, { command?: string }>();
  const boundaries: number[] = [];
  const summaries: number[] = [];

  for (const rec of jsonLines(text)) {
    transcriptId ??= str(rec.sessionId) ?? null;
    cwd ??= str(rec.cwd) ?? null;
    const type = str(rec.type);
    const t = time(rec.timestamp);
    if (t === null || !type || !RECORD_TYPES.has(type)) continue;
    events.push({ k: "mark", t });

    if (type === "system") {
      if (rec.subtype === "compact_boundary") boundaries.push(t);
      continue;
    }
    const message = obj(rec.message);
    if (type === "assistant" && message) {
      const model = str(message.model);
      const usage = obj(message.usage);
      if (model && model !== "<synthetic>" && usage) {
        const ev: Ev = {
          k: "req",
          t,
          model,
          input: num(usage.input_tokens),
          output: num(usage.output_tokens),
          cache_read: num(usage.cache_read_input_tokens),
          cache_write: num(usage.cache_creation_input_tokens),
          reasoning: 0,
        };
        const key = str(message.id) ?? str(rec.requestId) ?? str(rec.uuid);
        const seen = key === undefined ? undefined : requests.get(key);
        if (seen !== undefined) {
          const prior = events[seen] as Extract<Ev, { k: "req" }>;
          if (ev.output >= prior.output) events[seen] = { ...ev, t: prior.t };
        } else {
          if (key !== undefined) requests.set(key, events.length);
          events.push(ev);
        }
      }
      for (const block of arr(message.content)) {
        const b = obj(block);
        if (!b || b.type !== "tool_use") continue;
        const id = str(b.id);
        if (id) {
          if (calls.has(id)) continue;
          const input = obj(b.input);
          const command = b.name === "Bash" ? str(input?.command) : undefined;
          calls.set(id, command === undefined ? {} : { command });
        }
        const name = String(b.name ?? "unknown").toLowerCase();
        events.push({ k: "tool", t, name });
        if (name === "task" || name === "agent") events.push({ k: "subagent", t, n: 1 });
        if (name === "skill") {
          const skill = str(obj(b.input)?.skill);
          if (skill) events.push({ k: "skill", t, name: skill });
        }
      }
      continue;
    }

    if (type !== "user" || !message) continue;
    if (rec.isCompactSummary === true) {
      summaries.push(t);
      continue;
    }
    const blocks = arr(message.content).map(obj);
    const results = blocks.filter((b) => b?.type === "tool_result");
    for (const b of results) {
      const call = calls.get(String(b?.tool_use_id ?? ""));
      const failed = b?.is_error === true;
      const decision = obj(rec.permissionDecision)?.decision;
      const resultText = typeof b?.content === "string" ? b.content : textOf(b?.content).join("\n");
      const denied =
        failed && (decision === "reject" || rec.toolDenialKind !== undefined || resultText.startsWith("The user doesn't want to proceed"));
      if (denied) events.push({ k: "denial", t });
      else if (call?.command !== undefined) events.push({ k: "result", t, ok: !failed, command: call.command });
      else events.push({ k: "result", t, ok: !failed });
    }
    if (results.length > 0 && textOf(message.content).length === 0) continue;
    const texts = textOf(message.content);
    if (texts.some((s) => s.startsWith("[Request interrupted by user"))) {
      events.push({ k: "interrupt", t });
      continue;
    }
    if (rec.isMeta === true || rec.isSidechain === true || texts.length === 0) continue;
    if (texts.every((s) => SYNTHETIC_TEXT.test(s))) continue;
    events.push({ k: "human", t });
  }

  const compactions = boundaries.length > 0 ? boundaries : summaries;
  for (const t of compactions) events.push({ k: "compaction", t });
  return { transcriptId, cwd, events };
}

export const claude = defineAdapter({
  parse,
  detect(text) {
    let n = 0;
    for (const rec of jsonLines(text)) {
      if (str(rec.sessionId) && typeof rec.type === "string" && RECORD_TYPES.has(rec.type)) return true;
      if (++n >= 200) break;
    }
    return false;
  },
  cwdOf(text) {
    for (const rec of jsonLines(text)) {
      const cwd = str(rec.cwd);
      if (cwd) return cwd;
    }
    return null;
  },
  candidates: (home) => listFiles(join(home, ".claude", "projects"), (n) => n.endsWith(".jsonl"), 1),
});
