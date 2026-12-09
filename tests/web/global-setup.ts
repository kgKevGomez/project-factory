import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..", "..");

export default async function globalSetup(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "pf-web-"));
  process.env.PF_WEB_DIR = dir;
  const out = execFileSync("bun", [join(root, "scripts", "sample-factory.ts"), dir], { cwd: root, encoding: "utf8" });
  const info: { remote: string; prStates: string } = JSON.parse(out.trim().split("\n").at(-1) ?? "");
  process.env.PF_WEB_SAMPLE = JSON.stringify(info);

  const env = {
    ...process.env,
    PF_FACTORY: info.remote,
    PF_CACHE_DIR: join(dir, "serve-cache"),
    PF_DRIVER: "kevin@acme.com",
    PF_HOST: "kevin-mbp",
    PF_PR_STATES_FILE: info.prStates,
  };
  const server = spawn("bun", [join(root, "packages", "cli", "src", "main.ts"), "serve", "--port", "0", "--no-open", "--interval", "1"], {
    cwd: root,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  process.env.PF_WEB_PID = String(server.pid);

  const url = await new Promise<string>((resolveUrl, reject) => {
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => reject(new Error(`pf serve did not print its address in 60 seconds.\n${stderr}`)), 60_000);
    server.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    server.stdout.on("data", (d: Buffer) => {
      stdout += d.toString();
      const m = /^pf serve: (http:\/\/127\.0\.0\.1:\d+)$/m.exec(stdout);
      if (m?.[1]) {
        clearTimeout(timer);
        resolveUrl(m[1]);
      }
    });
    server.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`pf serve exited with ${code}.\n${stderr}`));
    });
  });
  process.env.PF_WEB_URL = url;
}
