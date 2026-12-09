import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { samePath } from "./adapter.ts";
import type { Adapter } from "./adapter.ts";
import { claude } from "./claude.ts";
import { codex } from "./codex.ts";
import { copilot } from "./copilot.ts";
import type { CapturedSession, Window } from "./events.ts";
import { omp } from "./omp.ts";

export type { CapturedSession, Window } from "./events.ts";

const ADAPTERS: Adapter[] = [omp, codex, claude, copilot];

function homeOf(opts?: { home?: string }): string {
  return opts?.home ?? (process.env.PF_TRANSCRIPT_HOME || homedir());
}

/** Every transcript from any supported coding tool whose working directory is `worktree` and that has records inside `window`, sliced to it. */
export async function captureSessions(worktree: string, window: Window, opts?: { home?: string }): Promise<CapturedSession[]> {
  const home = homeOf(opts);
  const out: CapturedSession[] = [];
  for (const adapter of ADAPTERS) {
    for (const path of await adapter.find(home, worktree, window)) {
      const session = await adapter.normalise(path, window);
      if (session.started_at !== null) out.push(session);
    }
  }
  return out.sort((a, b) => (a.started_at as string).localeCompare(b.started_at as string));
}

/** Normalises one transcript file; the format is detected from the content. */
export async function importTranscript(path: string, window?: Window): Promise<CapturedSession> {
  const text = await readFile(path, "utf8");
  const adapter = ADAPTERS.find((a) => a.detect(text));
  if (!adapter) throw new Error(`unrecognised transcript format: ${path}`);
  return adapter.normalise(path, window);
}

export const LIVE_MODEL_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Model of the most recent request in the most recently written transcript for `worktree`; null when none.
 * Only transcripts modified in the last 7 days are considered. Candidates are listed by modification time without
 * reading them, newest first; only the start of each is read to learn its working directory, and the first match
 * with a model is read in full.
 */
export async function liveModel(worktree: string, opts?: { home?: string; now?: Date }): Promise<string | null> {
  const home = homeOf(opts);
  const now = opts?.now ?? (process.env.PF_NOW ? new Date(process.env.PF_NOW) : new Date());
  const since = new Date(now.getTime() - LIVE_MODEL_LOOKBACK_MS);
  const candidates: { adapter: Adapter; path: string; mtime: number }[] = [];
  for (const adapter of ADAPTERS) {
    for (const f of await adapter.list(home, since)) candidates.push({ adapter, ...f });
  }
  candidates.sort((a, b) => b.mtime - a.mtime);
  for (const { adapter, path } of candidates) {
    const cwd = await adapter.headCwd(path);
    if (!cwd || !(await samePath(cwd, worktree))) continue;
    const model = await adapter.lastModel(path);
    if (model) return model;
  }
  return null;
}
