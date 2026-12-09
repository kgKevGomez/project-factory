import { existsSync } from "node:fs";
import { join } from "node:path";
import { iso, loadState, now, slugify, writeFeature } from "@pf/core";
import type { FactoryState, FeatureRecord } from "@pf/schema";
import type { Command } from "commander";
import { loadView, openContext } from "../context.ts";
import { CliError, EXIT, print, table } from "../output.ts";

/** A Feature by id, or an error that points at `pf feature list`. */
export function requireFeature(state: FactoryState, id: string): FeatureRecord {
  const feature = state.features.find((f) => f.front.id === id);
  if (!feature) throw new CliError(`No Feature ${id} in the project factory. Run pf feature list to see the Features.`);
  return feature;
}

/** A target date must be a real calendar day written YYYY-MM-DD. */
function parseTargetDate(text: string): string {
  const real = /^\d{4}-\d{2}-\d{2}$/.test(text) && new Date(`${text}T00:00:00Z`).toISOString().slice(0, 10) === text;
  if (!real) throw new CliError(`--target-date must be a date like 2026-12-31, got ${text}.`, EXIT.usage);
  return text;
}

/** `--id` is the slug after `f-`; an id that already starts with `f-` is used as written. */
function featureId(slug: string): string {
  const id = slug.startsWith("f-") ? slug : `f-${slug}`;
  if (!/^f-[a-z0-9][a-z0-9-]*$/.test(id)) {
    throw new CliError(`Feature id ${id} is not valid: use lowercase letters, digits and dashes after f-.`, EXIT.usage);
  }
  return id;
}

interface NewOptions {
  title: string;
  targetDate?: string;
  id?: string;
}

interface SetOptions {
  title?: string;
  targetDate?: string | false;
}

export function registerFeatures(program: Command): void {
  const feature = program.command("feature").description("Features: named groups of stories with a title and an optional target date.");

  feature
    .command("new")
    .description("Create a Feature.")
    .requiredOption("--title <text>", "title")
    .option("--target-date <YYYY-MM-DD>", "date the Feature should be done by")
    .option("--id <slug>", "id slug after f- (default: the slug of the title)")
    .action(async (opts: NewOptions) => {
      const title = opts.title.trim();
      if (!title) throw new CliError("The title cannot be empty.", EXIT.usage);
      const slug = opts.id ?? slugify(title);
      if (!slug) throw new CliError("The title needs at least one letter or digit; or pass --id.", EXIT.usage);
      const id = featureId(slug);
      const target_date = opts.targetDate === undefined ? null : parseTargetDate(opts.targetDate);
      const ctx = await openContext();
      await ctx.factory.write(`pf: add Feature ${id}`, ctx.driver, (dir) => {
        if (existsSync(join(dir, "features", `${id}.md`))) throw new CliError(`Feature ${id} already exists.`);
        writeFeature(dir, {
          front: { schema: 1, id, title, target_date, author: ctx.driver, created: iso(now()).slice(0, 10) },
          body: "",
        });
      });
      print({ id, title, target_date }, `Created Feature ${id}: ${title}`);
    });

  feature
    .command("list")
    .description("List the Features with how many of their stories are done.")
    .action(async () => {
      const ctx = await openContext();
      const { state, derived } = await loadView(ctx);
      const features = [...state.features]
        .map((f) => {
          const stories = state.stories.filter((s) => s.front.feature === f.front.id && derived.storyStatus(s.front.id) !== "cancelled");
          return {
            id: f.front.id,
            title: f.front.title,
            target_date: f.front.target_date,
            stories: stories.length,
            done: stories.filter((s) => derived.storyStatus(s.front.id) === "done").length,
          };
        })
        .sort(
          (a, b) =>
            Number(a.target_date === null) - Number(b.target_date === null) ||
            (a.target_date ?? "").localeCompare(b.target_date ?? "") ||
            a.title.localeCompare(b.title),
        );
      print({ features }, () =>
        features.length
          ? table(features.map((f) => [f.id, f.target_date ?? "no target date", `${f.done} of ${f.stories} stories done`, f.title]))
          : "No Features yet. Create one with pf feature new --title <text>.",
      );
    });

  feature
    .command("set")
    .description("Change a Feature's title or target date.")
    .argument("<feature>", "Feature, e.g. f-invoice-export")
    .option("--title <text>", "new title")
    .option("--target-date <YYYY-MM-DD>", "new target date")
    .option("--no-target-date", "remove the target date")
    .action(async (id: string, opts: SetOptions) => {
      if (opts.title === undefined && opts.targetDate === undefined) {
        throw new CliError("Nothing to change: pass --title, --target-date or --no-target-date.", EXIT.usage);
      }
      const title = opts.title?.trim();
      if (opts.title !== undefined && !title) throw new CliError("The title cannot be empty.", EXIT.usage);
      const target = opts.targetDate === undefined ? undefined : opts.targetDate === false ? null : parseTargetDate(opts.targetDate);
      const ctx = await openContext();
      requireFeature(await ctx.factory.load(), id);
      let result = { id, title: "", target_date: null as string | null };
      await ctx.factory.write(`pf: update Feature ${id}`, ctx.driver, async (dir) => {
        const current = requireFeature(await loadState(dir), id);
        const front = { ...current.front, title: title ?? current.front.title, target_date: target === undefined ? current.front.target_date : target };
        writeFeature(dir, { front, body: current.body });
        result = { id, title: front.title, target_date: front.target_date };
      });
      print(result, `Updated Feature ${id}: ${result.title}, ${result.target_date ? `target date ${result.target_date}` : "no target date"}.`);
    });
}
