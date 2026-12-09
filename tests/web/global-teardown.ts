import { rmSync } from "node:fs";

export default async function globalTeardown(): Promise<void> {
  const pid = Number(process.env.PF_WEB_PID);
  if (pid) {
    try {
      process.kill(pid, "SIGINT");
    } catch {}
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      try {
        process.kill(pid, 0);
      } catch {
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }
  if (process.env.PF_WEB_DIR) rmSync(process.env.PF_WEB_DIR, { recursive: true, force: true });
}
