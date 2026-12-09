import { existsSync } from "node:fs";
import { join } from "node:path";
import { iso, now, slugify, writeDiscovery } from "@pf/core";
import { DiscoveryKind, check } from "@pf/schema";
import type { DiscoveryFront } from "@pf/schema";
import type { Command } from "commander";
import { openContext } from "../context.ts";
import { CliError, EXIT, print } from "../output.ts";
import { collect, readBodyFile } from "./stories.ts";

const DEFAULT_SECTIONS = "## Findings\n\n## Decisions\n\n## Open questions\n";
const KINDS = ["interview", "workshop", "research", "decision"] as const;

function parseStakeholder(text: string): DiscoveryFront["stakeholders"][number] {
  const colon = text.indexOf(":");
  const name = (colon === -1 ? text : text.slice(0, colon)).trim();
  const role = colon === -1 ? "" : text.slice(colon + 1).trim();
  if (!name) throw new CliError(`Stakeholder "${text}" has no name (expected "Name:Role").`, EXIT.usage);
  return role ? { name, role } : { name };
}

interface Options {
  title: string;
  kind: string;
  date?: string;
  stakeholder: string[];
  bodyFile?: string;
}

export function registerDiscovery(program: Command): void {
  const discovery = program.command("discovery").description("Discovery records: interviews, workshops, research and decisions.");
  discovery
    .command("new")
    .description("Record a discovery.")
    .requiredOption("--title <text>", "title")
    .requiredOption("--kind <kind>", `one of ${KINDS.join(", ")}`)
    .option("--date <YYYY-MM-DD>", "date of the discovery (default: today)")
    .option("--stakeholder <Name:Role>", "a stakeholder; repeat for several", collect, [] as string[])
    .option("--body-file <path>", "Markdown file with the content")
    .action(async (opts: Options) => {
      const kind = KINDS.find((k) => k === opts.kind);
      if (!kind || !check(DiscoveryKind, kind).ok) throw new CliError(`--kind must be one of ${KINDS.join(", ")}.`, EXIT.usage);
      const date = opts.date ?? iso(now()).slice(0, 10);
      const slug = slugify(opts.title);
      if (!slug) throw new CliError("The title needs at least one letter or digit.", EXIT.usage);
      const id = `d-${date}-${slug}`;
      const front: DiscoveryFront = {
        schema: 1,
        id,
        date,
        kind,
        author: "",
        stakeholders: opts.stakeholder.map(parseStakeholder),
      };
      const content = opts.bodyFile ? await readBodyFile(opts.bodyFile) : DEFAULT_SECTIONS;
      const body = `# ${opts.title}\n\n${content}`;
      const ctx = await openContext();
      front.author = ctx.driver;
      await ctx.factory.write(`pf: add discovery ${id}`, ctx.driver, (dir) => {
        if (existsSync(join(dir, "discovery", `${id}.md`))) throw new CliError(`Discovery ${id} already exists.`);
        writeDiscovery(dir, { front, body });
      });
      print({ id }, `Added discovery ${id}.`);
    });
}
