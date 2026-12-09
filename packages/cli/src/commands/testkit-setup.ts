// Test helper for the Setup, Discovery, Stories, Planning and Output command groups.
// Run directly (`bun testkit-setup.ts <args>`) it is a pf program with only those groups registered.
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command, CommanderError } from "commander";
import { EXIT, reportError, setJsonMode } from "../output.ts";
import { registerDiscovery } from "./discovery.ts";
import { registerFeatures } from "./features.ts";
import { registerOutput } from "./output.ts";
import { registerPlanning } from "./planning.ts";
import { registerSetup } from "./setup.ts";
import { registerStories } from "./stories.ts";

function addJsonOption(cmd: Command): void {
  cmd.option("--json", "print the result as JSON");
  for (const sub of cmd.commands) addJsonOption(sub);
}

async function main(): Promise<void> {
  const program = new Command("pf").exitOverride();
  registerSetup(program);
  registerDiscovery(program);
  registerFeatures(program);
  registerStories(program);
  registerPlanning(program);
  registerOutput(program);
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

const ENTRY = join(import.meta.dir, "testkit-setup.ts");
export const T0 = "2026-12-09T10:00:00Z";

export interface Run {
  code: number;
  stdout: string;
  stderr: string;
  /** Parsed stdout, or null when it was not JSON. */
  json: Record<string, unknown> | null;
}

export interface RunOptions {
  driver?: string;
  cwd?: string;
  env?: Record<string, string>;
  /** Pass `--json` (default true). */
  json?: boolean;
}

export interface World {
  root: string;
  /** Bare remote of the project factory. */
  remote: string;
  /** Managed clone cache of a driver. */
  cache(driver: string): string;
  run(args: string[], opts?: RunOptions): Promise<Run>;
  /** A fresh empty directory under the world's root. */
  dir(name: string): Promise<string>;
}

export async function sh(cmd: string[], cwd: string, env: Record<string, string> = {}): Promise<{ code: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(cmd, { cwd, env: { ...process.env, ...env }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  return { code, stdout, stderr };
}

export async function must(cmd: string[], cwd: string): Promise<string> {
  const r = await sh(cmd, cwd);
  if (r.code !== 0) throw new Error(`${cmd.join(" ")} failed (${r.code}): ${r.stderr || r.stdout}`);
  return r.stdout.trim();
}

/** A temp directory holding a bare remote and an empty transcript home; nothing outside it is touched. */
export async function makeWorld(): Promise<World> {
  const root = await mkdtemp(join(tmpdir(), "pf-setup-"));
  const remote = join(root, "factory.git");
  const home = join(root, "home");
  await mkdir(home, { recursive: true });
  await must(["git", "init", "-q", "--bare", "-b", "main", remote], root);
  const cache = (driver: string) => join(root, `cache-${driver}`);
  return {
    root,
    remote,
    cache,
    dir: async (name) => {
      const d = join(root, name);
      await mkdir(d, { recursive: true });
      return d;
    },
    run: async (args, opts = {}) => {
      const driver = opts.driver ?? "ana";
      const env = {
        PF_NOW: T0,
        PF_TRANSCRIPT_HOME: home,
        PF_FACTORY: remote,
        PF_PR_STATES_FILE: "",
        PF_DRIVER: `${driver}@acme.test`,
        PF_CACHE_DIR: cache(driver),
        PF_HOST: `${driver}-laptop`,
        ...opts.env,
      };
      const r = await sh(["bun", ENTRY, ...args, ...(opts.json === false ? [] : ["--json"])], opts.cwd ?? root, env);
      let json: Run["json"] = null;
      try {
        const parsed: unknown = r.stdout.trim() ? JSON.parse(r.stdout) : null;
        json = parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
      } catch {
        json = null;
      }
      return { ...r, json };
    },
  };
}

export function str(value: unknown, key: string): string {
  const v = value !== null && typeof value === "object" ? Reflect.get(value, key) : undefined;
  return typeof v === "string" ? v : "";
}

export function items(value: unknown, key: string): unknown[] {
  const v = value !== null && typeof value === "object" ? Reflect.get(value, key) : undefined;
  return Array.isArray(v) ? v : [];
}
