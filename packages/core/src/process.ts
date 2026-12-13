import { spawn } from "node:child_process";

export interface ProcessResult {
  code: number;
  stdout: Buffer;
  stderr: Buffer;
}

export interface ProcessOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** Written to stdin, which is closed after it. Without it, stdin is empty. */
  input?: string;
}

/** Run `cmd` to completion and capture its output. Rejects only when it cannot be started. */
export function runProcess(cmd: string, args: string[], opts: ProcessOptions = {}): Promise<ProcessResult> {
  const { promise, resolve, reject } = Promise.withResolvers<ProcessResult>();
  const child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env, stdio: [opts.input === undefined ? "ignore" : "pipe", "pipe", "pipe"] });
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  child.stdout?.on("data", (chunk: Buffer) => stdout.push(chunk));
  child.stderr?.on("data", (chunk: Buffer) => stderr.push(chunk));
  child.on("error", reject);
  // A signal leaves no exit code; count it as a failure.
  child.on("close", (code) => resolve({ code: code ?? 1, stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr) }));
  if (opts.input !== undefined && child.stdin) {
    // The command may exit without reading its input.
    child.stdin.on("error", () => {});
    child.stdin.end(opts.input);
  }
  return promise;
}
