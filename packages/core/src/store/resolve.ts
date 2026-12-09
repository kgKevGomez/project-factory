import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { check, CodeRepoLink } from "@pf/schema";
import { parse as parseYaml, stringify } from "yaml";
import { git } from "../git.ts";

const LINK_FILE = ".pf.yml";

function findLinkFile(cwd: string): string | null {
  let dir = resolve(cwd);
  for (;;) {
    const candidate = join(dir, LINK_FILE);
    if (existsSync(candidate)) return candidate;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

function readLink(path: string): CodeRepoLink {
  let value: unknown;
  try {
    value = parseYaml(readFileSync(path, "utf8"), { schema: "core" });
  } catch (e) {
    throw new Error(`${path} cannot be read: ${(e as Error).message}`);
  }
  const r = check(CodeRepoLink, value);
  if (!r.ok) throw new Error(`${path} is invalid:\n  ${r.errors.join("\n  ")}`);
  return r.value;
}

/** The `.pf.yml` nearest to `cwd` walking up, or null. */
export function readCodeRepoLink(cwd: string): CodeRepoLink | null {
  const path = findLinkFile(cwd);
  return path ? readLink(path) : null;
}

/** Write `.pf.yml` at the root of a code repo. */
export function writeCodeRepoLink(repoRoot: string, link: CodeRepoLink): void {
  const l = check(CodeRepoLink, link);
  if (!l.ok) throw new Error(`.pf.yml is invalid:\n  ${l.errors.join("\n  ")}`);
  writeFileSync(join(repoRoot, LINK_FILE), stringify({ factory: l.value.factory, repo: l.value.repo }, { lineWidth: 0 }));
}

export async function resolveFactoryRemote(cwd: string): Promise<{ remote: string; repo: string | null }> {
  const link = readCodeRepoLink(cwd);
  const fromEnv = process.env.PF_FACTORY;
  if (fromEnv) return { remote: fromEnv, repo: link?.repo ?? null };
  if (link) return { remote: link.factory, repo: link.repo };

  const top = await git(["rev-parse", "--show-toplevel"], { cwd, allowFail: true });
  const root = top.stdout.trim();
  if (top.code === 0 && root && existsSync(join(root, "factory.yml"))) {
    const origin = await git(["remote", "get-url", "origin"], { cwd: root, allowFail: true });
    if (origin.code === 0 && origin.stdout.trim()) return { remote: origin.stdout.trim(), repo: null };
  }
  throw new Error(
    "No project factory is linked to this directory. Add a .pf.yml with `factory: <project factory remote URL>` and `repo: <this repo's name in factory.yml>` at the repo root, or set PF_FACTORY.",
  );
}
