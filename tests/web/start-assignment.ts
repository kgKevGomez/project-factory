// Starts an assignment on the remote from its own managed clone, as another driver on another machine would.
//   bun tests/web/start-assignment.ts <remote> <cache dir> <story> <task> <driver>
import { Factory, startAssignment } from "../../packages/core/src/index.ts";

const [remote, cache, story, task, driver] = process.argv.slice(2);
if (!remote || !cache || !story || !task || !driver) {
  console.error("usage: bun tests/web/start-assignment.ts <remote> <cache dir> <story> <task> <driver>");
  process.exit(2);
}
process.env.PF_CACHE_DIR = cache;
process.env.PF_HOST = "lee-thinkpad";
const factory = await Factory.open(remote);
const a = await startAssignment(factory.dir, { story, task, driver, worktree: "/home/lee/work/api", lifetimeMinutes: 120, model: "claude-haiku-5" });
console.log(JSON.stringify({ story, task, expires_at: a.payload.expires_at }));
