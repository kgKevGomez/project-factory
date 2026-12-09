import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { link, mkdir, open, readFile, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { FactoryState } from "@pf/schema";
import { cacheDir } from "../env.ts";
import { git, gitOut, identityEnv } from "../git.ts";
import { listAssignments } from "../assignments/index.ts";
import { loadState } from "./load.ts";

export class WriteConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WriteConflictError";
  }
}

const LOCK_TIMEOUT_MS = 30_000;
const GUARD_STALE_MS = 10_000;
const MAX_PUSH_TRIES = 5;

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function cloneName(remote: string): string {
  const slug = remote.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(-60);
  const hash = createHash("sha1").update(remote).digest("hex").slice(0, 8);
  return `${slug || "factory"}-${hash}`;
}

export class Factory {
  private constructor(
    readonly dir: string,
    readonly remote: string,
  ) {}

  /** Clone the project factory into the cache when missing, else reuse the clone. */
  static async open(remote: string, opts: { cacheRoot?: string } = {}): Promise<Factory> {
    const root = opts.cacheRoot ?? cacheDir();
    const dir = join(root, cloneName(remote));
    if (!existsSync(join(dir, ".git"))) {
      const heads = await git(["ls-remote", "--heads", remote, "main"], { cwd: await ensureDir(root) });
      if (heads.stdout.trim() === "") throw new Error(`The project factory at ${remote} has not been published: it has no main branch. Run \`pf init --remote\` first.`);
      const tmp = `${dir}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
      try {
        await git(["clone", "--quiet", "-b", "main", remote, tmp], { cwd: root });
        try {
          await rename(tmp, dir);
        } catch (e) {
          if (!existsSync(join(dir, ".git"))) throw e;
        }
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
    }
    return new Factory(dir, remote);
  }

  private get lockPath(): string {
    return join(this.dir, ".git", "pf.lock");
  }

  private async tryAcquire(token: string): Promise<boolean> {
    const tmp = `${this.lockPath}.new-${process.pid}-${token}`;
    await writeFile(tmp, `${process.pid}\n${token}\n`);
    try {
      await link(tmp, this.lockPath);
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw e;
    } finally {
      await unlink(tmp).catch(() => undefined);
    }
  }

  /** Remove the lock when its holder is gone. A lock whose pid is alive is never removed, however old. */
  private async breakIfStale(): Promise<void> {
    const guardPath = `${this.lockPath}.break`;
    try {
      const fh = await open(guardPath, "wx");
      await fh.writeFile(`${process.pid}\n`);
      await fh.close();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const age = await stat(guardPath).then((st) => Date.now() - st.mtimeMs, () => 0);
      if (age > GUARD_STALE_MS) await unlink(guardPath).catch(() => undefined);
      return;
    }
    try {
      let content: string;
      let age: number;
      try {
        content = await readFile(this.lockPath, "utf8");
        age = Date.now() - (await stat(this.lockPath)).mtimeMs;
      } catch {
        return;
      }
      const pid = Number.parseInt(content, 10);
      const stale = Number.isInteger(pid) && pid > 0 ? !pidAlive(pid) : age > GUARD_STALE_MS;
      if (stale) await unlink(this.lockPath).catch(() => undefined);
    } finally {
      await unlink(guardPath).catch(() => undefined);
    }
  }

  /** Run `fn` holding the clone's inter-process lock. A lock whose holder process is gone is free. */
  async withLock<T>(fn: () => Promise<T>): Promise<T> {
    const deadline = Date.now() + LOCK_TIMEOUT_MS;
    const token = randomBytes(8).toString("hex");
    while (!(await this.tryAcquire(token))) {
      await this.breakIfStale();
      if (Date.now() > deadline) throw new Error(`Timed out waiting for the lock on ${this.dir}.`);
      await sleep(20 + Math.random() * 40);
    }
    try {
      return await fn();
    } finally {
      const held = await readFile(this.lockPath, "utf8").catch(() => "");
      if (held.split("\n")[1] === token) await unlink(this.lockPath).catch(() => undefined);
    }
  }

  private async syncUnlocked(): Promise<void> {
    await git(["rebase", "--abort"], { cwd: this.dir, allowFail: true });
    await git(["fetch", "--quiet", "origin", "main"], { cwd: this.dir });
    await git(["reset", "--quiet", "--hard", "origin/main"], { cwd: this.dir });
    await git(["checkout", "--quiet", "-f", "-B", "main", "origin/main"], { cwd: this.dir });
    await git(["clean", "--quiet", "-fd"], { cwd: this.dir });
  }

  /** Fetch origin main and hard-reset the local main to it. */
  sync(): Promise<void> {
    return this.withLock(() => this.syncUnlocked());
  }

  async load(): Promise<FactoryState> {
    return this.withLock(async () => {
      await this.syncUnlocked();
      const state = await loadState(this.dir);
      state.assignments = await listAssignments(this.dir);
      return state;
    });
  }

  private async restore(): Promise<void> {
    await git(["rebase", "--abort"], { cwd: this.dir, allowFail: true });
    await git(["reset", "--quiet", "--hard", "origin/main"], { cwd: this.dir });
    await git(["clean", "--quiet", "-fd"], { cwd: this.dir });
  }

  /** Sync, apply `mutate` to the working tree, commit as `driver` and push. Returns the resulting commit. */
  write(message: string, driver: string, mutate: (dir: string) => Promise<void> | void): Promise<string> {
    return this.withLock(async () => {
      const env = { ...identityEnv(driver), GIT_EDITOR: "true" };
      await this.syncUnlocked();
      try {
        await mutate(this.dir);
      } catch (e) {
        await this.restore();
        throw e;
      }
      await git(["add", "-A"], { cwd: this.dir });
      if ((await gitOut(["status", "--porcelain"], { cwd: this.dir })) === "") return gitOut(["rev-parse", "HEAD"], { cwd: this.dir });
      await git(["-c", "commit.gpgsign=false", "commit", "--quiet", "-m", message], { cwd: this.dir, env });

      let last = "";
      for (let attempt = 1; attempt <= MAX_PUSH_TRIES; attempt++) {
        const push = await git(["push", "--quiet", "origin", "main"], { cwd: this.dir, allowFail: true });
        if (push.code === 0) return gitOut(["rev-parse", "HEAD"], { cwd: this.dir });
        last = push.stderr.trim();
        await git(["fetch", "--quiet", "origin", "main"], { cwd: this.dir });
        const rebase = await git(["-c", "commit.gpgsign=false", "rebase", "origin/main"], { cwd: this.dir, env, allowFail: true });
        if (rebase.code !== 0) {
          const detail = (rebase.stdout + rebase.stderr).trim();
          await this.restore();
          throw new WriteConflictError(`Rebasing "${message}" onto origin/main conflicted; nothing was pushed.\n${detail}`);
        }
      }
      await this.restore();
      throw new Error(`Could not push "${message}" to ${this.remote} after ${MAX_PUSH_TRIES} tries: ${last}`);
    });
  }
}

async function ensureDir(dir: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  return dir;
}
