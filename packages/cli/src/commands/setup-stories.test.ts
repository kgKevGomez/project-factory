import { beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { lstat, mkdir, readFile, readdir, readlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Factory, loadState, startAssignment, writeEvidence, writeTask } from "@pf/core";
import { DiscoveryExport, ProjectExport, StoryExport, check } from "@pf/schema";
import type { FactoryState } from "@pf/schema";
import { AGENT_INSTRUCTIONS, SKILL_BODY } from "../instructions/agent.ts";
import { PF_VERIFY_WORKFLOW } from "../instructions/pf-verify.ts";
import { type World, items, makeWorld, must, str } from "./testkit-setup.ts";

let w: World;
let dir = 0;

async function codeRepo(name: string): Promise<string> {
  const d = await w.dir(`code-${name}-${dir++}`);
  await must(["git", "init", "-q", "-b", "main"], d);
  return d;
}

async function state(driver = "ana"): Promise<FactoryState> {
  return (await Factory.open(w.remote, { cacheRoot: w.cache(driver) })).load();
}

async function ok(args: string[], driver = "ana"): Promise<Record<string, unknown>> {
  const r = await w.run(args, { driver });
  if (r.code !== 0 || !r.json) throw new Error(`pf ${args.join(" ")} exited ${r.code}: ${r.stderr || r.stdout}`);
  return r.json;
}

/** A ready story with one automated AC and one manual AC. */
async function newStory(title: string, extra: string[] = []): Promise<string> {
  const j = await ok(["story", "new", "--title", title, "--ac", "It works", "--ac-manual", "It looks right", ...extra]);
  return str(j, "id");
}

beforeAll(async () => {
  w = await makeWorld();
  const init = await w.run(["init", join(w.root, "factory"), "--project", "Demo", "--remote", w.remote], { cwd: w.root });
  expect(init.code).toBe(0);
}, 60_000);

describe("init and link", () => {
  test("init --remote publishes a main branch", async () => {
    const heads = await must(["git", "ls-remote", w.remote, "refs/heads/main"], w.root);
    expect(heads).toContain("refs/heads/main");
    expect((await state()).config.project).toBe("Demo");
  });

  test("link writes .pf.yml, AGENTS.md and the skill, and replaces only its own block", async () => {
    const repo = await codeRepo("api");
    const first = await w.run(["link", "--repo", "api", "--factory", w.remote, "--claude-skill", "--ci"], { cwd: repo });
    expect(first.code).toBe(0);
    expect(items(first.json, "files")).toEqual([".pf.yml", "AGENTS.md", ".agents/skills/pf/SKILL.md", ".claude/skills/pf", ".github/workflows/pf-verify.yml"]);

    const link = await readFile(join(repo, ".pf.yml"), "utf8");
    expect(link).toContain("repo: api");
    expect(link).toContain(w.remote);
    const agents = await readFile(join(repo, "AGENTS.md"), "utf8");
    expect(agents).toContain(AGENT_INSTRUCTIONS.trimEnd());
    expect(agents).toContain("`pf` skill in a separate agent context");
    // The commands live in the skill, so they stay out of the context that does the task.
    expect(agents).not.toContain("pf evidence add");
    const skill = await readFile(join(repo, ".agents", "skills", "pf", "SKILL.md"), "utf8");
    expect(skill).toMatch(/^---\nname: pf\ndescription: ".+"\ncontext: fork\nbackground: false\n---\n/);
    expect(skill).toContain(SKILL_BODY);
    for (const literal of ["pf tasks --ready-to-start", "pf start", "--accept-overlap", "--take-over", "pf plan attach", "pf pr link", "pf evidence add", "pf finish --outcome"]) {
      expect(skill).toContain(literal);
    }
    // Every request the AGENTS.md block tells the agent to send has a step in the skill.
    const requests = [...agents.matchAll(/`(next|start|plan|pr|evidence|finish)\b/g)].map((m) => m[1]);
    expect(new Set(requests)).toEqual(new Set(["next", "start", "plan", "pr", "evidence", "finish"]));
    for (const step of new Set(requests)) expect(skill).toMatch(new RegExp(`^### ${step}\\b`, "m"));
    expect(await readlink(join(repo, ".claude", "skills", "pf"))).toBe(join("..", "..", ".agents", "skills", "pf"));
    expect(await readFile(join(repo, ".claude", "skills", "pf", "SKILL.md"), "utf8")).toBe(skill);
    expect(await readFile(join(repo, ".github", "workflows", "pf-verify.yml"), "utf8")).toBe(PF_VERIFY_WORKFLOW);

    const verify = [{ story: "s-1234", ac: "ac-1", command: "bun test" }];
    await writeFile(join(repo, ".pf.yml"), `${link}verify:\n  - story: s-1234\n    ac: ac-1\n    command: bun test\n`);
    const edited = agents.replace(/<!-- pf:begin -->[\s\S]*<!-- pf:end -->/, (block) => `${block.slice(0, 20)}STALE TEXT\n<!-- pf:end -->`);
    await writeFile(join(repo, "AGENTS.md"), `# House rules\n\nBe kind.\n\n${edited}\n## Tail\n\nKeep me.\n`);

    const second = await w.run(["link", "--repo", "api", "--factory", w.remote], { cwd: repo });
    expect(second.code).toBe(0);
    const after = await readFile(join(repo, "AGENTS.md"), "utf8");
    expect(after).toContain("# House rules\n\nBe kind.");
    expect(after).toContain("## Tail\n\nKeep me.");
    expect(after).not.toContain("STALE TEXT");
    expect(after.split("<!-- pf:begin -->")).toHaveLength(2);
    expect(after).toContain(AGENT_INSTRUCTIONS.trimEnd());
    const relinked = await readFile(join(repo, ".pf.yml"), "utf8");
    expect(relinked).toContain("command: bun test");
    expect(verify).toHaveLength(1);
  });

  test("link always writes the skill to .agents/skills and links it for Claude Code only when asked or when .claude exists", async () => {
    const plain = await codeRepo("plain");
    await w.run(["link", "--repo", "api", "--factory", w.remote], { cwd: plain });
    expect(existsSync(join(plain, ".agents", "skills", "pf", "SKILL.md"))).toBe(true);
    expect(existsSync(join(plain, ".claude"))).toBe(false);

    const withClaude = await codeRepo("claude");
    const old = join(withClaude, ".claude", "skills", "pf");
    await mkdir(old, { recursive: true });
    await writeFile(join(old, "SKILL.md"), "an older copy written as a real directory\n");
    await w.run(["link", "--repo", "api", "--factory", w.remote], { cwd: withClaude });
    expect((await lstat(old)).isSymbolicLink()).toBe(true);
    expect(await readFile(join(old, "SKILL.md"), "utf8")).toContain(SKILL_BODY);
  });

  test("the CI template on disk is the embedded text", async () => {
    expect(await readFile(join(import.meta.dir, "..", "..", "templates", "pf-verify.yml"), "utf8")).toBe(PF_VERIFY_WORKFLOW);
  });
});

describe("discovery and stories", () => {
  test("discovery new and story new are read back with the right fields", async () => {
    const d = await ok(["discovery", "new", "--title", "Billing interview", "--kind", "interview", "--date", "2026-12-01", "--stakeholder", "Ana Ruiz:Finance lead", "--stakeholder", "Bo"]);
    expect(str(d, "id")).toBe("d-2026-12-01-billing-interview");
    const s = await ok(["story", "new", "--title", "Export invoices", "--priority", "1", "--ac", "Download CSV", "--ac-manual", "Currency is right", "--ac", "Fast", "--discovery", str(d, "id"), "--question", "Which format?", "--repo", "api"]);
    const st = await state();
    const disc = st.discovery.find((x) => x.front.id === str(d, "id"));
    expect(disc?.front).toMatchObject({ kind: "interview", date: "2026-12-01", author: "ana@acme.test", stakeholders: [{ name: "Ana Ruiz", role: "Finance lead" }, { name: "Bo" }] });
    expect(disc?.body.startsWith("# Billing interview\n")).toBe(true);
    expect(disc?.body).toContain("## Open questions");

    const story = st.stories.find((x) => x.front.id === str(s, "id"));
    expect(story?.front).toMatchObject({
      title: "Export invoices",
      author: "ana@acme.test",
      created: "2026-12-09",
      priority: 1,
      discovery: [str(d, "id")],
      open_questions: ["Which format?"],
      repos: ["api"],
      ready: null,
    });
    expect(story?.front.acceptance).toEqual([
      { id: "ac-1", text: "Download CSV", verify: "automated" },
      { id: "ac-2", text: "Fast", verify: "automated" },
      { id: "ac-3", text: "Currency is right", verify: "manual" },
    ]);
    expect(story?.body).toContain("## Context");
    expect(story?.body).toContain("## Out of scope");
  });

  test("story new takes its body from --body-file and defaults the priority to 2", async () => {
    const file = join(w.root, "body.md");
    await writeFile(file, "## Why\n\nBecause.\n");
    const s = await ok(["story", "new", "--title", "With a body", "--body-file", file]);
    const story = (await state()).stories.find((x) => x.front.id === str(s, "id"));
    expect(story?.body).toBe("## Why\n\nBecause.\n");
    expect(story?.front.priority).toBe(2);
  });

  test("story ready stamps a story and fails on a story without ACs", async () => {
    const empty = await ok(["story", "new", "--title", "No criteria"]);
    const bad = await w.run(["story", "ready", str(empty, "id")]);
    expect(bad.code).toBe(1);
    expect(bad.json?.failed).toEqual(["At least one acceptance criterion"]);

    const id = await newStory("Ready me");
    const good = await ok(["story", "ready", id]);
    expect(good.ready).toEqual({ by: "ana@acme.test", at: "2026-12-09T10:00:00Z" });
    const story = (await state()).stories.find((x) => x.front.id === id);
    expect(story?.front.ready?.by).toBe("ana@acme.test");
    expect(story?.body).toContain("## Context");
  });

  test("story show --json is the story export; story cancel stamps cancelled", async () => {
    const id = await newStory("Show me");
    const shown = await ok(["story", "show", id]);
    expect(check(StoryExport, shown).ok).toBe(true);
    expect(shown.status).toBe("draft");
    expect(items(shown, "acceptance")).toHaveLength(2);
    const human = await w.run(["story", "show", id], { json: false });
    expect(human.stdout).toContain("Definition of Ready");

    const cancelled = await ok(["story", "cancel", id]);
    expect(str(cancelled.cancelled, "by")).toBe("ana@acme.test");
    expect((await ok(["story", "show", id])).status).toBe("cancelled");
  });

  test("status groups stories by derived status with task counts", async () => {
    const draft = await newStory("Status draft");
    const ready = await newStory("Status ready");
    await ok(["story", "ready", ready]);
    await ok(["task", "add", ready, "--title", "One"]);
    await ok(["task", "add", ready, "--title", "Two"]);
    await ok(["task", "close", `${ready}/t2`]);
    const j = await ok(["status"]);
    const byId = (id: string) => items(j, "stories").find((s) => str(s, "id") === id) as Record<string, unknown>;
    expect(byId(draft)).toMatchObject({ status: "draft", tasks: {} });
    expect(byId(ready)).toMatchObject({ status: "in_progress", tasks: { open: 1, done: 1 } });
    const human = await w.run(["status"], { json: false });
    expect(human.stdout).toMatch(/draft\n/);
    expect(human.stdout).toContain(ready);
  });
});

describe("features", () => {
  test("feature new writes features/<id>.md, refuses an existing id and bad input", async () => {
    const f = await ok(["feature", "new", "--title", "Invoice export", "--target-date", "2026-12-31"]);
    expect(f).toMatchObject({ id: "f-invoice-export", title: "Invoice export", target_date: "2026-12-31" });
    const rec = (await state()).features.find((x) => x.front.id === "f-invoice-export");
    expect(rec?.front).toEqual({ schema: 1, id: "f-invoice-export", title: "Invoice export", target_date: "2026-12-31", author: "ana@acme.test", created: "2026-12-09" });

    const again = await w.run(["feature", "new", "--title", "Invoice export"]);
    expect(again.code).toBe(1);
    expect(str(again.json, "error")).toContain("already exists");
    const badDate = await w.run(["feature", "new", "--title", "Dates", "--target-date", "2026-02-30"]);
    expect(badDate.code).toBe(2);

    const custom = await ok(["feature", "new", "--title", "Something else", "--id", "plain"]);
    expect(str(custom, "id")).toBe("f-plain");
    expect((await state()).features.find((x) => x.front.id === "f-plain")?.front.target_date).toBeNull();
  });

  test("feature set changes the title and the target date and removes it with --no-target-date", async () => {
    await ok(["feature", "new", "--title", "Set me", "--target-date", "2026-12-20"]);
    await ok(["feature", "set", "f-set-me", "--title", "Set me later"]);
    let rec = (await state()).features.find((x) => x.front.id === "f-set-me");
    expect(rec?.front).toMatchObject({ title: "Set me later", target_date: "2026-12-20" });
    await ok(["feature", "set", "f-set-me", "--target-date", "2027-01-15"]);
    expect(((await state()).features.find((x) => x.front.id === "f-set-me"))?.front.target_date).toBe("2027-01-15");
    await ok(["feature", "set", "f-set-me", "--no-target-date"]);
    rec = (await state()).features.find((x) => x.front.id === "f-set-me");
    expect(rec?.front).toMatchObject({ title: "Set me later", target_date: null });
    expect((await w.run(["feature", "set", "f-set-me"])).code).toBe(2);
    const unknown = await w.run(["feature", "set", "f-nope", "--title", "x"]);
    expect(unknown.code).toBe(1);
    expect(str(unknown.json, "error")).toContain("pf feature list");
  });

  test("stories join and leave a Feature; unknown Features are refused; list, show, status and export carry it", async () => {
    await ok(["feature", "new", "--title", "Grouped", "--target-date", "2026-12-15"]);
    const inFeature = await newStory("In a Feature", ["--feature", "f-grouped"]);
    const later = await newStory("Joins later");
    expect((await state()).stories.find((x) => x.front.id === inFeature)?.front.feature).toBe("f-grouped");

    const bad = await w.run(["story", "new", "--title", "Nope", "--feature", "f-missing"]);
    expect(bad.code).toBe(1);
    expect(str(bad.json, "error")).toContain("pf feature list");
    const badSet = await w.run(["story", "feature", later, "f-missing"]);
    expect(badSet.code).toBe(1);
    expect((await w.run(["story", "feature", later])).code).toBe(2);
    expect((await w.run(["story", "feature", later, "f-grouped", "--none"])).code).toBe(2);

    await ok(["story", "feature", later, "f-grouped"]);
    expect((await state()).stories.find((x) => x.front.id === later)?.front.feature).toBe("f-grouped");
    expect((await ok(["story", "show", later])).feature).toBe("f-grouped");
    const human = await w.run(["story", "show", later], { json: false });
    expect(human.stdout).toContain("Feature f-grouped: Grouped");
    expect(items(await ok(["status"]), "stories").find((x) => str(x, "id") === later)).toMatchObject({ feature: "f-grouped" });

    const list = items(await ok(["feature", "list"]), "features").find((x) => str(x, "id") === "f-grouped");
    expect(list).toEqual({ id: "f-grouped", title: "Grouped", target_date: "2026-12-15", stories: 2, done: 0 });
    await ok(["story", "cancel", later]);
    expect(items(await ok(["feature", "list"]), "features").find((x) => str(x, "id") === "f-grouped")).toMatchObject({ stories: 1 });

    await ok(["story", "feature", inFeature, "--none"]);
    expect((await state()).stories.find((x) => x.front.id === inFeature)?.front.feature).toBeUndefined();
    expect((await ok(["story", "show", inFeature])).feature).toBeNull();
    expect((await w.run(["validate"])).code).toBe(0);
  });
});

describe("planning", () => {
  test("task add numbers tasks and records --covers, --blocked-by, --repo and --area", async () => {
    const id = await newStory("Planning");
    const t1 = await ok(["task", "add", id, "--title", "First", "--covers", "ac-1,ac-2", "--repo", "api", "--area", "db", "--area", "api"]);
    expect(t1).toEqual({ story: id, task: "t1" });
    const t2 = await ok(["task", "add", id, "--title", "Second", "--blocked-by", "t1"]);
    expect(t2.task).toBe("t2");
    const story = (await state()).stories.find((s) => s.front.id === id);
    expect(story?.tasks.map((t) => t.front)).toMatchObject([
      { id: "t1", title: "First", covers: ["ac-1", "ac-2"], blocked_by: [], repo: "api", impacted_areas: ["db", "api"], prs: [], closed: null },
      { id: "t2", title: "Second", covers: [], blocked_by: ["t1"], repo: null, impacted_areas: [] },
    ]);
    const bad = await w.run(["task", "add", id, "--title", "Bad", "--covers", "ac-9"]);
    expect(bad.code).toBe(1);
    const planning = (await state()).assignments.filter((a) => a.payload.story === id);
    expect(planning).toEqual([]);
  });

  test("two drivers adding tasks at once get different IDs", async () => {
    const id = await newStory("Concurrent");
    await state("ben");
    const add = async (driver: string, title: string): Promise<string> => {
      for (let attempt = 0; attempt < 20; attempt++) {
        const r = await w.run(["task", "add", id, "--title", title], { driver });
        if (r.code === 0) return str(r.json, "task");
        if (r.code !== 4) throw new Error(`task add exited ${r.code}: ${r.stderr}`);
        await Bun.sleep(100);
      }
      throw new Error("planning assignment never freed");
    };
    const ids = await Promise.all([add("ana", "From ana"), add("ben", "From ben")]);
    expect(ids.sort()).toEqual(["t1", "t2"]);
    const story = (await state()).stories.find((s) => s.front.id === id);
    expect(story?.tasks.map((t) => t.front.id)).toEqual(["t1", "t2"]);
  }, 60_000);

  test("task edit keeps the handoff notes; drop and close set closed", async () => {
    const id = await newStory("Editing");
    const notes = join(w.root, "notes.md");
    await writeFile(notes, "Left off at the parser.\n");
    await ok(["task", "add", id, "--title", "Original", "--covers", "ac-1", "--body-file", notes]);
    await ok(["task", "add", id, "--title", "Other"]);
    await ok(["task", "add", id, "--title", "Third"]);

    const edited = await ok(["task", "edit", `${id}/t1`, "--title", "Renamed", "--covers", "ac-2", "--blocked-by", "t2", "--repo", "web", "--area", "ui"]);
    expect(edited).toEqual({ story: id, task: "t1" });
    await ok(["task", "drop", `${id}/t2`]);
    await ok(["task", "close", `${id}/t3`]);

    const story = (await state()).stories.find((s) => s.front.id === id);
    const [t1, t2, t3] = story?.tasks ?? [];
    expect(t1?.front).toMatchObject({ title: "Renamed", covers: ["ac-2"], blocked_by: ["t2"], repo: "web", impacted_areas: ["ui"], closed: null });
    expect(t1?.body).toBe("Left off at the parser.\n");
    expect(t2?.front.closed).toEqual({ at: "2026-12-09T10:00:00Z", by: "ana@acme.test", outcome: "dropped" });
    expect(t3?.front.closed?.outcome).toBe("done");

    const again = await w.run(["task", "close", `${id}/t3`]);
    expect(again.code).toBe(1);
    const none = await w.run(["task", "edit", `${id}/t1`]);
    expect(none.code).toBe(2);
  });

  test("task edit --blocked-by refuses a dependency cycle", async () => {
    const id = await newStory("Cycles");
    await ok(["task", "add", id, "--title", "A"]);
    await ok(["task", "add", id, "--title", "B", "--blocked-by", "t1"]);
    await ok(["task", "add", id, "--title", "C", "--blocked-by", "t2"]);
    const direct = await w.run(["task", "edit", `${id}/t1`, "--blocked-by", "t2"]);
    expect(direct.code).toBe(1);
    expect(String(direct.json?.error)).toContain("t1 -> t2 -> t1");
    const indirect = await w.run(["task", "edit", `${id}/t1`, "--blocked-by", "t3"]);
    expect(indirect.code).toBe(1);
    expect(String(indirect.json?.error)).toContain("t1 -> t3 -> t2 -> t1");
    const story = (await state()).stories.find((s) => s.front.id === id);
    expect(story?.tasks[0]?.front.blocked_by).toEqual([]);
    expect((await w.run(["task", "edit", `${id}/t3`, "--blocked-by", "t1"])).code).toBe(0);
  });

  test("task drop and close release an inactive assignment and refuse a live one", async () => {
    const id = await newStory("Inactive");
    await ok(["task", "add", id, "--title", "Stale"]);
    await ok(["task", "add", id, "--title", "Busy"]);
    const factory = await Factory.open(w.remote, { cacheRoot: w.cache("ana") });
    const startAt = async (task: string, at: string): Promise<void> => {
      const before = process.env.PF_NOW;
      process.env.PF_NOW = at;
      try {
        await startAssignment(factory.dir, { story: id, task, driver: "ben@acme.test", worktree: "/wt/ben", lifetimeMinutes: 60 });
      } finally {
        if (before === undefined) delete process.env.PF_NOW;
        else process.env.PF_NOW = before;
      }
    };
    await startAt("t1", "2026-12-09T07:00:00Z");
    await startAt("t2", "2026-12-09T09:59:00Z");

    const busy = await w.run(["task", "close", `${id}/t2`]);
    expect(busy.code).toBe(1);
    expect(busy.json?.held_by).toBe("ben@acme.test");

    const closed = await ok(["task", "close", `${id}/t1`]);
    expect(closed).toMatchObject({ outcome: "done", released_inactive_assignment: true });
    const refs = (await state()).assignments.filter((a) => a.payload.story === id).map((a) => a.payload.task);
    expect(refs).toEqual(["t2"]);

    const plain = await ok(["task", "add", id, "--title", "Plain"]);
    const dropped = await ok(["task", "drop", `${id}/${str(plain, "task")}`]);
    expect(dropped.released_inactive_assignment).toBe(false);
  });
});

describe("signoff", () => {
  test("fails with the failed checks listed, succeeds once they pass", async () => {
    const id = await newStory("Signoff");
    await ok(["story", "ready", id]);
    await ok(["task", "add", id, "--title", "Build", "--covers", "ac-1,ac-2"]);

    const refused = await w.run(["story", "signoff", id]);
    expect(refused.code).toBe(1);
    expect(refused.json?.failed).toEqual(["Every task is closed", "Every acceptance criterion is verified after merge"]);
    expect(String(refused.json?.error)).toContain("Every task is closed");

    const factory = await Factory.open(w.remote, { cacheRoot: w.cache("ana") });
    await factory.write("test: close the task and verify", "ana@acme.test", async (root) => {
      const story = (await loadState(root)).stories.find((s) => s.front.id === id);
      if (!story) throw new Error("story missing");
      const task = story.tasks[0];
      if (!task) throw new Error("task missing");
      writeTask(root, story.dir, { ...task.front, prs: [{ url: "https://example.test/pr/1", merged_sha: "abc1234" }], closed: { at: "2026-12-09T10:00:00Z", by: "ana@acme.test", outcome: "done" } }, task.body);
      for (const ac of ["ac-1", "ac-2"]) {
        writeEvidence(root, story.dir, {
          schema: 1,
          id: `${ac}-0a0a`,
          story: id,
          ac,
          kind: "manual_check",
          statement: "Checked after merge",
          repo: null,
          commit: null,
          stage: "post_merge",
          produced_by: { type: "human", session: null, who: "ana@acme.test" },
          command: null,
          exit_code: null,
          output_sha256: null,
          artifact: null,
          confirms: null,
          created_at: "2026-12-09T10:00:00Z",
        });
      }
    });

    const signed = await ok(["story", "signoff", id]);
    expect(signed.signoff).toEqual({ by: "ana@acme.test", at: "2026-12-09T10:00:00Z" });
    expect((await ok(["story", "show", id])).status).toBe("done");
  });
});

describe("validate and export", () => {
  test("validate --dir exits 0 on a clean checkout and 1 on a broken task file", async () => {
    const checkout = join(w.root, "checkout");
    await must(["git", "clone", "-q", w.remote, checkout], w.root);
    const clean = await w.run(["validate", "--dir", join(w.root, "factory")], { env: { PF_FACTORY: "" } });
    expect(clean.code).toBe(0);
    expect(clean.json).toEqual({ problems: [] });
    const warned = await w.run(["validate", "--dir", checkout], { env: { PF_FACTORY: "" } });
    expect(warned.code).toBe(0);
    expect(items(warned.json, "problems").every((p) => str(p, "severity") === "warning")).toBe(true);

    const story = (await readdir(join(checkout, "stories"))).find((n) => n.startsWith("s-"));
    expect(story).toBeDefined();
    await mkdir(join(checkout, "stories", story ?? "", "tasks"), { recursive: true });
    await writeFile(join(checkout, "stories", story ?? "", "tasks", "t9.md"), "---\nid: nope\n---\n");
    const broken = await w.run(["validate", "--dir", checkout], { env: { PF_FACTORY: "" } });
    expect(broken.code).toBe(1);
    const problems = items(broken.json, "problems");
    expect(problems.some((p) => str(p, "path").endsWith("tasks/t9.md") && str(p, "severity") === "error")).toBe(true);
  });

  test("validate on the managed clone passes for records written by pf", async () => {
    const r = await w.run(["validate"]);
    expect(r.code).toBe(0);
  });

  test("export --out writes project.json, stories/<id>.json and discovery.json that match the export schemas", async () => {
    const out = join(w.root, "export");
    const r = await ok(["export", "--out", out]);
    const files = items(r, "files").map(String);
    expect(files).toContain("project.json");
    expect(files).toContain("discovery.json");
    const storyFiles = files.filter((f) => f.startsWith("stories/"));
    expect(storyFiles.length).toBeGreaterThan(3);

    const read = async (f: string): Promise<unknown> => JSON.parse(await readFile(join(out, f), "utf8"));
    expect(check(ProjectExport, await read("project.json")).ok).toBe(true);
    expect(check(DiscoveryExport, await read("discovery.json")).ok).toBe(true);
    for (const f of storyFiles) expect(check(StoryExport, await read(f)).ok).toBe(true);
  });
});
