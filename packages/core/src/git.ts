// The only place that spawns git.

export interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
}

export class GitError extends Error {
  constructor(
    readonly args: string[],
    readonly result: GitResult,
  ) {
    super(`git ${args.join(" ")} failed (${result.code}): ${result.stderr.trim() || result.stdout.trim()}`);
    this.name = "GitError";
  }
}

export interface GitOptions {
  cwd: string;
  env?: Record<string, string>;
  /** Written to git's stdin. */
  input?: string;
  /** Return a non-zero result instead of throwing. */
  allowFail?: boolean;
}

/** Run git. Throws `GitError` on a non-zero exit unless `allowFail` is set. Output is returned untrimmed. */
export async function git(args: string[], opts: GitOptions): Promise<GitResult> {
  const proc = Bun.spawn(["git", ...args], {
    cwd: opts.cwd,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...opts.env },
    stdin: opts.input === undefined ? "ignore" : new Blob([opts.input]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  const result = { code, stdout, stderr };
  if (code !== 0 && !opts.allowFail) throw new GitError(args, result);
  return result;
}

/** `git` returning trimmed stdout. */
export async function gitOut(args: string[], opts: GitOptions): Promise<string> {
  return (await git(args, opts)).stdout.trim();
}

/** The driver's identity: `PF_DRIVER`, else `git config user.email` as seen from `cwd`. */
export async function driverIdentity(cwd: string): Promise<string> {
  const fromEnv = process.env.PF_DRIVER;
  if (fromEnv) return fromEnv;
  const r = await git(["config", "user.email"], { cwd, allowFail: true });
  const email = r.stdout.trim();
  if (!email) throw new Error("No driver identity: set git config user.email or PF_DRIVER.");
  return email;
}

/** Environment that makes git commit as `driver` without depending on global config. */
export function identityEnv(driver: string): Record<string, string> {
  const name = driver.split("@")[0] || driver;
  return { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: driver, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: driver };
}
