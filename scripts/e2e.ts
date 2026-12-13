// End-to-end check of the pf CLI against a local bare git remote.
// Three drivers, each with their own code repo clone and their own managed clone of the project factory,
// take a story from creation to sign-off. Exits 0 only if every step behaves as SPEC.md says.
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ProjectExport, check as checkSchema, jsonSchemas } from "@pf/schema";
import Ajv from "ajv";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";

const REPO_ROOT = resolve(import.meta.dir, "..");
// PF_E2E_COMMAND runs another pf, for example the built package under Node: `PF_E2E_COMMAND="node dist/npm/pf/bin/pf.js"`.
const PF_COMMAND = process.env.PF_E2E_COMMAND?.split(" ") ?? ["bun", join(REPO_ROOT, "packages", "cli", "src", "main.ts")];
const T0 = Date.parse("2026-12-09T10:00:00Z");
const at = (minutes: number) => `${new Date(T0 + minutes * 60_000).toISOString().slice(0, 19)}Z`;

interface Driver {
  name: string;
  email: string;
  host: string;
  cache: string;
  code: string;
}

interface Run {
  code: number;
  stdout: string;
  stderr: string;
  /** Parsed stdout, or null when it was not JSON. */
  json: unknown;
}

const root = await mkdtemp(join(tmpdir(), "pf-e2e-"));
const remote = join(root, "factory.git");
const emptyHome = join(root, "empty-home");
let failures = 0;
let steps = 0;

function check(condition: unknown, message: string): void {
  if (condition) return;
  failures++;
  console.error(`    FAILED: ${message}`);
}

/** Read `a.b.0.c` out of parsed JSON; undefined when any step is missing. */
function get(value: unknown, path: string): unknown {
  let cur = value;
  for (const key of path.split(".")) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = Reflect.get(cur, key);
  }
  return cur;
}

function str(value: unknown, path: string): string {
  const v = get(value, path);
  return typeof v === "string" ? v : "";
}

function list(value: unknown, path: string): unknown[] {
  const v = get(value, path);
  return Array.isArray(v) ? v : [];
}

async function sh(cmd: string[], cwd: string, env: Record<string, string> = {}): Promise<{ code: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(cmd, { cwd, env: { ...process.env, ...env }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  return { code, stdout, stderr };
}

async function must(cmd: string[], cwd: string, env: Record<string, string> = {}): Promise<string> {
  const r = await sh(cmd, cwd, env);
  if (r.code !== 0) throw new Error(`${cmd.join(" ")} failed (${r.code}): ${r.stderr || r.stdout}`);
  return r.stdout.trim();
}

/** Run pf with --json as `driver`, from their code repo unless `cwd` is given, at the given minute. */
async function pf(driver: Driver, minute: number, args: string[], extraEnv: Record<string, string> = {}, cwd = driver.code): Promise<Run> {
  const env = {
    PF_NOW: at(minute),
    PF_TRANSCRIPT_HOME: emptyHome,
    PF_FACTORY: "",
    PF_PR_STATES_FILE: "",
    PF_DRIVER: driver.email,
    PF_CACHE_DIR: driver.cache,
    PF_HOST: driver.host,
    ...extraEnv,
  };
  const r = await sh([...PF_COMMAND, ...args, "--json"], cwd, env);
  let json: unknown = null;
  try {
    json = r.stdout.trim() ? JSON.parse(r.stdout) : null;
  } catch {
    json = null;
  }
  return { ...r, json };
}

function expectExit(r: Run, code: number, what: string): void {
  check(r.code === code, `${what}: expected exit ${code}, got ${r.code}\n      stdout: ${r.stdout.trim()}\n      stderr: ${r.stderr.trim()}`);
}

async function step(name: string, fn: () => Promise<void>): Promise<void> {
  steps++;
  const before = failures;
  console.log(`${String(steps).padStart(2)}. ${name}`);
  try {
    await fn();
  } catch (err) {
    failures++;
    console.error(`    FAILED: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
  }
  if (failures === before) console.log("    ok");
}

async function makeDriver(name: string): Promise<Driver> {
  const driver: Driver = {
    name,
    email: `${name}@acme.test`,
    host: `${name}-laptop`,
    cache: join(root, `cache-${name}`),
    code: join(root, `code-${name}`),
  };
  await mkdir(driver.code, { recursive: true });
  await must(["git", "init", "-q", "-b", "main"], driver.code);
  await writeFile(join(driver.code, "README.md"), "# api\n");
  await must(["git", "add", "."], driver.code);
  await must(["git", "-c", `user.name=${name}`, "-c", `user.email=${driver.email}`, "commit", "-q", "-m", "init"], driver.code);
  return driver;
}

/** Edit a YAML file in place. */
async function editYaml(path: string, change: (doc: Record<string, unknown>) => void): Promise<void> {
  const doc: unknown = parseYaml(await readFile(path, "utf8"));
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) throw new Error(`${path} is not a YAML mapping`);
  const fields: Record<string, unknown> = { ...doc };
  change(fields);
  await writeFile(path, stringifyYaml(fields));
}

await mkdir(emptyHome, { recursive: true });
await must(["git", "init", "-q", "--bare", "-b", "main", remote], root);
const ana = await makeDriver("ana");
const ben = await makeDriver("ben");
const cy = await makeDriver("cy");
const drivers = [ana, ben, cy];

let s1 = "";
let s2 = "";
let winner = ana;
let loser = ben;

await step("pf init creates and publishes a project factory", async () => {
  const r = await pf(ana, 0, ["init", join(root, "factory"), "--project", "E2E billing", "--remote", remote], {}, root);
  expectExit(r, 0, "init");
  const heads = await must(["git", "ls-remote", remote, "refs/heads/main"], root);
  check(heads.includes("refs/heads/main"), "the remote has a main branch after init");
});

await step("a human adds impacted areas to factory.yml by hand", async () => {
  const checkout = join(root, "human-checkout");
  await must(["git", "clone", "-q", remote, checkout], root);
  await editYaml(join(checkout, "factory.yml"), (config) => {
    config.repos = [{ name: "api" }];
    config.areas = [{ name: "database-schema", paths: ["db/migrations/**"] }, { name: "invoices-api" }, { name: "infra", description: "Deployment" }];
  });
  await must(["git", "-c", "user.name=ana", "-c", "user.email=ana@acme.test", "commit", "-q", "-am", "pf: add areas"], checkout);
  await must(["git", "push", "-q", "origin", "main"], checkout);
});

await step("pf link in each driver's code repo", async () => {
  for (const d of drivers) {
    const r = await pf(d, 1, ["link", "--repo", "api", "--factory", remote]);
    expectExit(r, 0, `link (${d.name})`);
    const agents = await readFile(join(d.code, "AGENTS.md"), "utf8");
    check(agents.includes("`pf` skill in a separate agent context"), "AGENTS.md tells the agent to hand pf steps to the skill");
    const skill = await readFile(join(d.code, ".agents", "skills", "pf", "SKILL.md"), "utf8");
    check(skill.includes("pf tasks --ready-to-start") && skill.includes("--accept-overlap"), "the pf skill carries the commands");
    check((await readFile(join(d.code, ".pf.yml"), "utf8")).includes("repo: api"), ".pf.yml written");
  }
});

await step("discovery record, two stories, tasks", async () => {
  const d = await pf(ana, 2, ["discovery", "new", "--title", "Billing interview", "--kind", "interview", "--date", "2026-12-01", "--stakeholder", "Ana Ruiz:Finance lead"]);
  expectExit(d, 0, "discovery new");
  const story = await pf(ana, 2, [
    "story", "new", "--title", "Export invoices as CSV", "--priority", "1",
    "--ac", "A finance user can download a month of invoices as CSV",
    "--ac-manual", "Amounts use the customer's currency",
    "--discovery", str(d.json, "id"), "--repo", "api", "--question", "Which date format?",
  ]);
  expectExit(story, 0, "story new");
  s1 = str(story.json, "id");
  check(/^s-[0-9a-f]{4,}$/.test(s1), `story ID looks right: ${s1}`);
  const second = await pf(ana, 2, ["story", "new", "--title", "Email the monthly export", "--ac", "The export is emailed on the first of the month", "--depends-on", s1]);
  expectExit(second, 0, "second story new");
  s2 = str(second.json, "id");

  const t1 = await pf(ana, 3, ["task", "add", s1, "--title", "CSV endpoint", "--covers", "ac-1", "--repo", "api", "--area", "database-schema", "--area", "invoices-api"]);
  const t2 = await pf(ana, 3, ["task", "add", s1, "--title", "Currency formatting", "--covers", "ac-2", "--repo", "api", "--area", "database-schema"]);
  const t3 = await pf(ana, 3, ["task", "add", s1, "--title", "Download button", "--blocked-by", "t1", "--repo", "api"]);
  const u1 = await pf(ana, 3, ["task", "add", s2, "--title", "Scheduler job", "--covers", "ac-1", "--area", "infra"]);
  for (const [r, id] of [[t1, "t1"], [t2, "t2"], [t3, "t3"], [u1, "t1"]] as const) {
    expectExit(r, 0, "task add");
    check(str(r.json, "task") === id, `task add returned ${id}, got ${str(r.json, "task")}`);
  }
});

await step("a Feature groups a story and the export carries it", async () => {
  const f = await pf(ana, 3, ["feature", "new", "--title", "Invoice export", "--target-date", "2026-12-31"]);
  expectExit(f, 0, "feature new");
  check(str(f.json, "id") === "f-invoice-export", `Feature id comes from the title, got ${str(f.json, "id")}`);
  expectExit(await pf(ana, 3, ["story", "feature", s1, "f-invoice-export"]), 0, "story feature");
  expectExit(await pf(ana, 3, ["story", "feature", s2, "f-missing"]), 1, "story feature with an unknown Feature");
  const listed = await pf(ana, 3, ["feature", "list"]);
  check(get(listed.json, "features.0.stories") === 1, `pf feature list counts the story, got ${JSON.stringify(get(listed.json, "features"))}`);
  const out = join(root, "export-feature");
  expectExit(await pf(ana, 3, ["export", "--out", out]), 0, "export");
  const project: unknown = JSON.parse(await readFile(join(out, "project.json"), "utf8"));
  check(get(project, "features.0.id") === "f-invoice-export" && get(project, "features.0.target_date") === "2026-12-31", `project.json lists the Feature, got ${JSON.stringify(get(project, "features"))}`);
  const inProject = list(project, "stories").find((x) => str(x, "id") === s1);
  check(str(inProject, "feature") === "f-invoice-export", "the story summary names its Feature");
  const second = list(project, "stories").find((x) => str(x, "id") === s2);
  check(get(second, "feature") === null, "a story without a Feature exports feature null");
  const detail: unknown = JSON.parse(await readFile(join(out, "stories", `${s1}.json`), "utf8"));
  check(str(detail, "feature") === "f-invoice-export", "the story export names its Feature");
});

await step("a draft story cannot be started; pf story ready applies the Definition of Ready", async () => {
  expectExit(await pf(ana, 4, ["start", `${s1}/t1`]), 1, "start on a draft story");
  const ready = await pf(ana, 4, ["story", "ready", s1]);
  expectExit(ready, 0, "story ready");
  check(str(ready.json, "ready.by") === ana.email, "ready stamp carries the driver");
  expectExit(await pf(ana, 4, ["story", "ready", s2]), 0, "story ready (dependent story)");
});

await step("pf tasks --ready-to-start lists only what can be started", async () => {
  const r = await pf(ana, 5, ["tasks", "--ready-to-start"]);
  expectExit(r, 0, "tasks --ready-to-start");
  const refs = list(r.json, "tasks").map((t) => `${str(t, "story")}/${str(t, "task")}`);
  check(refs.includes(`${s1}/t1`) && refs.includes(`${s1}/t2`), `t1 and t2 are ready to start: ${refs}`);
  check(!refs.includes(`${s1}/t3`), "t3 is blocked by t1");
  check(!refs.some((x) => x.startsWith(s2)), "tasks of the blocked story are left out");
  const all = await pf(ana, 5, ["tasks"]);
  check(list(all.json, "tasks").length === 4, "pf tasks lists every task");
});

await step("two drivers race pf start on one task: exactly one wins", async () => {
  const [a, b] = await Promise.all([pf(ana, 6, ["start", `${s1}/t1`]), pf(ben, 6, ["start", `${s1}/t1`])]);
  const codes = [a.code, b.code].sort();
  check(codes[0] === 0 && codes[1] === 4, `one exit 0 and one exit 4, got ${a.code} and ${b.code}\n      ${a.stderr}${b.stderr}`);
  winner = a.code === 0 ? ana : ben;
  loser = a.code === 0 ? ben : ana;
  const refs = await must(["git", "ls-remote", remote, "refs/assignments/*"], root);
  check(refs.split("\n").filter(Boolean).length === 1, "exactly one assignment ref on the remote");
  const shown = await pf(cy, 6, ["assignments"]);
  check(str(shown.json, "assignments.0.driver") === winner.email, "pf assignments shows the winner as driver");
});

await step("pf renew extends the assignment", async () => {
  const r = await pf(winner, 16, ["renew"]);
  expectExit(r, 0, "renew");
  check(str(r.json, "expires_at") === at(16 + 120), `expires two hours after the renewal, got ${str(r.json, "expires_at")}`);
  expectExit(await pf(cy, 16, ["renew"]), 1, "renew in an unbound worktree");
});

await step("take over of a live assignment is refused", async () => {
  expectExit(await pf(cy, 17, ["start", `${s1}/t1`, "--take-over"]), 4, "take over while live");
});

await step("an impacted-area overlap stops pf start until the driver accepts", async () => {
  const stopped = await pf(loser, 20, ["start", `${s1}/t2`]);
  expectExit(stopped, 3, "start with an overlap, no decision");
  const overlaps = list(stopped.json, "overlaps");
  check(
    overlaps.some((o) => str(o, "area") === "database-schema" && str(o, "with") === `${s1}/t1`),
    `overlap names the area and task: ${JSON.stringify(overlaps)}`,
  );
  const accepted = await pf(loser, 20, ["start", `${s1}/t2`, "--accept-overlap"]);
  expectExit(accepted, 0, "start --accept-overlap");
  check(str(accepted.json, "accepted_overlaps.0.by") === loser.email, "the accepting driver is recorded");
});

await step("an inactive assignment can only be replaced with --take-over", async () => {
  expectExit(await pf(cy, 200, ["start", `${s1}/t1`]), 4, "plain start on an inactive assignment");
  // t1 shares an impacted area with t2, which is in progress, so taking it over also needs the driver's decision.
  expectExit(await pf(cy, 200, ["start", `${s1}/t1`, "--take-over"]), 3, "take over without accepting the overlap");
  const taken = await pf(cy, 200, ["start", `${s1}/t1`, "--take-over", "--accept-overlap"]);
  expectExit(taken, 0, "start --take-over --accept-overlap");
  check(str(taken.json, "took_over_from") === winner.email, `took_over_from is the previous driver, got ${str(taken.json, "took_over_from")}`);
  expectExit(await pf(winner, 205, ["finish", "--outcome", "completed"]), 5, "finish by the driver who lost the assignment");
});

await step("plan, agent completion report, PR link, pf finish", async () => {
  await writeFile(join(cy.code, "plan.md"), "# Plan\n\n1. Add the endpoint.\n");
  expectExit(await pf(cy, 201, ["plan", "attach", "plan.md"]), 0, "plan attach");
  const ev = await pf(cy, 202, ["evidence", "add", s1, "--ac", "ac-1", "--kind", "test", "--statement", "CSV endpoint returns all fixture invoices", "--command", "bun test invoices", "--exit-code", "0"]);
  expectExit(ev, 0, "evidence add (agent)");
  check(get(ev.json, "pending") === true, "agent evidence is held for the completion report");
  expectExit(await pf(cy, 203, ["pr", "link", "https://github.com/acme/api/pull/41"]), 0, "pr link");
  const fin = await pf(cy, 206, ["finish", "--outcome", "completed", "--notes", "Fixture data lacked multi-currency invoices."]);
  expectExit(fin, 0, "finish");
  check(list(fin.json, "sessions").length === 1, "one session record");
  check(list(fin.json, "evidence").length === 1, "one agent completion report item filed");
  check(get(fin.json, "task_closed") === false, "task stays in review while its PR is open");
  check(list(fin.json, "missing_report_acs").length === 0, "no AC missing from the completion report");
  const refs = await must(["git", "ls-remote", remote, `refs/assignments/${s1}/t1`], root);
  check(refs === "", "the assignment ref is gone after finish");
});

await step("pf pr sync records the merge and closes the task", async () => {
  const states = join(root, "pr-states.json");
  await writeFile(states, JSON.stringify({ "https://github.com/acme/api/pull/41": { state: "merged", merged_sha: "4e7d8f4a1b2c" } }));
  const r = await pf(cy, 207, ["pr", "sync"], { PF_PR_STATES_FILE: states });
  expectExit(r, 0, "pr sync");
  check(str(r.json, "merged.0.merged_sha") === "4e7d8f4a1b2c", "merged_sha recorded");
  check(list(r.json, "closed").includes(`${s1}/t1`), "t1 closed after its PR merged");
});

await step("the other tasks are finished", async () => {
  const ev = await pf(loser, 208, ["evidence", "add", s1, "--ac", "ac-2", "--kind", "test", "--statement", "Amounts formatted per currency"]);
  expectExit(ev, 0, "evidence add (agent, t2)");
  const fin = await pf(loser, 209, ["finish", "--outcome", "completed"]);
  expectExit(fin, 0, "finish t2");
  check(get(fin.json, "task_closed") === true, "a completed task with no PR is closed");
  expectExit(await pf(winner, 210, ["start", `${s1}/t3`]), 0, "start t3 from a worktree whose old binding is stale");
  const fin3 = await pf(winner, 211, ["finish", "--outcome", "completed"]);
  expectExit(fin3, 0, "finish t3");
  expectExit(await pf(winner, 212, ["session", "rate", str(fin3.json, "sessions.0"), "--rating", "4", "--note", "Smooth"]), 0, "session rate");
});

await step("pf story signoff applies the Definition of Done", async () => {
  expectExit(await pf(ana, 220, ["story", "signoff", s1]), 1, "signoff with unverified ACs");
  await editYaml(join(cy.code, ".pf.yml"), (link) => {
    link.verify = [{ story: s1, ac: "ac-1", command: "true" }];
  });
  const verify = await pf(cy, 221, ["evidence", "verify"]);
  expectExit(verify, 0, "evidence verify");
  check(list(verify.json, "verified").length === 1, "one verified item written by the CI step");
  const human = await pf(ana, 222, ["evidence", "add", s1, "--ac", "ac-2", "--kind", "manual_check", "--statement", "Checked EUR and JPY invoices by hand", "--as", "human", "--stage", "post_merge"]);
  expectExit(human, 0, "evidence add (human)");
  const signoff = await pf(ana, 223, ["story", "signoff", s1]);
  expectExit(signoff, 0, "signoff");
  check(str(signoff.json, "signoff.by") === ana.email, "signoff stamp carries the driver");
});

await step("pf validate, status, story show, doctor", async () => {
  const v = await pf(ana, 230, ["validate"]);
  expectExit(v, 0, "validate");
  check(list(v.json, "problems").every((p) => str(p, "severity") !== "error"), `no validation errors: ${JSON.stringify(get(v.json, "problems"))}`);
  const status = await pf(ana, 230, ["status"]);
  const statusOf = (id: string) => str(list(status.json, "stories").find((s) => str(s, "id") === id), "status");
  check(statusOf(s1) === "done", `first story is done, got ${statusOf(s1)}`);
  check(statusOf(s2) === "ready", `dependent story is no longer blocked, got ${statusOf(s2)}`);
  const show = await pf(ana, 230, ["story", "show", s1]);
  const done = list(show.json, "definition_of_done");
  check(done.length === 4 && done.every((c) => get(c, "passed") === true), "every Definition of Done check passes");
  expectExit(await pf(ana, 230, ["doctor"]), 0, "doctor");
});

await step("pf export output validates against the export JSON Schemas", async () => {
  const out = join(root, "export");
  expectExit(await pf(ana, 231, ["export", "--out", out]), 0, "export");
  const ajv = new Ajv({ allErrors: true });
  const validators = {
    project: ajv.compile(JSON.parse(JSON.stringify(jsonSchemas["export-project"]))),
    story: ajv.compile(JSON.parse(JSON.stringify(jsonSchemas["export-story"]))),
    discovery: ajv.compile(JSON.parse(JSON.stringify(jsonSchemas["export-discovery"]))),
  };
  const projectText = await readFile(join(out, "project.json"), "utf8");
  const projectJson: unknown = JSON.parse(projectText);
  check(validators.project(projectJson), `project.json: ${ajv.errorsText(validators.project.errors)}`);
  const discoveryJson: unknown = JSON.parse(await readFile(join(out, "discovery.json"), "utf8"));
  check(validators.discovery(discoveryJson), `discovery.json: ${ajv.errorsText(validators.discovery.errors)}`);
  const storyFiles = await readdir(join(out, "stories"));
  check(storyFiles.length === 2, `two story files, got ${storyFiles}`);
  for (const f of storyFiles) {
    const storyJson: unknown = JSON.parse(await readFile(join(out, "stories", f), "utf8"));
    check(validators.story(storyJson), `stories/${f}: ${ajv.errorsText(validators.story.errors)}`);
  }
  const parsed = checkSchema(ProjectExport, projectJson);
  if (!parsed.ok) {
    check(false, `project.json does not match ProjectExport: ${parsed.errors.join("; ")}`);
    return;
  }
  const project = parsed.value;
  check(project.assignments.length === 0, "no assignments left");
  check(project.metrics.sessions_by_outcome.completed === 3, `three completed sessions, got ${JSON.stringify(project.metrics.sessions_by_outcome)}`);
  check(!projectText.includes("cost"), "the export carries no cost fields");
  const first = project.stories.find((s) => s.id === s1);
  check(first?.ac_states.verified === 2, `both ACs verified, got ${JSON.stringify(first?.ac_states)}`);
});

await rm(root, { recursive: true, force: true });
if (failures > 0) {
  console.error(`\ne2e: ${failures} check(s) failed in ${steps} steps`);
  process.exit(1);
}
console.log(`\ne2e: all ${steps} steps passed`);
