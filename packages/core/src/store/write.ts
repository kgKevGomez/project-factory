import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  DiscoveryFront,
  Evidence,
  FactoryConfig,
  FeatureFront,
  parse,
  Session,
  SessionRating,
  StoryFront,
  TaskFront,
} from "@pf/schema";
import { stringify } from "yaml";
import { formatFrontMatter, slugify } from "./format.ts";

/** `<id>-<slug>`: the directory name of a story under `stories/`. */
export function storyDirName(id: string, title: string): string {
  const slug = slugify(title);
  return slug ? `${id}-${slug}` : id;
}

function put(path: string, text: string, onceOnly: boolean): string {
  if (onceOnly && existsSync(path)) throw new Error(`${path} already exists; session and evidence records are write-once`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, { flag: onceOnly ? "wx" : "w" });
  return path;
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

function storyPath(dir: string, storyDir: string, ...rest: string[]): string {
  if (!storyDir || storyDir.includes("/") || storyDir.includes("\\") || storyDir === "." || storyDir === "..") {
    throw new Error(`invalid story directory name: ${storyDir}`);
  }
  return join(dir, "stories", storyDir, ...rest);
}

export function writeConfig(dir: string, config: FactoryConfig): string {
  const c = parse(FactoryConfig, config, "factory.yml");
  return put(join(dir, "factory.yml"), stringify(c, { lineWidth: 0, schema: "core" }), false);
}

export function writeDiscovery(dir: string, record: { front: DiscoveryFront; body: string }): string {
  const front = parse(DiscoveryFront, record.front, "discovery record");
  return put(join(dir, "discovery", `${front.id}.md`), formatFrontMatter(front, record.body), false);
}

export function writeFeature(dir: string, record: { front: FeatureFront; body: string }): string {
  const front = parse(FeatureFront, record.front, "Feature");
  return put(join(dir, "features", `${front.id}.md`), formatFrontMatter(front, record.body), false);
}

export function writeStory(dir: string, storyDir: string, front: StoryFront, body: string): string {
  const f = parse(StoryFront, front, "story");
  return put(storyPath(dir, storyDir, "story.md"), formatFrontMatter(f, body), false);
}

export function writeTask(dir: string, storyDir: string, front: TaskFront, body: string): string {
  const f = parse(TaskFront, front, "task");
  return put(storyPath(dir, storyDir, "tasks", `${f.id}.md`), formatFrontMatter(f, body), false);
}

export function writeSession(dir: string, storyDir: string, session: Session): string {
  const s = parse(Session, session, "session");
  return put(storyPath(dir, storyDir, "sessions", `${s.id}.json`), json(s), true);
}

export function writePlan(dir: string, storyDir: string, sessionId: string, markdown: string): string {
  parse(Session.properties.id, sessionId, "session id");
  return put(storyPath(dir, storyDir, "sessions", `${sessionId}.plan.md`), markdown.endsWith("\n") ? markdown : `${markdown}\n`, false);
}

export function writeRating(dir: string, storyDir: string, rating: SessionRating): string {
  const r = parse(SessionRating, rating, "session rating");
  return put(storyPath(dir, storyDir, "sessions", `${r.session}.rating.json`), json(r), false);
}

export function writeEvidence(dir: string, storyDir: string, evidence: Evidence): string {
  const e = parse(Evidence, evidence, "evidence");
  return put(storyPath(dir, storyDir, "evidence", `${e.id}.json`), json(e), true);
}
