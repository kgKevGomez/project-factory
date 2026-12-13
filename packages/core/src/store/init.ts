import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { git, identityEnv } from "../git.ts";
import { SETUP_PF_ACTION } from "../toolkit.ts";
import { writeConfig } from "./write.ts";

/** Runs in the project factory itself, on its own checkout, so it needs no access to any other repository. */
export const VALIDATE_WORKFLOW = `name: validate
on:
  push:
    branches: [main]
jobs:
  validate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: ${SETUP_PF_ACTION}
      - run: pf validate --dir .
`;

/** Create a project factory repository at `dir` with one commit on main. No remote. */
export async function initFactory(dir: string, opts: { project: string; driver: string }): Promise<void> {
  await mkdir(dir, { recursive: true });
  await git(["init", "-b", "main"], { cwd: dir });
  writeConfig(dir, { schema: 1, project: opts.project, repos: [], areas: [] });
  await mkdir(join(dir, "discovery"), { recursive: true });
  await mkdir(join(dir, "stories"), { recursive: true });
  await mkdir(join(dir, ".github", "workflows"), { recursive: true });
  await writeFile(join(dir, "discovery", ".gitkeep"), "");
  await writeFile(join(dir, "stories", ".gitkeep"), "");
  await writeFile(join(dir, ".github", "workflows", "validate.yml"), VALIDATE_WORKFLOW);
  await git(["add", "-A"], { cwd: dir });
  await git(["-c", "commit.gpgsign=false", "commit", "-m", "pf: init project factory"], { cwd: dir, env: identityEnv(opts.driver) });
}

/** Add `remote` as origin and push main. */
export async function publishFactory(dir: string, remote: string): Promise<void> {
  await git(["remote", "add", "origin", remote], { cwd: dir });
  await git(["push", "-u", "origin", "main"], { cwd: dir });
}
