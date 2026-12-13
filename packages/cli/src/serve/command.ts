import { spawn } from "node:child_process";
import type { Command } from "commander";
import { openContext } from "../context.ts";
import { CliError, EXIT, print, warn } from "../output.ts";
import { startServer } from "./server.ts";
import { requireSite } from "./site.ts";

function openBrowser(url: string): void {
  const [cmd, ...args] = process.platform === "darwin" ? ["open", url] : process.platform === "win32" ? ["cmd", "/c", "start", "", url] : ["xdg-open", url];
  const child = spawn(cmd!, args, { stdio: "ignore", detached: true });
  child.on("error", () => warn(`could not open a browser; open ${url} yourself`));
  child.unref();
}

function parsePort(text: string): number {
  const n = Number(text);
  if (!/^\d+$/.test(text) || n > 65535) throw new CliError(`--port must be a whole number from 0 to 65535, got ${text}`, EXIT.usage);
  return n;
}

function parseInterval(text: string): number {
  const n = Number(text);
  if (!Number.isFinite(n) || n <= 0) throw new CliError(`--interval must be a positive number of seconds, got ${text}`, EXIT.usage);
  return n;
}

export function registerServe(program: Command): void {
  program
    .command("serve")
    .description("Serve the web interface on localhost, following the project factory live")
    .option("--port <n>", "port to listen on (0 picks a free one)", "4747")
    .option("--interval <seconds>", "seconds between fetches of the project factory", "15")
    .option("--no-open", "do not open a browser")
    .action(async (opts: { port: string; interval: string; open: boolean }) => {
      const port = parsePort(opts.port);
      const intervalSeconds = parseInterval(opts.interval);
      await requireSite().catch((err: unknown) => {
        throw new CliError(err instanceof Error ? err.message : String(err));
      });
      const ctx = await openContext();
      const server = await startServer({ factory: ctx.factory, driver: ctx.driver, port, intervalSeconds, log: (line) => console.error(line) });
      print({ url: server.url, port: server.port }, `pf serve: ${server.url}`);
      if (opts.open) openBrowser(server.url);
      await new Promise<void>((resolve) => {
        process.once("SIGINT", resolve);
        process.once("SIGTERM", resolve);
      });
      await server.stop();
    });
}
