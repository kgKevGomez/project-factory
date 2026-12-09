/** Instructions `pf link` installs for coding agents, in AGENTS.md and as the `pf` skill. */
export const AGENT_INSTRUCTIONS_TITLE = "Working with pf (project factory)";

export const SKILL_DESCRIPTION =
  "Take and finish tasks tracked in the project factory with the pf command line. Use before changing any code in this repository, when picking the next task, and when stopping work: start the task, attach the plan, link the pull request, report evidence for each acceptance criterion, and finish with session notes.";

export const AGENT_INSTRUCTIONS = `## ${AGENT_INSTRUCTIONS_TITLE}

This repository's work is tracked in a project factory through the \`pf\` command line.

1. Use the task you were given. If you were not given one, pick the first task from \`pf tasks --ready-to-start\`.
2. Run \`pf start <story>/<task>\` before you touch any code. It takes the task's assignment; every \`pf\` command you run from this worktree keeps the assignment alive.
3. When \`pf start\` exits with code 3, the task shares an impacted area with a task in progress. Stop and ask the driver. Run \`pf start <story>/<task> --accept-overlap\` only after the driver agrees.
4. Never use \`--take-over\` unless the driver says so.
5. Write your plan to a file and run \`pf plan attach <file>\` before you implement anything.
6. When you open a pull request, run \`pf pr link <url>\`.
7. For each acceptance criterion the task covers, report what you did to satisfy it with \`pf evidence add <story> --ac <ac id> --kind <test|ci_run|screenshot|recording|review|manual_check> --statement "<what shows the criterion holds>"\`. Add \`--command\`, \`--exit-code\` and \`--output-file\` when a command produced the result.
8. When you stop, run \`pf finish --outcome <completed|handed_off|abandoned|failed> --notes "<what slowed you down>"\`. The notes are the session notes: say what was unclear, missing or slow.
9. Never edit project factory files by hand. Change them only through \`pf\` commands.
`;
