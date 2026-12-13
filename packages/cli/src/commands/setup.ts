import { existsSync } from "node:fs";
import { mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { Factory, VERSION, driverIdentity, git, initFactory, publishFactory, readAssignment, resolveFactoryRemote } from "@pf/core";
import { CodeRepoLink, check } from "@pf/schema";
import type { Command } from "commander";
import { parse as parseYaml, stringify } from "yaml";
import { currentBinding, worktreeRoot } from "../context.ts";
import { AGENT_INSTRUCTIONS, SKILL_BODY, SKILL_DESCRIPTION, SKILL_FORK_FRONT_MATTER } from "../instructions/agent.ts";
import { PF_VERIFY_WORKFLOW } from "../instructions/pf-verify.ts";
import { CliError, EXIT, print, table } from "../output.ts";

const BEGIN = "<!-- pf:begin -->";
const END = "<!-- pf:end -->";

async function readIfExists(path: string): Promise<string | null> {
  return existsSync(path) ? readFile(path, "utf8") : null;
}

async function write(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

/** `existing` with the pf block replaced, or the block appended; the rest is untouched. */
function withInstructionBlock(existing: string | null): string {
  const block = `${BEGIN}\n${AGENT_INSTRUCTIONS.trimEnd()}\n${END}\n`;
  if (existing === null || existing.trim() === "") return block;
  const start = existing.indexOf(BEGIN);
  const end = existing.indexOf(END, start + 1);
  if (start !== -1 && end !== -1) {
    const after = existing.slice(end + END.length).replace(/^\n/, "");
    return `${existing.slice(0, start)}${block}${after}`;
  }
  return `${existing.replace(/\n*$/, "\n")}\n${block}`;
}

function skillFile(): string {
  return `---\nname: pf\ndescription: ${JSON.stringify(SKILL_DESCRIPTION)}\n${SKILL_FORK_FRONT_MATTER}\n---\n\n${SKILL_BODY}`;
}

/** The existing `.pf.yml` as a mapping, so fields pf does not set (the `verify` list) survive. */
async function readLinkFields(path: string): Promise<Record<string, unknown>> {
  const text = await readIfExists(path);
  if (text === null) return {};
  const doc: unknown = parseYaml(text, { schema: "core" });
  if (doc === null || doc === undefined) return {};
  if (typeof doc !== "object" || Array.isArray(doc)) throw new CliError(`${path} is not a YAML mapping.`);
  return { ...doc };
}

interface LinkOptions {
  repo: string;
  factory?: string;
  claudeSkill?: boolean;
  ci?: boolean;
}

async function link(opts: LinkOptions): Promise<string[]> {
  const cwd = process.cwd();
  const root = (await worktreeRoot(cwd)) ?? cwd;
  const factory = opts.factory || process.env.PF_FACTORY;
  if (!factory) throw new CliError("Give the project factory remote with --factory <url> (or set PF_FACTORY).", EXIT.usage);

  const linkPath = join(root, ".pf.yml");
  const fields = await readLinkFields(linkPath);
  const next = check(CodeRepoLink, { ...fields, factory, repo: opts.repo });
  if (!next.ok) throw new CliError(`.pf.yml would be invalid:\n  ${next.errors.join("\n  ")}`);
  await write(linkPath, stringify({ ...next.value }, { lineWidth: 0 }));
  const files = [linkPath];

  const agentsPath = join(root, "AGENTS.md");
  await write(agentsPath, withInstructionBlock(await readIfExists(agentsPath)));
  files.push(agentsPath);

  // .agents/skills is the folder the Agent Skills convention shares between coding tools.
  const skillPath = join(root, ".agents", "skills", "pf", "SKILL.md");
  await write(skillPath, skillFile());
  files.push(skillPath);

  // Claude Code only reads .claude/skills, so it gets a link to the same folder rather than a second copy.
  if (opts.claudeSkill || existsSync(join(root, ".claude"))) {
    const claudeLink = join(root, ".claude", "skills", "pf");
    await mkdir(dirname(claudeLink), { recursive: true });
    await rm(claudeLink, { recursive: true, force: true });
    await symlink(join("..", "..", ".agents", "skills", "pf"), claudeLink, "dir");
    files.push(claudeLink);
  }
  if (opts.ci) {
    const workflowPath = join(root, ".github", "workflows", "pf-verify.yml");
    await write(workflowPath, PF_VERIFY_WORKFLOW);
    files.push(workflowPath);
  }
  return files.map((f) => relative(root, f));
}

interface DoctorCheck {
  name: string;
  ok: boolean;
  detail: string;
}

async function attempt<T>(name: string, fn: () => Promise<{ value: T; detail: string }>): Promise<{ check: DoctorCheck; value: T | null }> {
  try {
    const { value, detail } = await fn();
    return { check: { name, ok: true, detail }, value };
  } catch (err) {
    return { check: { name, ok: false, detail: err instanceof Error ? err.message : String(err) }, value: null };
  }
}

async function doctor(): Promise<DoctorCheck[]> {
  const cwd = process.cwd();
  const checks: DoctorCheck[] = [{ name: "pf", ok: true, detail: VERSION }];
  const gitCheck = await attempt("git", async () => {
    const version = (await git(["--version"], { cwd })).stdout.trim();
    return { value: version, detail: version };
  });
  checks.push(gitCheck.check);
  checks.push((await attempt("driver identity", async () => ({ value: null, detail: await driverIdentity(cwd) }))).check);

  const resolved = await attempt("project factory", async () => {
    const { remote } = await resolveFactoryRemote(cwd);
    return { value: remote, detail: remote };
  });
  checks.push(resolved.check);
  const remote = resolved.value;
  if (remote === null) return checks;

  checks.push(
    (
      await attempt("project factory reachable", async () => {
        await git(["ls-remote", "--heads", remote], { cwd });
        return { value: null, detail: "the remote answers" };
      })
    ).check,
  );
  const clone = await attempt("managed clone", async () => {
    const factory = await Factory.open(remote);
    return { value: factory, detail: factory.dir };
  });
  checks.push(clone.check);

  const bound = await currentBinding(cwd).catch(() => null);
  if (bound && bound.binding.factory === remote && clone.value) {
    const { binding } = bound;
    const name = `${binding.story}/${binding.task}`;
    const dir = clone.value.dir;
    checks.push(
      (
        await attempt("worktree assignment", async () => {
          const current = await readAssignment(dir, binding.story, binding.task);
          if (!current) throw new Error(`the assignment on ${name} no longer exists`);
          if (current.commit !== binding.commit) throw new Error(`${name} is now held by ${current.payload.driver}`);
          return { value: null, detail: `this worktree holds ${name}` };
        })
      ).check,
    );
  } else {
    checks.push({ name: "worktree assignment", ok: true, detail: "this worktree is not bound to a task" });
  }
  return checks;
}

export function registerSetup(program: Command): void {
  program
    .command("init")
    .description("Create a project factory in <dir> and optionally publish it to a remote.")
    .argument("<dir>", "directory for the new project factory")
    .requiredOption("--project <name>", "project name")
    .option("--remote <url>", "git remote to publish the project factory to")
    .action(async (dir: string, opts: { project: string; remote?: string }) => {
      const target = resolve(dir);
      const driver = await driverIdentity(process.cwd());
      await initFactory(target, { project: opts.project, driver });
      if (opts.remote) await publishFactory(target, opts.remote);
      print({ dir: target, remote: opts.remote ?? null }, `Created project factory ${opts.project} in ${target}${opts.remote ? ` and published it to ${opts.remote}` : ""}.`);
    });

  program
    .command("link")
    .description("Link this code repo to a project factory and install the agent instructions.")
    .requiredOption("--repo <name>", "this repo's name in factory.yml")
    .option("--factory <url>", "project factory remote URL (default: PF_FACTORY)")
    .option("--claude-skill", "also link the skill into .claude/skills/pf for Claude Code")
    .option("--ci", "also install the post-merge verification workflow in .github/workflows")
    .action(async (opts: LinkOptions) => {
      const files = await link(opts);
      print({ files }, `Linked this repo to the project factory. Wrote:\n${files.map((f) => `  ${f}`).join("\n")}`);
    });

  program
    .command("doctor")
    .description("Check that pf can work from here.")
    .action(async () => {
      const checks = await doctor();
      print({ checks }, () => table(checks.map((c) => [c.ok ? "ok" : "failed", c.name, c.detail])));
      if (checks.some((c) => !c.ok)) process.exitCode = EXIT.error;
    });
}
