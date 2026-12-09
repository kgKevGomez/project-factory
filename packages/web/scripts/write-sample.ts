import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildSample } from "../src/sample/index.ts";

const root = join(import.meta.dir, "..", "public");
const bundle = buildSample(new Date());

await rm(join(root, "data"), { recursive: true, force: true });
await mkdir(join(root, "data", "stories"), { recursive: true });
const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
await writeFile(join(root, "data", "project.json"), json(bundle.project));
await writeFile(join(root, "data", "discovery.json"), json(bundle.discovery));
for (const [id, story] of Object.entries(bundle.stories)) await writeFile(join(root, "data", "stories", `${id}.json`), json(story));
await writeFile(join(root, "config.json"), json({ data: "./data/", events: null, driver: "kevin@acme.com" }));
