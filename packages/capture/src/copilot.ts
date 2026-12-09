// Copilot CLI history (`~/.copilot/history-session-state/session_*.json`, one JSON object per session).
// Limits of the format as found (files from 2025-09; the current format is unknown):
//  - No token counts and no model names anywhere, so `model` is null and `models` is [].
//  - No working directory field (the only path appears inside free-text `info` entries), so `find`
//    returns nothing and these sessions are reachable only through `importTranscript`.
//  - No compaction, interruption or subagent entries: those counts are 0; no skills are shown.
//  - Tool results carry `success`, `failure` or `rejected`: failure is a tool error, rejected a permission denial.
//  - Entries are `user`, `copilot`, `tool_call_completed` and `info`, each with a timestamp.
import { arr, obj, str, time } from "./adapter.ts";
import type { Adapter } from "./adapter.ts";
import { createHash } from "node:crypto";
import { basename } from "node:path";
import { readFile } from "node:fs/promises";
import type { Ev, Window } from "./events.ts";
import { summarise } from "./events.ts";

function parseObject(text: string): Record<string, unknown> | undefined {
  try {
    return obj(JSON.parse(text));
  } catch {
    return undefined;
  }
}

function events(doc: Record<string, unknown>): Ev[] {
  const out: Ev[] = [];
  const seen = new Set<string>();
  for (const entry of arr(doc.timeline)) {
    const e = obj(entry);
    const t = time(e?.timestamp);
    if (!e || t === null) continue;
    out.push({ k: "mark", t });
    if (e.type === "user") out.push({ k: "human", t });
    else if (e.type === "tool_call_completed") {
      const callId = str(e.callId);
      if (callId) {
        if (seen.has(callId)) continue;
        seen.add(callId);
      }
      const name = String(e.name ?? "unknown").toLowerCase();
      out.push({ k: "tool", t, name });
      const status = obj(e.result)?.type;
      if (status === "rejected") out.push({ k: "denial", t });
      else {
        const command = name === "bash" ? str(obj(e.arguments)?.command) : undefined;
        const ok = status !== "failure";
        out.push(command === undefined ? { k: "result", t, ok } : { k: "result", t, ok, command });
      }
    }
  }
  return out;
}

export const copilot: Adapter = {
  detect(text) {
    const doc = parseObject(text);
    return doc !== undefined && typeof doc.sessionId === "string" && Array.isArray(doc.timeline);
  },
  async find() {
    return [];
  },
  async list() {
    return [];
  },
  async headCwd() {
    return null;
  },
  async lastModel() {
    return null;
  },
  async normalise(path: string, window?: Window) {
    const buf = await readFile(path);
    const doc = parseObject(buf.toString("utf8"));
    if (!doc) throw new Error(`not a Copilot session file: ${path}`);
    return {
      transcriptId: str(doc.sessionId) ?? basename(path).replace(/\.[^.]*$/, ""),
      transcriptPath: path,
      sha256: createHash("sha256").update(buf).digest("hex"),
      bytes: buf.length,
      ...summarise(events(doc), window),
    };
  },
};
