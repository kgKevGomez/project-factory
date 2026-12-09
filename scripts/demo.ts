// Runs `pf serve` against a sample project factory in a temp directory. Needs packages/web/dist (`bun run build:web`).
// Extra arguments go to `pf serve`, e.g. `bun run demo --port 4748` to run beside another demo.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createSampleFactory } from "./sample-factory.ts";

const root = await mkdtemp(join(tmpdir(), "pf-demo-"));
const { remote, prStates } = await createSampleFactory(root);

const main = resolve(import.meta.dir, "..", "packages", "cli", "src", "main.ts");
const server = Bun.spawn(["bun", main, "serve", ...process.argv.slice(2)], {
  stdout: "inherit",
  stderr: "inherit",
  env: {
    ...process.env,
    PF_FACTORY: remote,
    PF_CACHE_DIR: join(root, "demo-cache"),
    PF_DRIVER: "kevin@acme.com",
    PF_PR_STATES_FILE: prStates,
  },
});

const stop = () => server.kill("SIGINT");
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
const code = await server.exited;
await rm(root, { recursive: true, force: true });
process.exit(code);
