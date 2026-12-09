// Test helper for the Work and Records command groups.
// Run directly (`bun testkit-work.ts <args>`) it is a pf program with only those groups registered.
import { mkdir, mkdtemp, realpath, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Command, CommanderError } from "commander";
import { stringify } from "yaml";
import {
  Factory,
  initFactory,
  publishFactory,
  storyDirName,
  writeConfig,
  writeStory,
  writeTask,
} from "@pf/core";
import type { FactoryConfig, FactoryState, TaskPr } from "@pf/schema";
import { EXIT, reportError, setJsonMode } from "../output.ts";
import { registerRecords } from "./records.ts";
import { registerWork } from "./work.ts";

function addJsonOption(cmd: Command): void {
  cmd.option("--json", "print the result as JSON");
  for (const sub of cmd.commands) addJsonOption(sub);
}

async function main(): Promise<void> {
  const program = new Command("pf").exitOverride();
  registerWork(program);
  registerRecords(program);
  addJsonOption(program);
  program.hook("preAction", (_root, action) => setJsonMode(Boolean(action.optsWithGlobals().json)));
  try {
    await program.parseAsync(process.argv);
    process.exit(process.exitCode ?? EXIT.ok);
  } catch (err) {
    if (err instanceof CommanderError) process.exit(err.exitCode === 0 ? 0 : EXIT.usage);
    process.exit(reportError(err));
  }
}

if (import.meta.main) await main();

const ENTRY = join(import.meta.dir, "testkit-work.ts");
export const T0 = Date.parse("2026-12-09T10:00:00Z");
export const at = (minute: number): string => `${new Date(T0 + minute * 60_000).toISOString().slice(0, 19)}Z`;
export const ANA = "ana@acme.test";
export const BEN = "ben@acme.test";
const SEEDER = "seed@acme.test";

export interface Run {
  code: number;
  stdout: string;
  stderr: string;
  /** Parsed stdout, or null when it was not JSON. */
  json: Record<string, unknown> | null;
}

export interface RunOptions {
  driver?: string;
  cwd: string;
  /** Minutes after T0 (the clock for this run). */
  minute?: number;
  env?: Record<string, string>;
  /** Pass `--json` (default true). */
  json?: boolean;
}

export interface SeedTask {
  id: string;
  title?: string;
  covers?: string[];
  blocked_by?: string[];
  repo?: string | null;
  areas?: string[];
  prs?: TaskPr[];
  closed?: boolean;
}

export interface SeedStory {
  id: string;
  title?: string;
  priority?: number;
  ready?: boolean;
  acs?: number;
  depends_on?: string[];
  tasks?: SeedTask[];
}

export interface World {
  root: string;
  remote: string;
  /** Transcript home that holds nothing unless a test puts transcripts there. */
  home: string;
  cache(driver: string): string;
  run(args: string[], opts: RunOptions): Promise<Run>;
  /** Add stories (and optionally replace the factory config) in one commit to the project factory. */
  seed(stories: SeedStory[], config?: Partial<FactoryConfig>): Promise<void>;
  /** The project factory as a reader sees it now, assignments included. */
  state(): Promise<FactoryState>;
  /** Working tree of the seeding clone of the project factory, refreshed by `state()`. */
  clone(): Promise<string>;
  /** A code repo linked to the project factory, with one commit dated before every test clock. */
  codeRepo(name: string, opts?: { repo?: string; verify?: { story: string; ac: string; command: string }[] }): Promise<string>;
  /** A fresh empty directory under the world's root. */
  dir(name: string): Promise<string>;
}

export async function sh(cmd: string[], cwd: string, env: Record<string, string> = {}): Promise<{ code: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(cmd, { cwd, env: { ...process.env, ...env }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  return { code, stdout, stderr };
}

export async function must(cmd: string[], cwd: string, env: Record<string, string> = {}): Promise<string> {
  const r = await sh(cmd, cwd, env);
  if (r.code !== 0) throw new Error(`${cmd.join(" ")} failed (${r.code}): ${r.stderr || r.stdout}`);
  return r.stdout.trim();
}

/** Commit everything in `cwd` with a fixed committer date. */
export async function commitAll(cwd: string, message: string, date: string): Promise<void> {
  const env = { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date, GIT_AUTHOR_NAME: "dev", GIT_AUTHOR_EMAIL: "dev@acme.test", GIT_COMMITTER_NAME: "dev", GIT_COMMITTER_EMAIL: "dev@acme.test" };
  await must(["git", "add", "-A"], cwd, env);
  await must(["git", "-c", "commit.gpgsign=false", "commit", "-q", "-m", message], cwd, env);
}

export async function makeWorld(): Promise<World> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "pf-work-")));
  const remote = join(root, "factory.git");
  const home = join(root, "empty-home");
  await mkdir(home, { recursive: true });
  const seedDir = join(root, "seed");
  await initFactory(seedDir, { project: "Acme", driver: SEEDER });
  await must(["git", "init", "-q", "--bare", "-b", "main", remote], root);
  await publishFactory(seedDir, remote);

  const cache = (driver: string): string => join(root, `cache-${driver.split("@")[0]}`);
  let seeder: Promise<Factory> | undefined;
  const factory = (): Promise<Factory> => {
    seeder ??= Factory.open(remote, { cacheRoot: join(root, "cache-seed") });
    return seeder;
  };
  let repos = 0;

  return {
    root,
    remote,
    home,
    cache,
    async run(args, opts) {
      const driver = opts.driver ?? ANA;
      const env = {
        PF_NOW: at(opts.minute ?? 0),
        PF_TRANSCRIPT_HOME: home,
        PF_FACTORY: "",
        PF_PR_STATES_FILE: "",
        PF_DRIVER: driver,
        PF_CACHE_DIR: cache(driver),
        PF_HOST: `${driver.split("@")[0]}-host`,
        ...opts.env,
      };
      const r = await sh(["bun", ENTRY, ...args, ...(opts.json === false ? [] : ["--json"])], opts.cwd, env);
      let json: Record<string, unknown> | null = null;
      try {
        const parsed: unknown = r.stdout.trim() ? JSON.parse(r.stdout) : null;
        json = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
      } catch {
        json = null;
      }
      return { ...r, json };
    },
    async seed(stories, config) {
      const f = await factory();
      await f.write("seed: stories", SEEDER, (dir) => {
        if (config) writeConfig(dir, { schema: 1, project: "Acme", repos: [{ name: "api" }], areas: [], ...config });
        for (const s of stories) {
          const title = s.title ?? `Story ${s.id}`;
          const dirName = storyDirName(s.id, title);
          const acs = Array.from({ length: s.acs ?? 1 }, (_, i) => ({ id: `ac-${i + 1}`, text: `Criterion ${i + 1}`, verify: "automated" as const }));
          const stamp = { by: SEEDER, at: "2026-12-01T09:00:00Z" };
          writeStory(
            dir,
            dirName,
            {
              schema: 1,
              id: s.id,
              title,
              author: SEEDER,
              created: "2026-12-01",
              priority: s.priority ?? 2,
              discovery: [],
              depends_on: s.depends_on ?? [],
              repos: [],
              acceptance: acs,
              open_questions: [],
              ready: s.ready === false ? null : stamp,
              signoff: null,
              cancelled: null,
            },
            "Context.",
          );
          for (const t of s.tasks ?? []) {
            writeTask(
              dir,
              dirName,
              {
                schema: 1,
                id: t.id,
                title: t.title ?? `Task ${t.id}`,
                covers: t.covers ?? [],
                blocked_by: t.blocked_by ?? [],
                repo: t.repo ?? null,
                impacted_areas: t.areas ?? [],
                prs: t.prs ?? [],
                closed: t.closed ? { at: "2026-12-08T10:00:00Z", by: SEEDER, outcome: "done" } : null,
              },
              "",
            );
          }
        }
      });
    },
    async state() {
      return (await factory()).load();
    },
    async clone() {
      return (await factory()).dir;
    },
    async codeRepo(name, opts = {}) {
      const dir = join(root, `code-${name}-${++repos}`);
      await mkdir(dir, { recursive: true });
      await must(["git", "init", "-q", "-b", "main"], dir);
      await writeFile(join(dir, ".pf.yml"), stringify({ factory: remote, repo: opts.repo ?? "api", ...(opts.verify ? { verify: opts.verify } : {}) }));
      await writeFile(join(dir, "README.md"), "# api\n");
      await commitAll(dir, "init", "2026-12-01T09:00:00Z");
      return dir;
    },
    async dir(name) {
      const dir = join(root, name);
      await mkdir(dir, { recursive: true });
      return dir;
    },
  };
}

export interface TranscriptRequest {
  minute: number;
  model: string;
  input: number;
  output: number;
}

/** Put a Claude Code transcript for `worktree` under the world's transcript home. */
export async function installTranscript(world: World, worktree: string, sessionId: string, requests: TranscriptRequest[]): Promise<string> {
  const slug = worktree.replaceAll("/", "-");
  const path = join(world.home, ".claude", "projects", slug, `${sessionId}.jsonl`);
  const lines: string[] = [];
  const base = { sessionId, cwd: worktree, gitBranch: "main", isSidechain: false, userType: "external", version: "9.9.9" };
  const first = requests[0];
  if (first) {
    lines.push(JSON.stringify({ ...base, type: "user", uuid: `${sessionId}-u`, parentUuid: null, timestamp: new Date(T0 + first.minute * 60_000 - 1000).toISOString(), message: { role: "user", content: "Do the task" } }));
  }
  requests.forEach((r, i) => {
    lines.push(
      JSON.stringify({
        ...base,
        type: "assistant",
        uuid: `${sessionId}-a${i}`,
        parentUuid: null,
        timestamp: new Date(T0 + r.minute * 60_000).toISOString(),
        requestId: `req-${i}`,
        message: {
          id: `msg-${i}`,
          role: "assistant",
          type: "message",
          model: r.model,
          content: [{ type: "text", text: "ok" }],
          usage: { input_tokens: r.input, output_tokens: r.output, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
        },
      }),
    );
  });
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${lines.join("\n")}\n`);
  const modified = new Date(T0 + 60 * 60_000);
  await utimes(path, modified, modified);
  return path;
}
