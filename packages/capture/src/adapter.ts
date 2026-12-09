import { createHash } from "node:crypto";
import { open, readdir, readFile, realpath, stat } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import type { CapturedSession, Parsed, Window } from "./events.ts";
import { lastRequestModel, summarise } from "./events.ts";

export type Rec = Record<string, unknown>;

export function obj(v: unknown): Rec | undefined {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Rec) : undefined;
}
export function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
export function str(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}
export function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}
export function time(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v !== "string") return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : t;
}

/** Parsed JSON object per line; blank, truncated and non-object lines are skipped. */
export function* jsonLines(text: string): Generator<Rec> {
  let at = 0;
  while (at < text.length) {
    let end = text.indexOf("\n", at);
    if (end === -1) end = text.length;
    const line = text.slice(at, end).trim();
    at = end + 1;
    if (!line) continue;
    try {
      const rec = obj(JSON.parse(line));
      if (rec) yield rec;
    } catch {
      continue;
    }
  }
}

/** Every transcript read goes through here so callers (and tests) can see how much of each file is touched. */
export const fileAccess = {
  async whole(path: string): Promise<Buffer> {
    return readFile(path);
  },
  async head(path: string, bytes: number): Promise<{ text: string; complete: boolean }> {
    const handle = await open(path, "r");
    try {
      const buf = Buffer.alloc(bytes);
      const { bytesRead } = await handle.read(buf, 0, bytes, 0);
      return { text: buf.toString("utf8", 0, bytesRead), complete: bytesRead < bytes };
    } finally {
      await handle.close();
    }
  },
};

const HEAD_STEPS = [32 * 1024, 256 * 1024, 1024 * 1024];

export interface Adapter {
  /** Transcript files under `home` modified at or after `since`, with their modification times; no contents are read. */
  list(home: string, since: Date): Promise<{ path: string; mtime: number }[]>;
  /** Working directory recorded in the transcript, read from the start of the file only. */
  headCwd(path: string): Promise<string | null>;
  /** Transcripts whose working directory is `worktree` and that have records inside `window`. */
  find(home: string, worktree: string, window: Window): Promise<string[]>;
  normalise(path: string, window?: Window): Promise<CapturedSession>;
  /** Model of the last request in the transcript, whatever the window. */
  lastModel(path: string): Promise<string | null>;
  detect(text: string): boolean;
}

export interface AdapterSpec {
  detect(text: string): boolean;
  parse(text: string): Parsed;
  /** Working directory recorded in the transcript, read as cheaply as the format allows. */
  cwdOf(text: string): string | null;
  /** Every transcript file the tool keeps under `home`. */
  candidates(home: string): Promise<string[]>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

async function canonical(p: string): Promise<string> {
  const abs = resolve(p);
  return realpath(abs).catch(() => abs);
}
export async function samePath(a: string, b: string): Promise<boolean> {
  return (await canonical(a)) === (await canonical(b));
}

export async function listFiles(dir: string, match: (name: string) => boolean, depth: number): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (depth > 0) out.push(...(await listFiles(full, match, depth - 1)));
    } else if (match(entry.name)) out.push(full);
  }
  return out;
}

export function defineAdapter(spec: AdapterSpec): Adapter {
  const normalise = async (path: string, window?: Window): Promise<CapturedSession> => {
    const buf = await fileAccess.whole(path);
    const parsed = spec.parse(buf.toString("utf8"));
    const summary = summarise(parsed.events, window);
    return {
      transcriptId: parsed.transcriptId ?? basename(path).replace(/\.[^.]*$/, ""),
      transcriptPath: path,
      sha256: createHash("sha256").update(buf).digest("hex"),
      bytes: buf.length,
      ...summary,
    };
  };
  const headCwd = async (path: string): Promise<string | null> => {
    for (const bytes of HEAD_STEPS) {
      const { text, complete } = await fileAccess.head(path, bytes);
      const cwd = spec.cwdOf(text);
      if (cwd || complete) return cwd;
    }
    return null;
  };
  const list = async (home: string, since: Date) => {
    const out: { path: string; mtime: number }[] = [];
    for (const path of await spec.candidates(home)) {
      const info = await stat(path).catch(() => null);
      if (info && info.mtimeMs >= since.getTime()) out.push({ path, mtime: info.mtimeMs });
    }
    return out;
  };
  return {
    detect: spec.detect,
    normalise,
    list,
    headCwd,
    async lastModel(path) {
      return lastRequestModel(spec.parse((await fileAccess.whole(path)).toString("utf8")).events);
    },
    async find(home, worktree, window) {
      const found: string[] = [];
      for (const { path } of await list(home, new Date(window.from.getTime() - DAY_MS))) {
        const cwd = await headCwd(path);
        if (!cwd || !(await samePath(cwd, worktree))) continue;
        const { events } = spec.parse((await fileAccess.whole(path)).toString("utf8"));
        const from = window.from.getTime();
        const to = window.to.getTime();
        if (events.some((e) => e.t >= from && e.t <= to)) found.push(path);
      }
      return found;
    },
  };
}
