// Output, errors and exit codes shared by every command.
import { createInterface } from "node:readline/promises";

export const EXIT = {
  ok: 0,
  error: 1,
  usage: 2,
  /** The command stopped because the driver has to decide (an impacted-area overlap). */
  driverDecision: 3,
  /** Someone else holds the assignment. */
  taken: 4,
  /** This worktree's assignment is no longer held. */
  lost: 5,
} as const;

export class CliError extends Error {
  constructor(
    message: string,
    readonly exitCode: number = EXIT.error,
    /** Extra fields for `--json` output. */
    readonly data: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "CliError";
  }
}

let jsonMode = false;

export function setJsonMode(on: boolean): void {
  jsonMode = on;
}

export function isJsonMode(): boolean {
  return jsonMode;
}

/** Print a command's result: `data` as JSON with `--json`, otherwise the human text. */
export function print(data: unknown, human: string | (() => string)): void {
  if (jsonMode) console.log(JSON.stringify(data, null, 2));
  else console.log(typeof human === "string" ? human : human());
}

export function warn(message: string): void {
  console.error(`pf: ${message}`);
}

/** Report a failure and return the exit code to use. */
export function reportError(err: unknown): number {
  if (err instanceof CliError) {
    if (jsonMode) console.log(JSON.stringify({ error: err.message, ...err.data }, null, 2));
    else console.error(`pf: ${err.message}`);
    return err.exitCode;
  }
  const message = err instanceof Error ? err.message : String(err);
  if (jsonMode) console.log(JSON.stringify({ error: message }, null, 2));
  else console.error(`pf: ${message}`);
  return EXIT.error;
}

/** True when a person can be asked a question on this terminal. */
export function canAsk(): boolean {
  return !jsonMode && Boolean(process.stdin.isTTY && process.stdout.isTTY);
}

/** Ask a yes or no question. Only call when `canAsk()` is true. */
export async function confirm(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question(`${question} [y/N] `)).trim().toLowerCase();
    return answer === "y" || answer === "yes";
  } finally {
    rl.close();
  }
}

/** Fixed-width text table for human output. */
export function table(rows: string[][]): string {
  const widths: number[] = [];
  for (const row of rows) row.forEach((cell, i) => (widths[i] = Math.max(widths[i] ?? 0, cell.length)));
  return rows.map((row) => row.map((cell, i) => (i === row.length - 1 ? cell : cell.padEnd(widths[i] ?? 0))).join("  ").trimEnd()).join("\n");
}
