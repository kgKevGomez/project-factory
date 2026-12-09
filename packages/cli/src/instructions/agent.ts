/**
 * Instructions `pf link` installs for coding agents.
 *
 * The AGENTS.md block is loaded into every session, so it only says when to hand a step over.
 * The skill holds the commands and is written to run in a separate agent context: it must make
 * sense to an agent that has seen nothing but the skill text and one request line.
 */
export const AGENT_INSTRUCTIONS_TITLE = "Working with pf (project factory)";

export const SKILL_DESCRIPTION =
  "Runs one project factory (pf) step in a separate agent context and returns a short result: next, start, plan, pr, evidence or finish. Use whenever work in this repository needs the pf command line, so the bookkeeping stays out of the main task's context.";

/** Front matter fields beyond the Agent Skills spec. Tools that know them run the skill as a subagent and wait for its reply. */
export const SKILL_FORK_FRONT_MATTER = "context: fork\nbackground: false";

export const AGENT_INSTRUCTIONS = `## ${AGENT_INSTRUCTIONS_TITLE}

This repository's work is tracked in a project factory. Keep that bookkeeping out of your working context: hand each step below to the \`pf\` skill in a separate agent context (a forked skill or a subagent), give it only the request line shown, and use only its short reply. If your tool cannot start a separate agent, load the \`pf\` skill and do the step yourself.

1. Before you touch any code: \`start <story>/<task>\`. If you were not given a task, ask for \`next\` first and take the first one offered. The reply to \`start\` is your task brief.
2. If a reply says the driver has to decide, stop and ask the driver. Send \`start <story>/<task>, the driver accepted the overlap\` only after the driver agrees. Never ask for a take over unless the driver says so.
3. After writing your plan to a file: \`plan <file>\`.
4. After opening a pull request: \`pr <url>\`.
5. For each acceptance criterion the task covers: \`evidence <story> <ac id>: <what shows the criterion holds>; command: <command>; exit code: <n>\`.
6. When you stop: \`finish <completed|handed_off|abandoned|failed>: <what was unclear, missing or slow>\`.
7. Never edit project factory files by hand.
`;

export const SKILL_BODY = `# pf: one project factory step

You run exactly one step of project factory bookkeeping with the \`pf\` command line and reply with a short result. The step and its details are the request you were given.

You are not doing the task itself. Do not read, change or run the project's code, and do not run any step other than the one requested. If you are the same agent that is doing the task (your tool did not start a separate one), follow the step yourself and keep its output out of your notes.

Run every command from the repository you were started in, with \`--json\`, and read the result from the JSON. Exit codes: 0 success, 1 failure, 2 wrong usage, 3 the driver has to decide, 4 someone else holds the assignment, 5 this worktree's assignment is no longer held.

## Steps

### next

Run \`pf tasks --ready-to-start --json\`. Reply with at most five tasks in the order given: reference, title, impacted areas, and any overlap with a task in progress.

### start <story>/<task>

1. Run \`pf start <story>/<task> --json\`.
2. Exit 0: run \`pf story show <story> --json\` and reply with the task brief: the task's title, the Feature its story belongs to (if any), the acceptance criteria it covers (ID and text), its impacted areas, its handoff notes, and when the assignment expires.
3. Exit 3: the task shares an impacted area with a task in progress. Reply \`driver decision needed\` with the overlaps (area, other task, its driver). Do not retry. Only when the request itself says the driver accepted the overlap, run \`pf start <story>/<task> --accept-overlap --json\`.
4. Exit 4: someone else holds the assignment, or it is inactive. Reply \`driver decision needed\` with who holds it. Use \`--take-over\` only when the request itself says the driver asked for a take over.
5. Any other exit code: reply \`failed\` with the error.

### plan <file>

Run \`pf plan attach <file> --json\`.

### pr <url>

Run \`pf pr link <url> --json\`.

### evidence <story> <ac id>: <statement>

Run \`pf evidence add <story> --ac <ac id> --kind <kind> --statement "<statement>" --json\`, adding \`--command\`, \`--exit-code\`, \`--output-file\` or \`--artifact\` when the request gives them. \`<kind>\` is one of test, ci_run, screenshot, recording, review, manual_check; use test when a command produced the result and the request names no kind. Report only what the request states. Never invent a statement, a command or a result.

### finish <outcome>: <notes>

Run \`pf finish --outcome <completed|handed_off|abandoned|failed> --notes "<notes>" --json\`. The notes are the session notes. Reply with the session IDs, how many evidence items were filed, whether the task was closed, and any acceptance criteria listed in \`missing_report_acs\` (they have no evidence yet).

## Features

A Feature is a named group of stories with a title and an optional target date. Only run these when the request asks for them: \`pf feature list --json\`, \`pf feature new --title "<title>" [--target-date <YYYY-MM-DD>] --json\`, \`pf feature set <feature> [--title "<title>"] [--target-date <YYYY-MM-DD> | --no-target-date] --json\`, \`pf story feature <story> <feature> --json\` and \`pf story feature <story> --none --json\`. \`pf story new\` takes \`--feature <feature>\`.

## Reply

At most ten lines. The first line is \`ok\`, \`driver decision needed\` or \`failed\`. Then only the facts the step asks for. Never paste command output.
`;
