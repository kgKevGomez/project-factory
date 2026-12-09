import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { findStory, iso, loadState, newStoryId, now, storyDirName, writeStory } from "@pf/core";
import { requireFeature } from "./features.ts";
import { buildExport, loadPrStates } from "@pf/core";
import type { Check, FactoryState, Stamp, StoryFront, StoryRecord, StoryStatus, TaskStatus } from "@pf/schema";
import type { Command } from "commander";
import { type Context, loadView, openContext, parseRef } from "../context.ts";
import { CliError, EXIT, print, table, warn } from "../output.ts";

/** Commander accumulator for repeatable options. */
export function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

/** Content of a `--body-file`, read relative to the working directory. */
export async function readBodyFile(path: string): Promise<string> {
  const full = resolve(path);
  if (!existsSync(full)) throw new CliError(`Body file not found: ${path}`, EXIT.usage);
  return (await readFile(full, "utf8")).replace(/\n+$/, "\n");
}

export function requireStory(state: FactoryState, id: string): StoryRecord {
  const story = findStory(state, id);
  if (!story) throw new CliError(`No story ${id} in the project factory.`);
  return story;
}

/** A story reference argument: `s-7f3a`. */
function storyArg(ref: string): string {
  const { story, task } = parseRef(ref);
  if (task) throw new CliError(`Expected a story like ${story}, got a task reference ${ref}.`, EXIT.usage);
  return story;
}

function parsePriority(text: string): number {
  if (!/^\d+$/.test(text)) throw new CliError(`--priority must be a whole number, got ${text}.`, EXIT.usage);
  return Number.parseInt(text, 10);
}

const today = (): string => iso(now()).slice(0, 10);
const stamp = (ctx: Context): Stamp => ({ by: ctx.driver, at: iso(now()) });

function failedLabels(checks: Check[]): string[] {
  return checks.filter((c) => !c.passed).map((c) => c.label);
}

function checkLines(checks: Check[]): string {
  return checks.map((c) => `  [${c.passed ? "x" : " "}] ${c.label}`).join("\n");
}

/** Rewrite `story.md` from the working tree's current copy, so edits made on a newer commit are kept. */
async function updateStory(ctx: Context, id: string, message: string, change: (front: StoryFront) => StoryFront): Promise<void> {
  await ctx.factory.write(message, ctx.driver, async (dir) => {
    const story = requireStory(await loadState(dir), id);
    writeStory(dir, story.dir, change(story.front), story.body);
  });
}

/** The front matter with its `feature` set or removed, keeping the key right after `priority`. */
function withFeature(front: StoryFront, feature: string | undefined): StoryFront {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(front)) {
    if (key === "feature") continue;
    out[key] = value;
    if (key === "priority" && feature !== undefined) out.feature = feature;
  }
  return out as StoryFront;
}

interface NewOptions {
  title: string;
  priority?: string;
  ac: string[];
  acManual: string[];
  discovery: string[];
  dependsOn: string[];
  repo: string[];
  question: string[];
  feature?: string;
  bodyFile?: string;
}

const STATUS_ORDER: StoryStatus[] = ["in_progress", "in_review", "ready", "blocked", "draft", "done", "cancelled"];

function taskCounts(story: StoryRecord, status: (task: string) => TaskStatus): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const t of story.tasks) {
    const s = status(t.front.id);
    counts[s] = (counts[s] ?? 0) + 1;
  }
  return counts;
}

const countsText = (counts: Record<string, number>): string => {
  const parts = Object.entries(counts).map(([s, n]) => `${n} ${s}`);
  return parts.length ? parts.join(", ") : "no tasks";
};

export function registerStories(program: Command): void {
  const story = program.command("story").description("Stories: what the project factory plans and tracks.");

  story
    .command("new")
    .description("Create a story in draft.")
    .requiredOption("--title <text>", "title")
    .option("--priority <n>", "priority, lower is more urgent (default 2)")
    .option("--ac <text>", "an acceptance criterion verified by automated checks; repeatable", collect, [] as string[])
    .option("--ac-manual <text>", "an acceptance criterion verified by a person; repeatable", collect, [] as string[])
    .option("--feature <feature>", "the Feature the story belongs to, e.g. f-invoice-export")
    .option("--discovery <id>", "a discovery record that motivates the story; repeatable", collect, [] as string[])
    .option("--depends-on <story>", "a story that has to be done first; repeatable", collect, [] as string[])
    .option("--repo <name>", "a code repo the story touches; repeatable", collect, [] as string[])
    .option("--question <text>", "an open question; repeatable", collect, [] as string[])
    .option("--body-file <path>", "Markdown file with the story body")
    .action(async (opts: NewOptions) => {
      const ctx = await openContext();
      const state = await ctx.factory.load();
      if (opts.feature !== undefined) requireFeature(state, opts.feature);
      const known = new Set(state.discovery.map((d) => d.front.id));
      for (const d of opts.discovery) if (!known.has(d)) throw new CliError(`No discovery record ${d}.`);
      for (const s of opts.dependsOn) if (!findStory(state, s)) throw new CliError(`No story ${s} to depend on.`);
      const configured = new Set(state.config.repos.map((r) => r.name));
      for (const r of opts.repo) if (!configured.has(r)) warn(`repo ${r} is not listed in factory.yml.`);

      const id = newStoryId(state.stories.map((s) => s.front.id));
      const acceptance: StoryFront["acceptance"] = [
        ...opts.ac.map((text) => ({ text, verify: "automated" as const })),
        ...opts.acManual.map((text) => ({ text, verify: "manual" as const })),
      ].map((ac, i) => ({ id: `ac-${i + 1}`, ...ac }));
      const front: StoryFront = {
        schema: 1,
        id,
        title: opts.title,
        author: ctx.driver,
        created: today(),
        priority: opts.priority === undefined ? 2 : parsePriority(opts.priority),
        ...(opts.feature === undefined ? {} : { feature: opts.feature }),
        discovery: opts.discovery,
        depends_on: opts.dependsOn,
        repos: opts.repo,
        acceptance,
        open_questions: opts.question,
        ready: null,
        signoff: null,
        cancelled: null,
      };
      const body = opts.bodyFile ? await readBodyFile(opts.bodyFile) : "## Context\n\n## Out of scope\n";
      await ctx.factory.write(`pf(${id}): create story`, ctx.driver, (dir) => {
        const dirName = storyDirName(id, opts.title);
        if (existsSync(join(dir, "stories", dirName))) throw new CliError(`Story ${id} already exists.`);
        writeStory(dir, dirName, front, body);
      });
      print({ id }, `Created story ${id}: ${opts.title}`);
    });

  story
    .command("show")
    .description("Show a story with its status, Definition of Ready and Done, acceptance criteria and tasks.")
    .argument("<story>", "story, e.g. s-7f3a")
    .action(async (ref: string) => {
      const id = storyArg(ref);
      const ctx = await openContext();
      const { state, at } = await loadView(ctx);
      requireStory(state, id);
      const bundle = buildExport(state, { at, prStates: await loadPrStates() });
      const exported = bundle.stories[id];
      if (!exported) throw new CliError(`No story ${id} in the project factory.`);
      print(exported, () => {
        const lines = [`${exported.id}  ${exported.title}`, `status ${exported.status}, priority ${exported.priority}, by ${exported.author}`];
        const featureTitle = bundle.project.features.find((f) => f.id === exported.feature)?.title;
        if (exported.feature) lines.push(`Feature ${exported.feature}${featureTitle ? `: ${featureTitle}` : ""}`);
        if (exported.blocked_by_stories.length) lines.push(`blocked by ${exported.blocked_by_stories.join(", ")}`);
        lines.push("", "Definition of Ready", checkLines(exported.definition_of_ready));
        lines.push("", "Definition of Done", checkLines(exported.definition_of_done));
        lines.push("", "Acceptance criteria");
        lines.push(table(exported.acceptance.map((a) => [a.criterion.id, a.criterion.verify, a.state, a.criterion.text])));
        lines.push("", "Tasks");
        lines.push(
          exported.tasks.length
            ? table(exported.tasks.map((t) => [t.summary.id, t.summary.status, t.summary.title]))
            : "  none",
        );
        return lines.join("\n");
      });
    });

  story
    .command("feature")
    .description("Put a story in a Feature, or take it out of its Feature.")
    .argument("<story>", "story, e.g. s-7f3a")
    .argument("[feature]", "Feature, e.g. f-invoice-export")
    .option("--none", "take the story out of its Feature")
    .action(async (ref: string, featureId: string | undefined, opts: { none?: boolean }) => {
      const id = storyArg(ref);
      if (opts.none ? featureId !== undefined : featureId === undefined) {
        throw new CliError("Give either a Feature or --none.", EXIT.usage);
      }
      const ctx = await openContext();
      const state = await ctx.factory.load();
      requireStory(state, id);
      if (featureId !== undefined) requireFeature(state, featureId);
      await updateStory(ctx, id, `pf(${id}): ${featureId === undefined ? "remove story from its Feature" : `put story in Feature ${featureId}`}`, (f) =>
        withFeature(f, featureId),
      );
      print({ id, feature: featureId ?? null }, featureId === undefined ? `Story ${id} is in no Feature.` : `Story ${id} is in Feature ${featureId}.`);
    });

  story
    .command("ready")
    .description("Mark a story ready once it meets the Definition of Ready.")
    .argument("<story>", "story, e.g. s-7f3a")
    .action(async (ref: string) => {
      const id = storyArg(ref);
      const ctx = await openContext();
      const { state, derived } = await loadView(ctx);
      const record = requireStory(state, id);
      const failed = failedLabels(derived.definitionOfReady(id));
      if (failed.length) throw new CliError(`Story ${id} is not ready: ${failed.join("; ")}.`, EXIT.error, { failed });
      const existing = record.front.ready;
      const ready = existing ?? stamp(ctx);
      if (!existing) await updateStory(ctx, id, `pf(${id}): mark story ready`, (f) => ({ ...f, ready }));
      print({ id, ready }, `Story ${id} is ready.`);
    });

  story
    .command("signoff")
    .description("Sign off a story once its tasks are closed, its pull requests merged and its acceptance criteria verified.")
    .argument("<story>", "story, e.g. s-7f3a")
    .action(async (ref: string) => {
      const id = storyArg(ref);
      const ctx = await openContext();
      const { state, derived } = await loadView(ctx);
      const record = requireStory(state, id);
      const failed = failedLabels(derived.definitionOfDone(id).slice(0, 3));
      if (failed.length) throw new CliError(`Story ${id} cannot be signed off: ${failed.join("; ")}.`, EXIT.error, { failed });
      const existing = record.front.signoff;
      const signoff = existing ?? stamp(ctx);
      if (!existing) await updateStory(ctx, id, `pf(${id}): sign off story`, (f) => ({ ...f, signoff }));
      print({ id, signoff }, `Story ${id} is signed off.`);
    });

  story
    .command("cancel")
    .description("Cancel a story.")
    .argument("<story>", "story, e.g. s-7f3a")
    .action(async (ref: string) => {
      const id = storyArg(ref);
      const ctx = await openContext();
      const { state } = await loadView(ctx);
      const existing = requireStory(state, id).front.cancelled;
      const cancelled = existing ?? stamp(ctx);
      if (!existing) await updateStory(ctx, id, `pf(${id}): cancel story`, (f) => ({ ...f, cancelled }));
      print({ id, cancelled }, `Story ${id} is cancelled.`);
    });

  program
    .command("status")
    .description("Stories grouped by status, with task counts.")
    .action(async () => {
      const ctx = await openContext();
      const { state, derived } = await loadView(ctx);
      const stories = state.stories
        .map((s) => ({
          id: s.front.id,
          title: s.front.title,
          feature: s.front.feature ?? null,
          priority: s.front.priority,
          status: derived.storyStatus(s.front.id),
          tasks: taskCounts(s, (t) => derived.taskStatus(s.front.id, t)),
        }))
        .sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      print({ stories }, () => {
        if (!stories.length) return "No stories yet.";
        return STATUS_ORDER.filter((status) => stories.some((s) => s.status === status))
          .map((status) => {
            const rows = stories.filter((s) => s.status === status).map((s) => [s.id, `p${s.priority}`, s.title, countsText(s.tasks), ...(s.feature ? [s.feature] : [])]);
            return `${status}\n${table(rows.map((r) => ["  ", ...r]))}`;
          })
          .join("\n\n");
      });
    });
}
