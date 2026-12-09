import { buildExport, checkWriteOnce, exportFiles, loadPrStates, loadState, now, validateState, writeExport } from "@pf/core";
import type { Problem } from "@pf/schema";
import type { Command } from "commander";
import { loadView, openContext } from "../context.ts";
import { EXIT, print, table } from "../output.ts";
import { resolve } from "node:path";

async function problemsFor(dir: string, state: Parameters<typeof validateState>[0]): Promise<Problem[]> {
  return [...validateState(state), ...(await checkWriteOnce(dir))];
}

export function registerOutput(program: Command): void {
  program
    .command("validate")
    .description("Check the project factory's records, references and write-once files.")
    .option("--dir <checkout>", "check this checkout instead of the managed clone")
    .action(async (opts: { dir?: string }) => {
      let problems: Problem[];
      if (opts.dir) {
        const dir = resolve(opts.dir);
        problems = await problemsFor(dir, await loadState(dir));
      } else {
        const ctx = await openContext();
        const { state } = await loadView(ctx);
        problems = await problemsFor(ctx.factory.dir, state);
      }
      print({ problems }, () =>
        problems.length ? table(problems.map((p) => [p.severity, p.path, p.message])) : "No problems found.",
      );
      if (problems.some((p) => p.severity === "error")) process.exitCode = EXIT.error;
    });

  program
    .command("export")
    .description("Write the project export (project.json, stories/<id>.json, discovery.json) for the web interface.")
    .requiredOption("--out <dir>", "directory to write to")
    .action(async (opts: { out: string }) => {
      const out = resolve(opts.out);
      const ctx = await openContext();
      const { state } = await loadView(ctx);
      const bundle = buildExport(state, { at: now(), prStates: await loadPrStates() });
      await writeExport(bundle, out);
      const files = Object.keys(exportFiles(bundle)).sort();
      print({ out, files }, `Wrote ${files.length} files to ${out}.`);
    });
}
