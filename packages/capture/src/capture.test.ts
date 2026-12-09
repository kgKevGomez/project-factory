import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Friction, ModelUsage, check } from "@pf/schema";
import { captureSessions, importTranscript, liveModel } from "./index.ts";
import type { CapturedSession, Window } from "./index.ts";
import { fileAccess } from "./adapter.ts";

const FIXTURES = join(import.meta.dir, "..", "fixtures");
const window: Window = { from: new Date("2026-12-09T10:00:00Z"), to: new Date("2026-12-09T11:00:00Z") };
const MODIFIED = new Date("2026-12-09T12:00:00Z");
const NOW = new Date("2026-12-10T00:00:00Z");

let root: string;
let worktree: string;
let elsewhere: string;
let n = 0;

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "pf-capture-")));
  worktree = join(root, "work", "tree");
  elsewhere = join(root, "work", "elsewhere");
  await mkdir(worktree, { recursive: true });
  await mkdir(elsewhere, { recursive: true });
});
afterAll(() => rm(root, { recursive: true, force: true }));

async function newHome(): Promise<string> {
  return join(root, `home-${++n}`);
}

/** Copies a fixture into the layout the coding tool uses, pointing its working directory at `cwd`. */
async function install(home: string, tool: "claude" | "codex" | "omp", fixture: string, cwd: string, id: string, mtime = MODIFIED): Promise<string> {
  const text = (await readFile(join(FIXTURES, tool, `${fixture}.jsonl`), "utf8")).replaceAll("{{WORKTREE}}", cwd).replaceAll("{{OTHER}}", cwd);
  const slug = worktree.replaceAll("/", "-");
  const path =
    tool === "claude"
      ? join(home, ".claude", "projects", slug, `${id}.jsonl`)
      : tool === "codex"
        ? join(home, ".codex", "sessions", "2026", "12", "09", `rollout-2026-12-09T09-00-00-${id}.jsonl`)
        : join(home, ".omp", "agent", "sessions", slug, `2026-12-09T09-00-00-000Z_${id}.jsonl`);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
  await utimes(path, mtime, mtime);
  return path;
}

function keysDeep(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) v.forEach((x) => keysDeep(x, out));
  else if (typeof v === "object" && v !== null) {
    for (const [k, x] of Object.entries(v)) {
      out.push(k);
      keysDeep(x, out);
    }
  }
  return out;
}

function expectValid(s: CapturedSession): void {
  for (const m of s.models) expect(check(ModelUsage, m)).toEqual({ ok: true, value: m });
  expect(check(Friction, s.friction).ok).toBe(true);
  expect(keysDeep(s).filter((k) => k.toLowerCase().includes("cost"))).toEqual([]);
}

interface Expectation {
  tool: "claude" | "codex" | "omp";
  id: string;
  transcriptId: string;
  models: Record<string, { requests: number; input: number; output: number; cache_read: number; cache_write: number; reasoning: number }>;
  model: string;
  last: string;
  tools: Record<string, number>;
  subagents: number;
  skills: string[];
  active: number;
  started: string;
  wholeStart: string;
  wholeEnd: string;
  ended: string;
  friction: Friction;
}

const expectations: Expectation[] = [
  {
    tool: "claude",
    id: "11111111-aaaa-4bbb-8ccc-000000000001",
    transcriptId: "11111111-aaaa-4bbb-8ccc-000000000001",
    models: {
      "claude-sonnet-5-5": { requests: 5, input: 128, output: 155, cache_read: 12600, cache_write: 500, reasoning: 0 },
      "claude-opus-5-5": { requests: 1, input: 7, output: 70, cache_read: 0, cache_write: 100, reasoning: 0 },
    },
    model: "claude-sonnet-5-5",
    last: "claude-opus-5-5",
    tools: { bash: 3, skill: 1, task: 1, edit: 1 },
    subagents: 1,
    skills: ["shopify"],
    active: 431,
    started: "2026-12-09T10:05:00Z",
    wholeStart: "2026-12-09T09:00:00Z",
    wholeEnd: "2026-12-09T12:00:00Z",
    ended: "2026-12-09T10:20:10Z",
    friction: { human_turns: 2, interruptions: 1, tool_errors: 3, permission_denials: 1, compactions: 1, fail_loops: 1 },
  },
  {
    tool: "codex",
    id: "019e0000-aaaa-7bbb-8ccc-000000000002",
    transcriptId: "019e0000-aaaa-7bbb-8ccc-000000000002",
    models: {
      "gpt-5-codex": { requests: 4, input: 1100, output: 900, cache_read: 4100, cache_write: 0, reasoning: 240 },
      "gpt-5-mini": { requests: 1, input: 700, output: 100, cache_read: 100, cache_write: 0, reasoning: 20 },
    },
    model: "gpt-5-codex",
    last: "gpt-5-mini",
    tools: { exec_command: 3, apply_patch: 1 },
    subagents: 0,
    skills: [],
    active: 462,
    started: "2026-12-09T10:05:00Z",
    wholeStart: "2026-12-09T09:00:00Z",
    wholeEnd: "2026-12-09T12:00:10Z",
    ended: "2026-12-09T10:20:10Z",
    friction: { human_turns: 2, interruptions: 1, tool_errors: 3, permission_denials: 1, compactions: 1, fail_loops: 1 },
  },
  {
    tool: "omp",
    id: "omp-session-0001",
    transcriptId: "omp-session-0001",
    models: {
      "claude-sonnet-5-5": { requests: 5, input: 128, output: 155, cache_read: 12600, cache_write: 500, reasoning: 15 },
      "claude-opus-5-5": { requests: 2, input: 27, output: 78, cache_read: 100, cache_write: 100, reasoning: 22 },
    },
    model: "claude-sonnet-5-5",
    last: "claude-opus-5-5",
    tools: { bash: 3, read: 1, task: 1, edit: 1 },
    subagents: 2,
    skills: ["shopify"],
    active: 430,
    started: "2026-12-09T10:05:00Z",
    wholeStart: "2026-12-09T09:00:05Z",
    wholeEnd: "2026-12-09T12:00:00Z",
    ended: "2026-12-09T10:20:10Z",
    friction: { human_turns: 2, interruptions: 1, tool_errors: 3, permission_denials: 0, compactions: 1, fail_loops: 1 },
  },
];

for (const x of expectations) {
  describe(x.tool, () => {
    test("two models: per-model counts, model with most requests, timings, tools, friction", async () => {
      const home = await newHome();
      const path = await install(home, x.tool, "main", worktree, x.id);
      const [s, ...rest] = await captureSessions(worktree, window, { home });
      expect(rest).toEqual([]);
      if (!s) throw new Error("no session captured");
      expect(s.transcriptId).toBe(x.transcriptId);
      expect(s.transcriptPath).toBe(path);
      const bytes = await readFile(path);
      expect(s.bytes).toBe(bytes.length);
      expect(s.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
      expect(Object.fromEntries(s.models.map(({ model, ...u }) => [model, u]))).toEqual(x.models);
      expect(s.model).toBe(x.model);
      expect(s.started_at).toBe(x.started);
      expect(s.ended_at).toBe(x.ended);
      expect(s.active_seconds).toBe(x.active);
      expect(s.tools).toEqual(x.tools);
      expect(s.subagents).toBe(x.subagents);
      expect(s.skills).toEqual(x.skills);
      expect(s.friction).toEqual(x.friction);
      expectValid(s);
    });

    test("windowing drops records before and after the window", async () => {
      const home = await newHome();
      const path = await install(home, x.tool, "main", worktree, x.id);
      const whole = await importTranscript(path);
      expect(whole.started_at).toBe(x.wholeStart);
      expect(whole.ended_at).toBe(x.wholeEnd);
      const total = (s: CapturedSession) => s.models.reduce((a, m) => a + m.requests, 0);
      const inWindow = await importTranscript(path, window);
      expect(total(whole)).toBe(total(inWindow) + 2);
      expect(inWindow.started_at).toBe(x.started);

      const before = await importTranscript(path, { from: new Date("2026-12-09T08:00:00Z"), to: new Date("2026-12-09T09:30:00Z") });
      expect(before.models.every((m) => m.requests === 1)).toBe(true);
      expect(before.ended_at?.slice(11, 13)).toBe("09");

      const after = await importTranscript(path, { from: new Date("2026-12-09T11:30:00Z"), to: new Date("2026-12-09T13:00:00Z") });
      expect(after.models).toHaveLength(1);
      expect(after.models[0]?.model).toBe(x.last);
      expect(after.models[0]?.requests).toBe(1);
      expect(after.started_at?.slice(11, 13)).toBe("12");

      const empty = await importTranscript(path, { from: new Date("2026-12-09T14:00:00Z"), to: new Date("2026-12-09T15:00:00Z") });
      expect(empty).toMatchObject({ started_at: null, ended_at: null, active_seconds: 0, model: null, models: [], tools: {} });
    });

    test("a transcript with no records inside the window is not captured", async () => {
      const home = await newHome();
      await install(home, x.tool, "main", worktree, x.id);
      const late = { from: new Date("2026-12-09T14:00:00Z"), to: new Date("2026-12-09T15:00:00Z") };
      expect(await captureSessions(worktree, late, { home })).toEqual([]);
    });

    test("ignores a transcript recorded for another working directory, whatever its slug", async () => {
      const home = await newHome();
      await install(home, x.tool, "other", elsewhere, `${x.id}-other`);
      expect(await captureSessions(worktree, window, { home })).toEqual([]);
      expect(await liveModel(worktree, { home, now: NOW })).toBeNull();
      await install(home, x.tool, "main", worktree, x.id);
      const found = await captureSessions(worktree, window, { home });
      expect(found.map((s) => s.transcriptId)).toEqual([x.transcriptId]);
    });

    test("matches the working directory through symlinks", async () => {
      const home = await newHome();
      await install(home, x.tool, "main", worktree, x.id);
      const link = join(root, `link-${n}`);
      await symlink(worktree, link);
      expect(await captureSessions(link, window, { home })).toHaveLength(1);
    });

    test("does not open transcripts last modified more than a day before the window", async () => {
      const home = await newHome();
      const old = new Date("2026-12-01T00:00:00Z");
      await install(home, x.tool, "main", worktree, x.id, old);
      expect(await captureSessions(worktree, window, { home })).toEqual([]);
      const edge = new Date(window.from.getTime() - 23 * 3600 * 1000);
      await install(home, x.tool, "main", worktree, x.id, edge);
      expect(await captureSessions(worktree, window, { home })).toHaveLength(1);
    });

    test("liveModel returns the model of the last request after a mid-session change", async () => {
      const home = await newHome();
      await install(home, x.tool, "main", worktree, x.id);
      expect(await liveModel(worktree, { home, now: NOW })).toBe(x.last);
    });

    test("importTranscript detects the format from the content, not the path", async () => {
      const home = await newHome();
      const path = await install(home, x.tool, "main", worktree, x.id);
      const renamed = join(root, `renamed-${n}.dat`);
      await writeFile(renamed, await readFile(path));
      const s = await importTranscript(renamed, window);
      expect(s.transcriptId).toBe(x.transcriptId);
      expect(s.models.map((m) => m.model).sort()).toEqual(Object.keys(x.models).sort());
    });
  });
}

describe("liveModel across tools", () => {
  test("uses the most recently modified transcript for the worktree", async () => {
    const home = await newHome();
    await install(home, "claude", "main", worktree, "11111111-aaaa-4bbb-8ccc-000000000001", new Date("2026-12-09T12:00:00Z"));
    await install(home, "codex", "main", worktree, "019e0000-aaaa-7bbb-8ccc-000000000002", new Date("2026-12-09T13:00:00Z"));
    expect(await liveModel(worktree, { home, now: NOW })).toBe("gpt-5-mini");
    await install(home, "omp", "main", worktree, "omp-session-0001", new Date("2026-12-09T14:00:00Z"));
    expect(await liveModel(worktree, { home, now: NOW })).toBe("claude-opus-5-5");
    await install(home, "claude", "main", worktree, "11111111-aaaa-4bbb-8ccc-000000000001", new Date("2026-12-09T15:00:00Z"));
    expect(await liveModel(worktree, { home, now: NOW })).toBe("claude-opus-5-5");
  });

  test("captureSessions returns one session per transcript from every tool, oldest first", async () => {
    const home = await newHome();
    await install(home, "claude", "main", worktree, "11111111-aaaa-4bbb-8ccc-000000000001");
    await install(home, "codex", "main", worktree, "019e0000-aaaa-7bbb-8ccc-000000000002");
    await install(home, "omp", "main", worktree, "omp-session-0001");
    const found = await captureSessions(worktree, window, { home });
    expect(found.map((s) => s.transcriptId).sort()).toEqual(["019e0000-aaaa-7bbb-8ccc-000000000002", "11111111-aaaa-4bbb-8ccc-000000000001", "omp-session-0001"]);
    found.forEach(expectValid);
  });

  test("home defaults to PF_TRANSCRIPT_HOME", async () => {
    const home = await newHome();
    await install(home, "omp", "main", worktree, "omp-session-0001");
    const saved = process.env.PF_TRANSCRIPT_HOME;
    const savedNow = process.env.PF_NOW;
    process.env.PF_TRANSCRIPT_HOME = home;
    process.env.PF_NOW = NOW.toISOString();
    try {
      expect(await captureSessions(worktree, window)).toHaveLength(1);
      expect(await liveModel(worktree)).toBe("claude-opus-5-5");
    } finally {
      if (saved === undefined) delete process.env.PF_TRANSCRIPT_HOME;
      else process.env.PF_TRANSCRIPT_HOME = saved;
      if (savedNow === undefined) delete process.env.PF_NOW;
      else process.env.PF_NOW = savedNow;
    }
  });
});

describe("copilot", () => {
  const path = join(FIXTURES, "copilot", "session.json");

  test("import yields timings, tool counts and friction with no model", async () => {
    const s = await importTranscript(path, window);
    expect(s.transcriptId).toBe("cp-session-0001");
    expect(s.model).toBeNull();
    expect(s.models).toEqual([]);
    expect(s.started_at).toBe("2026-12-09T10:00:00Z");
    expect(s.ended_at).toBe("2026-12-09T10:30:10Z");
    expect(s.active_seconds).toBe(100);
    expect(s.tools).toEqual({ bash: 4, str_replace_editor: 2 });
    expect(s.subagents).toBe(0);
    expect(s.skills).toEqual([]);
    expect(s.friction).toEqual({ human_turns: 1, interruptions: 0, tool_errors: 3, permission_denials: 1, compactions: 0, fail_loops: 1 });
    expect(s.bytes).toBe((await readFile(path)).length);
    expectValid(s);
  });

  test("without a window the whole file counts", async () => {
    const s = await importTranscript(path);
    expect(s.ended_at).toBe("2026-12-09T12:00:00Z");
  });

  test("is never found by working directory", async () => {
    const home = await newHome();
    const dir = join(home, ".copilot", "history-session-state");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "session_x.json"), await readFile(path));
    expect(await captureSessions(worktree, window, { home })).toEqual([]);
    expect(await liveModel(worktree, { home, now: NOW })).toBeNull();
  });
});

describe("importTranscript", () => {
  test("rejects an unrecognised file", async () => {
    const bad = join(root, "unknown.jsonl");
    await writeFile(bad, '{"hello":"world"}\n{"type":"other"}\n');
    await expect(importTranscript(bad)).rejects.toThrow(/unrecognised/);
    const text = join(root, "plain.txt");
    await writeFile(text, "not json at all");
    await expect(importTranscript(text)).rejects.toThrow(Error);
  });
});

describe("liveModel reads as little as possible", () => {
  const hour = 3600 * 1000;
  const at = (hoursAgo: number) => new Date(NOW.getTime() - hoursAgo * hour);

  async function claudeFile(home: string, name: string, cwd: string, mtime: Date, filler = 0): Promise<string> {
    const slug = cwd.replaceAll("/", "-");
    const path = join(home, ".claude", "projects", slug, `${name}.jsonl`);
    await mkdir(dirname(path), { recursive: true });
    const first = JSON.stringify({ type: "user", sessionId: name, cwd, timestamp: "2026-12-09T10:00:00.000Z", message: { role: "user", content: "hi" } });
    const reply = JSON.stringify({
      type: "assistant",
      sessionId: name,
      cwd,
      timestamp: "2026-12-09T10:00:05.000Z",
      message: { id: `m-${name}`, role: "assistant", model: `model-${name}`, content: [], usage: { input_tokens: 1, output_tokens: 1 } },
    });
    const pad = filler > 0 ? `${JSON.stringify({ type: "queue-operation", pad: "x".repeat(filler) })}\n` : "";
    await writeFile(path, `${first}\n${pad}${reply}\n`);
    await utimes(path, mtime, mtime);
    return path;
  }

  test("stops at the newest matching transcript and never reads non-matching or stale files in full", async () => {
    const home = await newHome();
    const newerOther = await claudeFile(home, "newer-other", elsewhere, at(1), 3 * 1024 * 1024);
    const match = await claudeFile(home, "match", worktree, at(2));
    const olderOthers: string[] = [];
    for (let i = 0; i < 20; i++) olderOthers.push(await claudeFile(home, `older-other-${i}`, elsewhere, at(3 + i), 200 * 1024));
    const stale = await claudeFile(home, "stale-match", worktree, at(24 * 8));
    const codexOther = await install(home, "codex", "other", elsewhere, "019e0000-aaaa-7bbb-8ccc-000000000009", at(1.5));
    const ompOther = await install(home, "omp", "other", elsewhere, "omp-session-0009", at(2.5));

    const wholeReads: string[] = [];
    const headReads: { path: string; bytes: number }[] = [];
    const { whole, head } = fileAccess;
    fileAccess.whole = (path) => {
      wholeReads.push(path);
      return whole(path);
    };
    fileAccess.head = (path, bytes) => {
      headReads.push({ path, bytes });
      return head(path, bytes);
    };
    try {
      expect(await liveModel(worktree, { home, now: NOW })).toBe("model-match");
    } finally {
      fileAccess.whole = whole;
      fileAccess.head = head;
    }

    expect(wholeReads).toEqual([match]);
    const touched = new Set(headReads.map((r) => r.path));
    expect(touched).toEqual(new Set([newerOther, codexOther, match]));
    expect(headReads.some((r) => olderOthers.includes(r.path) || r.path === stale || r.path === ompOther)).toBe(false);
    expect(Math.max(...headReads.map((r) => r.bytes))).toBeLessThanOrEqual(32 * 1024);
  });

  test("falls through to the next matching transcript when the newest has no model, and ignores files older than seven days", async () => {
    const home = await newHome();
    const empty = join(home, ".claude", "projects", worktree.replaceAll("/", "-"), "empty.jsonl");
    await mkdir(dirname(empty), { recursive: true });
    await writeFile(empty, `${JSON.stringify({ type: "user", sessionId: "empty", cwd: worktree, timestamp: "2026-12-09T10:00:00.000Z", message: { role: "user", content: "hi" } })}\n`);
    await utimes(empty, at(1), at(1));
    await claudeFile(home, "older", worktree, at(5));
    expect(await liveModel(worktree, { home, now: NOW })).toBe("model-older");
    await claudeFile(home, "older", worktree, at(24 * 8));
    expect(await liveModel(worktree, { home, now: NOW })).toBeNull();
  });
});
