import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { StoryFront, TaskFront } from "@pf/schema";
import { git } from "../git.ts";
import { initFactory, publishFactory } from "./init.ts";

export const DRIVER = "dev@example.com";

export async function tempDir(prefix = "pf-store-"): Promise<string> {
  return mkdtemp(join(tmpdir(), prefix));
}

/** A bare remote holding a freshly initialised project factory. */
export async function publishedRemote(): Promise<{ remote: string; root: string }> {
  const root = await tempDir();
  const remote = join(root, "remote.git");
  await git(["init", "--bare", "-b", "main", remote], { cwd: root });
  const seed = join(root, "seed");
  await initFactory(seed, { project: "demo", driver: DRIVER });
  await publishFactory(seed, remote);
  return { remote, root };
}

export function storyFront(id = "s-7f3a", title = "Export invoices"): StoryFront {
  return {
    schema: 1,
    id,
    title,
    author: DRIVER,
    created: "2026-12-01",
    priority: 1,
    discovery: [],
    depends_on: [],
    repos: [],
    acceptance: [{ id: "ac-1", text: "Invoices export as CSV", verify: "automated" }],
    open_questions: [],
    ready: null,
    signoff: null,
    cancelled: null,
  };
}

export function taskFront(id: string, title = "Do it"): TaskFront {
  return { schema: 1, id, title, covers: ["ac-1"], blocked_by: [], repo: null, impacted_areas: [], prs: [], closed: null };
}
