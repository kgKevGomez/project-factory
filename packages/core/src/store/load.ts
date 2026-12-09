import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type ActivityEntry,
  check,
  DiscoveryFront,
  Evidence,
  FactoryConfig,
  type FactoryState,
  FeatureFront,
  type FeatureRecord,
  type Problem,
  Session,
  SessionRating,
  StoryFront,
  type StoryRecord,
  type TaskRecord,
  TaskFront,
  type DiscoveryRecord,
} from "@pf/schema";
import { parse as parseYaml } from "yaml";
import { git } from "../git.ts";
import { iso } from "../env.ts";
import { parseFrontMatter } from "./format.ts";

type TSchema = Parameters<typeof check>[0];
type Static<S extends TSchema> = Extract<ReturnType<typeof check<S>>, { ok: true }>["value"];

export const EMPTY_CONFIG: FactoryConfig = { schema: 1, project: "", repos: [], areas: [] };

function isMissing(e: unknown): boolean {
  return (e as NodeJS.ErrnoException)?.code === "ENOENT" || (e as NodeJS.ErrnoException)?.code === "ENOTDIR";
}

async function entries(dir: string): Promise<{ name: string; dir: boolean }[]> {
  try {
    const list = await readdir(dir, { withFileTypes: true });
    return list.map((d) => ({ name: d.name, dir: d.isDirectory() })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  } catch (e) {
    if (isMissing(e)) return [];
    throw e;
  }
}

class Loader {
  readonly problems: Problem[] = [];
  constructor(readonly root: string) {}

  fail(path: string, message: string): void {
    this.problems.push({ path, message, severity: "error" });
  }

  async text(rel: string): Promise<string | undefined> {
    try {
      return await readFile(join(this.root, rel), "utf8");
    } catch (e) {
      this.fail(rel, isMissing(e) ? "file is missing" : `cannot read file: ${(e as Error).message}`);
      return undefined;
    }
  }

  validate<S extends TSchema>(schema: S, value: unknown, rel: string): Static<S> | undefined {
    const r = check(schema, value);
    if (r.ok) return r.value;
    this.fail(rel, r.errors.join("; "));
    return undefined;
  }

  async markdown<S extends TSchema>(schema: S, rel: string): Promise<{ front: Static<S>; body: string } | undefined> {
    const text = await this.text(rel);
    if (text === undefined) return undefined;
    let parsed: { front: unknown; body: string };
    try {
      parsed = parseFrontMatter(text);
    } catch (e) {
      this.fail(rel, (e as Error).message);
      return undefined;
    }
    const front = this.validate(schema, parsed.front, rel);
    return front === undefined ? undefined : { front, body: parsed.body };
  }

  async json<S extends TSchema>(schema: S, rel: string): Promise<Static<S> | undefined> {
    const text = await this.text(rel);
    if (text === undefined) return undefined;
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch (e) {
      this.fail(rel, `invalid JSON: ${(e as Error).message}`);
      return undefined;
    }
    return this.validate(schema, value, rel);
  }
}

async function loadConfig(l: Loader): Promise<FactoryConfig> {
  const text = await l.text("factory.yml");
  if (text === undefined) return EMPTY_CONFIG;
  let value: unknown;
  try {
    value = parseYaml(text, { schema: "core" });
  } catch (e) {
    l.fail("factory.yml", `invalid YAML: ${(e as Error).message}`);
    return EMPTY_CONFIG;
  }
  return l.validate(FactoryConfig, value, "factory.yml") ?? EMPTY_CONFIG;
}

async function loadDiscovery(l: Loader): Promise<DiscoveryRecord[]> {
  const out: DiscoveryRecord[] = [];
  for (const f of await entries(join(l.root, "discovery"))) {
    if (f.dir || !f.name.endsWith(".md")) continue;
    const rel = `discovery/${f.name}`;
    const rec = await l.markdown(DiscoveryFront, rel);
    if (!rec) continue;
    if (`${rec.front.id}.md` !== f.name) {
      l.fail(rel, `file name does not match record id ${rec.front.id}`);
      continue;
    }
    out.push(rec);
  }
  return out.sort((a, b) => (a.front.id < b.front.id ? -1 : a.front.id > b.front.id ? 1 : 0));
}

async function loadFeatures(l: Loader): Promise<FeatureRecord[]> {
  const out: FeatureRecord[] = [];
  for (const f of await entries(join(l.root, "features"))) {
    if (f.dir || !f.name.endsWith(".md")) continue;
    const rel = `features/${f.name}`;
    const rec = await l.markdown(FeatureFront, rel);
    if (!rec) continue;
    if (`${rec.front.id}.md` !== f.name) {
      l.fail(rel, `file name does not match Feature id ${rec.front.id}`);
      continue;
    }
    out.push(rec);
  }
  return out.sort((a, b) => (a.front.id < b.front.id ? -1 : a.front.id > b.front.id ? 1 : 0));
}

const taskNumber = (id: string) => Number(id.slice(1));

async function loadStory(l: Loader, dirName: string): Promise<StoryRecord | undefined> {
  const base = `stories/${dirName}`;
  const story = await l.markdown(StoryFront, `${base}/story.md`);
  if (!story) return undefined;
  if (dirName !== story.front.id && !dirName.startsWith(`${story.front.id}-`)) {
    l.fail(`${base}/story.md`, `directory name does not start with story id ${story.front.id}`);
    return undefined;
  }

  const tasks: TaskRecord[] = [];
  for (const f of await entries(join(l.root, base, "tasks"))) {
    if (f.dir || !f.name.endsWith(".md")) continue;
    const rel = `${base}/tasks/${f.name}`;
    const rec = await l.markdown(TaskFront, rel);
    if (!rec) continue;
    if (`${rec.front.id}.md` !== f.name) {
      l.fail(rel, `file name does not match task id ${rec.front.id}`);
      continue;
    }
    tasks.push({ front: rec.front, body: rec.body });
  }
  tasks.sort((a, b) => taskNumber(a.front.id) - taskNumber(b.front.id));

  const sessions: StoryRecord["sessions"] = [];
  const ratings: StoryRecord["ratings"] = [];
  const plans: Record<string, string> = {};
  for (const f of await entries(join(l.root, base, "sessions"))) {
    if (f.dir) continue;
    const rel = `${base}/sessions/${f.name}`;
    if (f.name.endsWith(".rating.json")) {
      const r = await l.json(SessionRating, rel);
      if (!r) continue;
      if (`${r.session}.rating.json` !== f.name) l.fail(rel, `file name does not match session id ${r.session}`);
      else ratings.push(r);
    } else if (f.name.endsWith(".plan.md")) {
      const text = await l.text(rel);
      if (text !== undefined) plans[f.name.slice(0, -".plan.md".length)] = text;
    } else if (f.name.endsWith(".json")) {
      const s = await l.json(Session, rel);
      if (!s) continue;
      if (`${s.id}.json` !== f.name) l.fail(rel, `file name does not match session id ${s.id}`);
      else sessions.push(s);
    }
  }

  const evidence: StoryRecord["evidence"] = [];
  for (const f of await entries(join(l.root, base, "evidence"))) {
    if (f.dir || !f.name.endsWith(".json")) continue;
    const rel = `${base}/evidence/${f.name}`;
    const e = await l.json(Evidence, rel);
    if (!e) continue;
    if (`${e.id}.json` !== f.name) l.fail(rel, `file name does not match evidence id ${e.id}`);
    else evidence.push(e);
  }

  return { dir: dirName, front: story.front, body: story.body, tasks, sessions, plans, ratings, evidence };
}

async function loadHistory(dir: string): Promise<{ commit: string; activity: ActivityEntry[] }> {
  const head = await git(["rev-parse", "--verify", "-q", "HEAD"], { cwd: dir, allowFail: true });
  if (head.code !== 0) return { commit: "", activity: [] };
  const log = await git(["log", "-200", "--format=%H%x1f%at%x1f%ae%x1f%s%x1e"], { cwd: dir, allowFail: true });
  const activity: ActivityEntry[] = [];
  for (const rec of log.stdout.split("\x1e")) {
    const [commit, at, author, subject] = rec.replace(/^\n/, "").split("\x1f");
    if (!commit || at === undefined) continue;
    activity.push({ at: iso(new Date(Number(at) * 1000)), author: author ?? "", subject: subject ?? "", commit });
  }
  return { commit: head.stdout.trim(), activity };
}

/** Read the working tree at `dir`. Bad files become `problems` and are left out. `assignments` is empty. */
export async function loadState(dir: string): Promise<FactoryState> {
  const l = new Loader(dir);
  const config = await loadConfig(l);
  const discovery = await loadDiscovery(l);
  const features = await loadFeatures(l);
  const stories: StoryRecord[] = [];
  for (const d of await entries(join(dir, "stories"))) {
    if (!d.dir) continue;
    const s = await loadStory(l, d.name);
    if (s) stories.push(s);
  }
  stories.sort((a, b) => (a.front.id < b.front.id ? -1 : a.front.id > b.front.id ? 1 : 0));
  const { commit, activity } = await loadHistory(dir);
  return { config, discovery, features, stories, assignments: [], commit, activity, problems: l.problems };
}

export function findStory(state: FactoryState, storyId: string): StoryRecord | undefined {
  return state.stories.find((s) => s.front.id === storyId);
}
