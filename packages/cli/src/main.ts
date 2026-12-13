#!/usr/bin/env bun
import { VERSION } from "@pf/core";
import { Command, CommanderError } from "commander";
import { registerDiscovery } from "./commands/discovery.ts";
import { registerFeatures } from "./commands/features.ts";
import { registerOutput } from "./commands/output.ts";
import { registerPlanning } from "./commands/planning.ts";
import { registerRecords } from "./commands/records.ts";
import { registerSetup } from "./commands/setup.ts";
import { registerStories } from "./commands/stories.ts";
import { registerWork } from "./commands/work.ts";
import { currentBinding, openContext, renewBound } from "./context.ts";
import { EXIT, reportError, setJsonMode, warn } from "./output.ts";
import { registerServe } from "./serve/command.ts";

/** Commands that manage the assignment themselves, or that must not touch it. */
const NO_AUTO_RENEW: Record<string, true> = { init: true, link: true, doctor: true, start: true, renew: true, finish: true, serve: true };

function addJsonOption(cmd: Command): void {
  cmd.option("--json", "print the result as JSON");
  for (const sub of cmd.commands) addJsonOption(sub);
}

function topLevelName(cmd: Command): string {
  let c = cmd;
  while (c.parent?.parent) c = c.parent;
  return c.name();
}

const program = new Command("pf")
  .description("Track project work done by coding agents in a project factory.")
  .version(VERSION)
  .showHelpAfterError()
  .exitOverride();

registerSetup(program);
registerDiscovery(program);
registerFeatures(program);
registerStories(program);
registerPlanning(program);
registerWork(program);
registerRecords(program);
registerOutput(program);
registerServe(program);
addJsonOption(program);

program.hook("preAction", (_root, action) => {
  setJsonMode(Boolean(action.optsWithGlobals().json));
});

// SPEC section 8: every pf command run from the assigned worktree renews the assignment.
program.hook("postAction", async (_root, action) => {
  if (NO_AUTO_RENEW[topLevelName(action)]) return;
  try {
    if (!(await currentBinding(process.cwd()))) return;
    await renewBound(await openContext());
  } catch (err) {
    warn(`could not renew this worktree's assignment: ${err instanceof Error ? err.message : String(err)}`);
  }
});

try {
  await program.parseAsync(process.argv);
  process.exit(process.exitCode ?? EXIT.ok);
} catch (err) {
  if (err instanceof CommanderError) {
    const shownOnRequest = err.code === "commander.helpDisplayed" || err.code === "commander.help" || err.code === "commander.version";
    if (shownOnRequest) process.exit(EXIT.ok);
    // Commander reports usage errors before any action runs, so JSON mode is not set yet.
    if (process.argv.includes("--json")) console.log(JSON.stringify({ error: err.message }, null, 2));
    process.exit(EXIT.usage);
  }
  process.exit(reportError(err));
}
