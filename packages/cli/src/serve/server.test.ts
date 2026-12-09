import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Factory, startAssignment } from "@pf/core";
import { ProjectExport, check } from "@pf/schema";
import { createSampleFactory, LEE, TASKS } from "../../../../scripts/sample-factory.ts";
import { startServer, type RunningServer } from "./server.ts";
import { clearEmbeddedSite, setEmbeddedSite } from "./site.ts";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
}, 30_000);

async function sample(): Promise<{ root: string; remote: string }> {
  const root = await mkdtemp(join(tmpdir(), "pf-serve-"));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const { remote } = await createSampleFactory(root);
  return { root, remote };
}

async function openClone(remote: string, cache: string): Promise<Factory> {
  const saved = process.env.PF_CACHE_DIR;
  process.env.PF_CACHE_DIR = cache;
  try {
    return await Factory.open(remote);
  } finally {
    if (saved === undefined) delete process.env.PF_CACHE_DIR;
    else process.env.PF_CACHE_DIR = saved;
  }
}

async function serve(root: string, remote: string, intervalSeconds: number): Promise<{ server: RunningServer; factory: Factory; logs: string[] }> {
  const factory = await openClone(remote, join(root, "serve-cache"));
  const logs: string[] = [];
  const server = await startServer({ factory, driver: "kevin@acme.com", port: 0, intervalSeconds, log: (l) => logs.push(l) });
  cleanup.push(() => server.stop());
  return { server, factory, logs };
}

/** Reads the event stream until `done` accepts the text received so far. */
async function readEvents(url: string, done: (text: string) => boolean, ms = 15_000): Promise<{ text: string; stop(): void }> {
  const ctl = new AbortController();
  const res = await fetch(url, { signal: ctl.signal });
  expect(res.headers.get("content-type")).toBe("text/event-stream");
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let text = "";
  const deadline = Date.now() + ms;
  while (!done(text) && Date.now() < deadline) {
    const r = await Promise.race([reader.read(), Bun.sleep(deadline - Date.now()).then(() => null)]);
    if (!r || r.done) break;
    text += decoder.decode(r.value);
  }
  return { text, stop: () => ctl.abort() };
}

function changeFiles(text: string): string[] {
  const out: string[] = [];
  for (const block of text.split("\n\n")) {
    if (!block.startsWith("event: change\n")) continue;
    const data = block.split("\n").find((l) => l.startsWith("data: "));
    if (data) out.push(...(JSON.parse(data.slice(6)) as { files: string[] }).files);
  }
  return out;
}

test("serves config and the in-memory export, and pushes a change event when another clone starts an assignment", async () => {
  const { root, remote } = await sample();
  const { server } = await serve(root, remote, 0.3);

  const config = await fetch(`${server.url}/config.json`);
  expect(await config.json()).toEqual({ data: "/data/", events: "/events", driver: "kevin@acme.com" });

  const res = await fetch(`${server.url}/data/project.json`);
  expect(res.headers.get("content-type")).toContain("application/json");
  const project: unknown = await res.json();
  const valid = check(ProjectExport, project);
  expect(valid.ok).toBe(true);
  expect((await fetch(`${server.url}/data/stories/s-2b02.json`)).status).toBe(200);
  expect((await fetch(`${server.url}/data/stories/s-ffff.json`)).status).toBe(404);
  expect((await fetch(`${server.url}/nowhere.png`)).status).toBe(404);

  const events = readEvents(`${server.url}/events`, (t) => changeFiles(t).includes("project.json"));
  await Bun.sleep(300);
  const [story, task] = TASKS.startable.split("/") as [string, string];
  const other = await openClone(remote, join(root, "other-cache"));
  await startAssignment(other.dir, { story, task, driver: LEE, worktree: "/work/api", lifetimeMinutes: 120, model: "claude-haiku-5" });
  const got = await events;
  got.stop();
  expect(changeFiles(got.text)).toContain("project.json");
  expect(got.text.startsWith(": connected")).toBe(true);

  const after = (await (await fetch(`${server.url}/data/project.json`)).json()) as { assignments: { story: string; task: string }[] };
  expect(after.assignments.some((a) => a.story === story && a.task === task)).toBe(true);
}, 30_000);

test("a rebuild with nothing new sends no event", async () => {
  const { root, remote } = await sample();
  const { server } = await serve(root, remote, 3600);
  const events = readEvents(`${server.url}/events`, () => false, 1500);
  await server.refresh();
  await server.refresh();
  const got = await events;
  got.stop();
  expect(changeFiles(got.text)).toEqual([]);
}, 30_000);

test("a change made inside the managed clone by another process shows up without a fetch interval, and the server's own loads do not loop", async () => {
  const { root, remote } = await sample();
  const factory = await openClone(remote, join(root, "serve-cache"));
  let loads = 0;
  const load = factory.load.bind(factory);
  factory.load = () => {
    loads++;
    return load();
  };
  const server = await startServer({ factory, driver: "kevin@acme.com", port: 0, intervalSeconds: 3600, log: () => {} });
  cleanup.push(() => server.stop());
  expect(loads).toBe(1);
  await Bun.sleep(2500);
  expect(loads).toBe(1);

  const events = readEvents(`${server.url}/events`, (t) => changeFiles(t).includes("project.json"), 5000);
  await Bun.sleep(200);
  const [story, task] = TASKS.startable.split("/") as [string, string];
  await startAssignment(factory.dir, { story, task, driver: LEE, worktree: "/work/api", lifetimeMinutes: 120 });
  const got = await events;
  got.stop();
  expect(changeFiles(got.text)).toContain("project.json");
  await Bun.sleep(2000);
  expect(loads).toBe(2);
}, 30_000);

test("a failed load keeps the last good export and logs one line", async () => {
  const { root, remote } = await sample();
  const { server, factory, logs } = await serve(root, remote, 3600);
  const before = await (await fetch(`${server.url}/data/project.json`)).text();
  factory.load = () => Promise.reject(new Error("remote unreachable"));
  await server.refresh();
  expect(logs).toHaveLength(1);
  expect(logs[0]).toContain("remote unreachable");
  expect(await (await fetch(`${server.url}/data/project.json`)).text()).toBe(before);
}, 30_000);

test("serves the embedded site at / and 404 for unknown paths", async () => {
  const { root, remote } = await sample();
  setEmbeddedSite({ "/index.html": { type: "text/html; charset=utf-8", base64: Buffer.from("<h1>pf</h1>").toString("base64") } });
  cleanup.push(async () => clearEmbeddedSite());
  const { server } = await serve(root, remote, 3600);
  const res = await fetch(`${server.url}/`);
  expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
  expect(await res.text()).toBe("<h1>pf</h1>");
  expect((await fetch(`${server.url}/other.js`)).status).toBe(404);
}, 30_000);
