// Records: plan attach, pr link, pr sync, session import/rate, evidence add/verify (SPEC.md sections 6, 10 and 11).
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Command } from "commander";
import { importTranscript } from "@pf/capture";
import {
  findStory,
  iso,
  loadState,
  newEvidenceId,
  now,
  readCodeRepoLink,
  writeEvidence,
  writeRating,
  writeSession,
  writeTask,
} from "@pf/core";
import { type Evidence, EvidenceKind, EvidenceStage, type SessionOutcome } from "@pf/schema";
import { currentBinding, openContext, parseRef, parseTaskRef, worktreeRoot } from "../context.ts";
import { CliError, EXIT, print, table, warn } from "../output.ts";
import { lookupPrStates } from "../work/prstates.ts";
import {
  type PendingEvidence,
  allEvidenceIds,
  allSessionIds,
  appendPending,
  artifactReference,
  gitDir,
  headCommit,
  heldBinding,
  latestSession,
  parseOutcome,
  placeArtifact,
  requireStory,
  requireTask,
  rewriteTask,
  sessionRecord,
  sha256File,
  uniqueSessionId,
  PLAN_FILE,
} from "../work/shared.ts";

async function planAttach(file: string): Promise<void> {
  const ctx = await openContext();
  const { worktree, binding } = await heldBinding(ctx);
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    throw new CliError(`Cannot read the plan file ${file}.`);
  }
  const dest = join(await gitDir(worktree), PLAN_FILE);
  await Bun.write(dest, text);
  print({ story: binding.story, task: binding.task, plan: dest }, `Attached the plan to ${binding.story}/${binding.task}; it is filed at pf finish.`);
}

async function prLink(url: string, ref: string | undefined): Promise<void> {
  try {
    new URL(url);
  } catch {
    throw new CliError(`Not a pull request URL: ${url}`, EXIT.usage);
  }
  const ctx = await openContext();
  let target: { story: string; task: string };
  if (ref !== undefined) target = parseTaskRef(ref);
  else {
    const bound = await currentBinding(ctx.cwd);
    if (!bound) throw new CliError("This worktree is not bound to a task; name the task: pf pr link <url> <story>/<task>.");
    target = { story: bound.binding.story, task: bound.binding.task };
  }
  const name = `${target.story}/${target.task}`;
  requireTask(await ctx.factory.load(), target.story, target.task);
  let linked = false;
  await ctx.factory.write(`pf(${name}): link pull request`, ctx.driver, (dir) =>
    rewriteTask(dir, target.story, target.task, (front) => {
      if (front.prs.some((p) => p.url === url)) return front;
      linked = true;
      return { ...front, prs: [...front.prs, { url, merged_sha: null }] };
    }),
  );
  print({ story: target.story, task: target.task, url, linked }, linked ? `Linked ${url} to ${name}.` : `${url} is already linked to ${name}.`);
}

interface MergedPr {
  story: string;
  task: string;
  url: string;
  merged_sha: string;
}

async function prSync(): Promise<void> {
  const ctx = await openContext();
  const state = await ctx.factory.load();
  const urls = state.stories.flatMap((s) => s.tasks.flatMap((t) => t.front.prs.filter((p) => p.merged_sha === null).map((p) => p.url)));
  const merged: MergedPr[] = [];
  const closed: string[] = [];
  if (urls.length > 0) {
    const states = await lookupPrStates([...new Set(urls)]);
    await ctx.factory.write("pf: sync pull request states", ctx.driver, async (dir) => {
      const fresh = await loadState(dir);
      for (const story of fresh.stories) {
        for (const task of story.tasks) {
          const front = task.front;
          if (front.prs.length === 0) continue;
          let changed = false;
          const prs = front.prs.map((pr) => {
            if (pr.merged_sha !== null) return pr;
            const known = states[pr.url];
            if (!known || known.state !== "merged") return pr;
            if (known.merged_sha === null) {
              warn(`${pr.url} is merged but its merge commit is unknown; not recorded.`);
              return pr;
            }
            changed = true;
            merged.push({ story: story.front.id, task: front.id, url: pr.url, merged_sha: known.merged_sha });
            return { ...pr, merged_sha: known.merged_sha };
          });
          const allMerged = prs.every((p) => p.merged_sha !== null);
          const completed = latestSession(story, front.id)?.outcome === "completed";
          const closes = allMerged && completed && front.closed === null;
          if (!changed && !closes) continue;
          writeTask(dir, story.dir, { ...front, prs, closed: closes ? { at: iso(now()), by: ctx.driver, outcome: "done" } : front.closed }, task.body);
          if (closes) closed.push(`${story.front.id}/${front.id}`);
        }
      }
    });
  }
  print({ merged, closed }, () => {
    if (merged.length === 0 && closed.length === 0) return "No pull request was merged since the last sync.";
    const lines = merged.map((m) => `Merged ${m.url} (${m.merged_sha}) for ${m.story}/${m.task}`);
    for (const c of closed) lines.push(`Closed ${c}`);
    return lines.join("\n");
  });
}

async function sessionImport(transcript: string, ref: string, opts: { outcome?: string; notes?: string }): Promise<void> {
  const target = parseTaskRef(ref);
  const outcome: SessionOutcome = opts.outcome === undefined ? "abandoned" : parseOutcome(opts.outcome);
  const ctx = await openContext();
  const state = await ctx.factory.load();
  const { story, task } = requireTask(state, target.story, target.task);
  const captured = await importTranscript(transcript);
  if (captured.started_at === null || captured.ended_at === null) throw new CliError(`${transcript} has no records to import.`);
  const already = story.sessions.find((s) => s.task === target.task && s.transcript?.id === captured.transcriptId);
  if (already) throw new CliError(`This transcript is already recorded as session ${already.id} of ${target.story}/${target.task}.`);
  const id = uniqueSessionId(new Date(captured.started_at), captured.transcriptId, allSessionIds(state));
  const record = sessionRecord(
    {
      id,
      story: target.story,
      task: target.task,
      driver: ctx.driver,
      outcome,
      notes: opts.notes ?? null,
      assignment: { assigned_at: captured.started_at, finished_at: captured.ended_at, took_over_from: null, accepted_overlaps: [] },
      code: { repo: ctx.repo, branch: null, base: null, commits: [], prs: task.front.prs.map((p) => p.url) },
      plan: null,
      missing: [],
    },
    captured,
  );
  await ctx.factory.write(`pf(${target.story}/${target.task}): import session`, ctx.driver, (dir) => {
    writeSession(dir, story.dir, record);
  });
  print({ session: id }, `Imported session ${id} into ${target.story}/${target.task}.`);
}

async function sessionRate(id: string, opts: { rating: string; note?: string }): Promise<void> {
  const rating = Number(opts.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new CliError("--rating must be a whole number from 1 to 5.", EXIT.usage);
  const ctx = await openContext();
  const state = await ctx.factory.load();
  const story = state.stories.find((s) => s.sessions.some((x) => x.id === id));
  const session = story?.sessions.find((x) => x.id === id);
  if (!story || !session) throw new CliError(`There is no session ${id}.`);
  await ctx.factory.write(`pf(${session.story}/${session.task}): rate session`, ctx.driver, (dir) => {
    writeRating(dir, story.dir, { schema: 1, session: id, human_rating: rating, human_note: opts.note ?? null, by: ctx.driver, at: iso(now()) });
  });
  print({ session: id }, `Rated session ${id}: ${rating}/5.`);
}

interface EvidenceOptions {
  ac: string;
  kind: string;
  statement: string;
  as?: string;
  stage?: string;
  repo?: string;
  commit?: string;
  command?: string;
  exitCode?: string;
  outputFile?: string;
  artifact?: string;
  confirms?: string;
}

function oneOf<T extends string>(schema: { anyOf: readonly { const: T }[] }, value: string, flag: string): T {
  const found = schema.anyOf.map((m) => m.const).find((c) => c === value);
  if (found === undefined) throw new CliError(`${flag} must be one of ${schema.anyOf.map((m) => m.const).join(", ")}`, EXIT.usage);
  return found;
}

async function evidenceAdd(storyId: string, opts: EvidenceOptions): Promise<void> {
  parseRef(storyId);
  const kind = oneOf(EvidenceKind, opts.kind, "--kind");
  const stage = opts.stage === undefined ? "pre_merge" : oneOf(EvidenceStage, opts.stage, "--stage");
  const asOptions = ["agent", "ci", "human"] as const;
  const requested = opts.as === undefined ? undefined : asOptions.find((a) => a === opts.as);
  if (opts.as !== undefined && requested === undefined) throw new CliError(`--as must be one of ${asOptions.join(", ")}`, EXIT.usage);
  let exitCode: number | null = null;
  if (opts.exitCode !== undefined) {
    exitCode = Number(opts.exitCode);
    if (!Number.isInteger(exitCode)) throw new CliError("--exit-code must be a whole number.", EXIT.usage);
  }

  const ctx = await openContext();
  const bound = await currentBinding(ctx.cwd);
  const producer = requested ?? (bound && bound.binding.story === storyId ? "agent" : "human");
  if (producer === "agent") {
    if (!bound) throw new CliError("An agent completion report item needs a worktree bound to a task. Run `pf start` first, or use --as human.");
    if (bound.binding.story !== storyId) {
      throw new CliError(`This worktree is bound to ${bound.binding.story}/${bound.binding.task}, not to a task of ${storyId}.`);
    }
    await heldBinding(ctx);
  }

  const state = await ctx.factory.load();
  const story = requireStory(state, storyId);
  if (!story.front.acceptance.some((a) => a.id === opts.ac)) throw new CliError(`Story ${storyId} has no acceptance criterion ${opts.ac}.`);
  if (opts.confirms !== undefined && !story.evidence.some((e) => e.id === opts.confirms)) {
    throw new CliError(`Story ${storyId} has no evidence item ${opts.confirms}.`);
  }
  let outputSha: string | null = null;
  if (opts.outputFile !== undefined) {
    try {
      outputSha = await sha256File(opts.outputFile);
    } catch {
      throw new CliError(`Cannot read the output file ${opts.outputFile}.`);
    }
  }
  const item: PendingEvidence = {
    schema: 1,
    story: storyId,
    ac: opts.ac,
    kind,
    statement: opts.statement,
    repo: opts.repo ?? ctx.repo,
    commit: opts.commit ?? (await headCommit(ctx.cwd)),
    stage,
    command: opts.command ?? null,
    exit_code: exitCode,
    output_sha256: outputSha,
    artifact: opts.artifact === undefined ? null : artifactReference(opts.artifact, ctx.cwd),
    confirms: opts.confirms ?? null,
  };

  if (producer === "agent" && bound) {
    await appendPending(bound.worktree, item);
    print({ pending: true, ac: opts.ac }, `Noted evidence for ${opts.ac}; it is filed at pf finish.`);
    return;
  }
  const id = newEvidenceId(opts.ac, allEvidenceIds(state));
  await ctx.factory.write(`pf(${storyId}): add evidence ${id}`, ctx.driver, async (dir) => {
    const record: Evidence = {
      ...item,
      id,
      produced_by: { type: producer, session: null, who: ctx.driver },
      artifact: await placeArtifact(dir, story.dir, id, item.artifact),
      created_at: iso(now()),
    };
    writeEvidence(dir, story.dir, record);
  });
  print({ id }, `Wrote evidence ${id} for ${storyId} ${opts.ac}.`);
}

interface CommandRun {
  code: number;
  sha256: string;
}

async function runVerify(command: string, cwd: string): Promise<CommandRun> {
  const proc = Bun.spawn(["sh", "-c", command], { cwd, stdout: "pipe", stderr: "pipe", stdin: "ignore" });
  const [out, err, code] = await Promise.all([new Response(proc.stdout).arrayBuffer(), new Response(proc.stderr).arrayBuffer(), proc.exited]);
  const hash = createHash("sha256");
  hash.update(new Uint8Array(out));
  hash.update(new Uint8Array(err));
  return { code, sha256: hash.digest("hex") };
}

async function evidenceVerify(): Promise<void> {
  const ctx = await openContext();
  const root = (await worktreeRoot(ctx.cwd)) ?? ctx.cwd;
  const link = readCodeRepoLink(root);
  if (!link) throw new CliError("This directory is not a linked code repo: there is no .pf.yml.");
  const state = await ctx.factory.load();
  const entries = (link.verify ?? []).filter((e) => {
    const story = findStory(state, e.story);
    return !story || (story.front.signoff === null && story.front.cancelled === null);
  });
  for (const e of entries) {
    const story = requireStory(state, e.story);
    if (!story.front.acceptance.some((a) => a.id === e.ac)) throw new CliError(`.pf.yml verifies ${e.story} ${e.ac}, but the story has no such acceptance criterion.`);
  }
  const commit = await headCommit(root);
  const passed: { story: string; ac: string; command: string; sha256: string }[] = [];
  const failed: { story: string; ac: string; exit_code: number }[] = [];
  for (const e of entries) {
    const run = await runVerify(e.command, root);
    if (run.code === 0) passed.push({ story: e.story, ac: e.ac, command: e.command, sha256: run.sha256 });
    else failed.push({ story: e.story, ac: e.ac, exit_code: run.code });
  }
  const verified: { story: string; ac: string; id: string }[] = [];
  if (passed.length > 0) {
    const taken = allEvidenceIds(state);
    const records = passed.map((p) => {
      const id = newEvidenceId(p.ac, taken);
      taken.add(id);
      verified.push({ story: p.story, ac: p.ac, id });
      const record: Evidence = {
        schema: 1,
        id,
        story: p.story,
        ac: p.ac,
        kind: "ci_run",
        statement: `Passed after merge: ${p.command}`,
        repo: link.repo,
        commit,
        stage: "post_merge",
        produced_by: { type: "ci", session: null, who: ctx.driver },
        command: p.command,
        exit_code: 0,
        output_sha256: p.sha256,
        artifact: null,
        confirms: null,
        created_at: iso(now()),
      };
      return record;
    });
    await ctx.factory.write("pf: record post-merge verification", ctx.driver, (dir) => {
      for (const r of records) writeEvidence(dir, requireStory(state, r.story).dir, r);
    });
  }
  const result = { verified, failed };
  print(result, () => {
    if (verified.length === 0 && failed.length === 0) return "Nothing to verify.";
    const rows = [
      ...verified.map((v) => [v.story, v.ac, "verified", v.id]),
      ...failed.map((f) => [f.story, f.ac, "failed", `exit ${f.exit_code}`]),
    ];
    return table(rows);
  });
  if (failed.length > 0) process.exitCode = EXIT.error;
}

export function registerRecords(program: Command): void {
  const plan = program.command("plan").description("Plans.");
  plan
    .command("attach")
    .description("Attach the plan file to this worktree's task; it is filed with the session at pf finish.")
    .argument("<file>", "plan markdown file")
    .action(planAttach);

  const pr = program.command("pr").description("Pull requests.");
  pr.command("link")
    .description("Add a pull request to a task (default: the bound task).")
    .argument("<url>", "pull request URL")
    .argument("[task]", "story/task")
    .action(prLink);
  pr.command("sync").description("Record merged pull requests and close tasks whose pull requests are all merged.").action(prSync);

  const session = program.command("session").description("Sessions.");
  session
    .command("import")
    .description("Write a session record from a transcript of a session whose agent did not finish.")
    .argument("<transcript>", "transcript file")
    .argument("<task>", "story/task")
    .option("--outcome <outcome>", "completed, handed_off, abandoned or failed (default abandoned)")
    .option("--notes <text>", "session notes")
    .action(sessionImport);
  session
    .command("rate")
    .description("Rate a session from 1 to 5.")
    .argument("<session>", "session ID")
    .requiredOption("--rating <n>", "1 to 5")
    .option("--note <text>", "why")
    .action(sessionRate);

  const evidence = program.command("evidence").description("Evidence for acceptance criteria.");
  evidence
    .command("add")
    .description("Add an evidence item. An agent's items are filed at pf finish as its agent completion report; CI and human items are written immediately.")
    .argument("<story>", "story")
    .requiredOption("--ac <id>", "acceptance criterion, e.g. ac-1")
    .requiredOption("--kind <kind>", "test, ci_run, screenshot, recording, review or manual_check")
    .requiredOption("--statement <text>", "what the evidence shows")
    .option("--as <producer>", "agent, ci or human (default: agent in a worktree bound to a task of this story, else human)")
    .option("--stage <stage>", "pre_merge or post_merge (default pre_merge)")
    .option("--repo <name>", "code repo (default: this repo)")
    .option("--commit <sha>", "commit the evidence is about (default: HEAD)")
    .option("--command <text>", "command that was run")
    .option("--exit-code <n>", "its exit code")
    .option("--output-file <path>", "file holding the command's output; its sha256 is recorded")
    .option("--artifact <path-or-url>", "screenshot, recording or other artifact")
    .option("--confirms <id>", "the agent's evidence item this one checks")
    .action(evidenceAdd);
  evidence
    .command("verify")
    .description("Run the verify commands of .pf.yml and write post-merge CI evidence for each that passes. Exit 1 if one fails.")
    .action(evidenceVerify);
}
