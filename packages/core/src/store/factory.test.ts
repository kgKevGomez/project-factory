import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { git, gitOut } from "../git.ts";
import { Factory, resolveFactoryRemote, WriteConflictError, readCodeRepoLink, writeCodeRepoLink, initFactory } from "./index.ts";
import { finishAssignment, startAssignment } from "../assignments/index.ts";
import { DRIVER, publishedRemote, storyFront, tempDir } from "./fixtures.ts";
import { storyDirName, writeStory } from "./write.ts";

const filesOnRemote = async (remote: string) => (await gitOut(["ls-tree", "-r", "--name-only", "main"], { cwd: remote })).split("\n");
const put = (name: string, text: string) => async (dir: string) => {
  await mkdir(join(dir, name, ".."), { recursive: true });
  await writeFile(join(dir, name), text);
};

describe("Factory", () => {
  test("open clones once and reuses the clone; an unpublished remote is refused", async () => {
    const { remote, root } = await publishedRemote();
    const cacheRoot = join(root, "cache");
    const a = await Factory.open(remote, { cacheRoot });
    const b = await Factory.open(remote, { cacheRoot });
    expect(b.dir).toBe(a.dir);
    expect(existsSync(join(a.dir, "factory.yml"))).toBe(true);

    const empty = join(root, "empty.git");
    await git(["init", "--bare", "-b", "main", empty], { cwd: root });
    await expect(Factory.open(empty, { cacheRoot })).rejects.toThrow(/not been published/);
  });

  test("write commits as the driver and pushes; no change returns the current commit", async () => {
    const { remote, root } = await publishedRemote();
    const f = await Factory.open(remote, { cacheRoot: join(root, "cache") });
    const sha = await f.write("pf: add note", "ann@example.com", put("notes/a.txt", "a\n"));
    expect(await gitOut(["rev-parse", "main"], { cwd: remote })).toBe(sha);
    expect(await gitOut(["log", "-1", "--format=%ae|%s"], { cwd: remote })).toBe("ann@example.com|pf: add note");
    expect(await f.write("pf: nothing", DRIVER, () => {})).toBe(sha);
    const state = await f.load().catch((e: Error) => e);
    if (!(state instanceof Error)) expect(state.activity[0]?.commit).toBe(sha);
  });

  test("a failing mutate leaves the clone clean", async () => {
    const { remote, root } = await publishedRemote();
    const f = await Factory.open(remote, { cacheRoot: join(root, "cache") });
    await expect(
      f.write("x", DRIVER, async (dir) => {
        await writeFile(join(dir, "junk.txt"), "x");
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await gitOut(["status", "--porcelain"], { cwd: f.dir })).toBe("");
  });

  test("a rejected push is rebased and retried; both files reach the remote", async () => {
    const { remote, root } = await publishedRemote();
    const a = await Factory.open(remote, { cacheRoot: join(root, "cache-a") });
    const b = await Factory.open(remote, { cacheRoot: join(root, "cache-b") });
    await b.write("pf: b", "b@example.com", async (dir) => {
      await a.write("pf: a", "a@example.com", put("a.txt", "a\n"));
      await put("b.txt", "b\n")(dir);
    });
    const files = await filesOnRemote(remote);
    expect(files).toContain("a.txt");
    expect(files).toContain("b.txt");
    const subjects = (await gitOut(["log", "--format=%s"], { cwd: remote })).split("\n");
    expect(subjects.slice(0, 2)).toEqual(["pf: b", "pf: a"]);
    expect(await gitOut(["status", "--porcelain"], { cwd: b.dir })).toBe("");
  });

  test("a rebase conflict raises WriteConflictError and leaves the clone usable", async () => {
    const { remote, root } = await publishedRemote();
    const a = await Factory.open(remote, { cacheRoot: join(root, "cache-a") });
    const b = await Factory.open(remote, { cacheRoot: join(root, "cache-b") });
    await a.write("pf: shared", DRIVER, put("shared.txt", "one\ntwo\nthree\n"));
    const err = await b
      .write("pf: b edits", "b@example.com", async (dir) => {
        await a.write("pf: a edits", "a@example.com", put("shared.txt", "one\nA\nthree\n"));
        await put("shared.txt", "one\nB\nthree\n")(dir);
      })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WriteConflictError);
    expect(await gitOut(["status", "--porcelain"], { cwd: b.dir })).toBe("");
    expect(existsSync(join(b.dir, ".git", "rebase-merge"))).toBe(false);
    expect(await gitOut(["show", "main:shared.txt"], { cwd: remote })).toBe("one\nA\nthree");
    await b.write("pf: later", "b@example.com", put("later.txt", "ok\n"));
    expect(await filesOnRemote(remote)).toContain("later.txt");
    expect(await readFile(join(b.dir, "shared.txt"), "utf8")).toBe("one\nA\nthree\n");
  });

  test("eight separate processes writing through one clone all land", async () => {
    const { remote, root } = await publishedRemote();
    const cacheRoot = join(root, "cache");
    const script = join(root, "writer.ts");
    await writeFile(
      script,
      `import { Factory } from ${JSON.stringify(join(import.meta.dir, "index.ts"))};
const [remote, cacheRoot, n] = process.argv.slice(2);
const f = await Factory.open(remote!, { cacheRoot });
await f.write("pf: writer " + n, "w" + n + "@example.com", async (dir) => {
  await Bun.write(dir + "/writers/" + n + ".txt", n + "\\n");
});
`,
    );
    const procs = Array.from({ length: 8 }, (_, i) =>
      Bun.spawn(["bun", script, remote, cacheRoot, String(i)], { stdout: "pipe", stderr: "pipe", env: { ...process.env } }),
    );
    const results = await Promise.all(
      procs.map(async (p) => ({ code: await p.exited, err: await new Response(p.stderr).text() })),
    );
    expect(results.map((r) => r.err.trim()).filter(Boolean)).toEqual([]);
    expect(results.map((r) => r.code)).toEqual(Array(8).fill(0));
    const files = await filesOnRemote(remote);
    for (let i = 0; i < 8; i++) expect(files).toContain(`writers/${i}.txt`);
    expect((await gitOut(["log", "--format=%s"], { cwd: remote })).split("\n")).toHaveLength(9);
  }, 60_000);

  test("a lock left by a dead process or an old lock is recovered", async () => {
    const { remote, root } = await publishedRemote();
    const f = await Factory.open(remote, { cacheRoot: join(root, "cache") });
    const lock = join(f.dir, ".git", "pf.lock");

    const dead = Bun.spawn(["true"]);
    await dead.exited;
    await writeFile(lock, `${dead.pid}\n`);
    expect(await f.withLock(async () => "dead holder recovered")).toBe("dead holder recovered");
    expect(existsSync(lock)).toBe(false);

    await writeFile(lock, "");
    const old = new Date(Date.now() - 120_000);
    await utimes(lock, old, old);
    expect(await f.withLock(async () => "unreadable old lock recovered")).toBe("unreadable old lock recovered");
    expect(existsSync(lock)).toBe(false);
  });

  test("a lock whose holder is alive is never taken, however old; release leaves another holder's lock alone", async () => {
    const { remote, root } = await publishedRemote();
    const f = await Factory.open(remote, { cacheRoot: join(root, "cache") });
    const lock = join(f.dir, ".git", "pf.lock");
    let secondEntered = false;
    let second: Promise<void> | undefined;
    await f.withLock(async () => {
      const old = new Date(Date.now() - 120_000);
      await utimes(lock, old, old);
      second = f.withLock(async () => {
        secondEntered = true;
      });
      await new Promise((r) => setTimeout(r, 400));
      expect(secondEntered).toBe(false);
    });
    await second;
    expect(secondEntered).toBe(true);

    await f.withLock(async () => {
      await writeFile(lock, `${process.pid}\nsomeone-else\n`);
    });
    expect(await readFile(lock, "utf8")).toBe(`${process.pid}\nsomeone-else\n`);
    await rm(lock);
  });

  test("sync recovers a clone left with uncommitted changes to a file someone else changed", async () => {
    const { remote, root } = await publishedRemote();
    const a = await Factory.open(remote, { cacheRoot: join(root, "cache-a") });
    const b = await Factory.open(remote, { cacheRoot: join(root, "cache-b") });
    await appendFile(join(a.dir, "factory.yml"), "# half written\n");
    await writeFile(join(a.dir, "stray.txt"), "x");
    await b.write("pf: edit config", "b@example.com", async (dir) => {
      await appendFile(join(dir, "factory.yml"), "# from b\n");
    });
    await a.sync();
    expect(await gitOut(["status", "--porcelain"], { cwd: a.dir })).toBe("");
    expect(await readFile(join(a.dir, "factory.yml"), "utf8")).toContain("# from b");
    await a.write("pf: after", "a@example.com", put("after.txt", "ok\n"));
    expect(await filesOnRemote(remote)).toContain("after.txt");
  });

  test("load from several processes while assignments start and finish elsewhere all succeed", async () => {
    const { remote, root } = await publishedRemote();
    const reader = await Factory.open(remote, { cacheRoot: join(root, "cache-reader") });
    const other = await Factory.open(remote, { cacheRoot: join(root, "cache-other") });
    const script = join(root, "loader.ts");
    await writeFile(
      script,
      `import { Factory } from ${JSON.stringify(join(import.meta.dir, "index.ts"))};
const f = await Factory.open(process.argv[2]!, { cacheRoot: process.argv[3] });
for (let i = 0; i < 6; i++) await f.load();
`,
    );
    const procs = Array.from({ length: 5 }, () =>
      Bun.spawn(["bun", script, remote, join(root, "cache-reader")], { stdout: "pipe", stderr: "pipe", env: { ...process.env } }),
    );
    for (let i = 1; i <= 6; i++) {
      const a = await startAssignment(other.dir, { story: "s-7f3a", task: `t${i}`, driver: DRIVER, worktree: join(root, "wt"), lifetimeMinutes: 30 });
      await finishAssignment(other.dir, a);
    }
    const results = await Promise.all(procs.map(async (p) => ({ code: await p.exited, err: await new Response(p.stderr).text() })));
    expect(results.map((r) => r.err.trim()).filter(Boolean)).toEqual([]);
    expect(results.map((r) => r.code)).toEqual(Array(5).fill(0));
    expect((await reader.load()).assignments).toEqual([]);
  }, 90_000);

  test("the lock is exclusive while held", async () => {
    const { remote, root } = await publishedRemote();
    const f = await Factory.open(remote, { cacheRoot: join(root, "cache") });
    const order: string[] = [];
    await Promise.all([
      f.withLock(async () => {
        order.push("a1");
        await new Promise((r) => setTimeout(r, 150));
        order.push("a2");
      }),
      f.withLock(async () => {
        order.push("b1");
        await new Promise((r) => setTimeout(r, 50));
        order.push("b2");
      }),
    ]);
    expect([order.join(","), ]).toContain(order[0] === "a1" ? "a1,a2,b1,b2" : "b1,b2,a1,a2");
  });

  test("a story written through Factory.write loads back", async () => {
    const { remote, root } = await publishedRemote();
    const f = await Factory.open(remote, { cacheRoot: join(root, "cache") });
    await f.write("pf: add story", DRIVER, (dir) => {
      writeStory(dir, storyDirName("s-7f3a", "Export invoices"), storyFront(), "body");
    });
    const state = await f.load();
    expect(state.stories.map((s) => s.front.id)).toEqual(["s-7f3a"]);
    expect(state.activity[0]?.subject).toBe("pf: add story");
    expect(state.assignments).toEqual([]);
  });
});

describe("resolveFactoryRemote", () => {
  test("PF_FACTORY, then .pf.yml walking up, then a factory checkout's origin", async () => {
    const saved = process.env.PF_FACTORY;
    delete process.env.PF_FACTORY;
    try {
      const root = await tempDir();
      const repo = join(root, "code");
      await mkdir(join(repo, "src", "deep"), { recursive: true });
      await expect(resolveFactoryRemote(join(repo, "src"))).rejects.toThrow(/\.pf\.yml/);

      writeCodeRepoLink(repo, { factory: "git@example.com:acme/f.git", repo: "api" });
      expect(readCodeRepoLink(join(repo, "src", "deep"))).toEqual({ factory: "git@example.com:acme/f.git", repo: "api" });
      expect(await resolveFactoryRemote(join(repo, "src", "deep"))).toEqual({ remote: "git@example.com:acme/f.git", repo: "api" });

      process.env.PF_FACTORY = "/tmp/other.git";
      expect(await resolveFactoryRemote(repo)).toEqual({ remote: "/tmp/other.git", repo: "api" });
      expect(await resolveFactoryRemote(root)).toEqual({ remote: "/tmp/other.git", repo: null });
      delete process.env.PF_FACTORY;

      const checkout = join(root, "checkout");
      await initFactory(checkout, { project: "demo", driver: DRIVER });
      await git(["remote", "add", "origin", "/srv/factory.git"], { cwd: checkout });
      expect(await resolveFactoryRemote(checkout)).toEqual({ remote: "/srv/factory.git", repo: null });
    } finally {
      if (saved === undefined) delete process.env.PF_FACTORY;
      else process.env.PF_FACTORY = saved;
    }
  });
});
