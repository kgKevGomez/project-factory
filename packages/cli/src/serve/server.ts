// The local server behind `pf serve`: the site, an in-memory export and a server-sent-events change feed.
import { watch, type FSWatcher } from "node:fs";
import { join } from "node:path";
import { buildExport, exportFiles, loadPrStates, now, type Factory } from "@pf/core";
import { changedFiles } from "./diff.ts";
import { lookupSite } from "./site.ts";

export interface ServeOptions {
  factory: Factory;
  /** 0 picks a free port. */
  port: number;
  /** Seconds between fetches of the remote. Fractions allowed. */
  intervalSeconds: number;
  /** Receives one line per failed load. */
  log: (line: string) => void;
  /** The driver of this machine. The site puts their work first unless the reader asks for the team view. */
  driver: string;
  /** Watch the managed clone for changes made by other pf processes. Default true. */
  watchClone?: boolean;
}

export interface RunningServer {
  port: number;
  url: string;
  /** Run a load now (or queue one behind the running load) and wait for it. */
  refresh(): Promise<void>;
  stop(): Promise<void>;
}

/** Events caused by the server's own load keep arriving for a moment after it ends. */
const QUIET_AFTER_LOAD_MS = 500;
const DEBOUNCE_MS = 150;
const HEARTBEAT_MS = 20_000;
const encoder = new TextEncoder();

async function buildFiles(factory: Factory): Promise<Record<string, string>> {
  const state = await factory.load();
  const prStates = await loadPrStates();
  return exportFiles(buildExport(state, { at: now(), prStates }));
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export async function startServer(opts: ServeOptions): Promise<RunningServer> {
  let files = await buildFiles(opts.factory);
  const clients = new Set<ReadableStreamDefaultController<Uint8Array>>();

  function send(text: string): void {
    const chunk = encoder.encode(text);
    for (const c of clients) {
      try {
        c.enqueue(chunk);
      } catch {
        clients.delete(c);
      }
    }
  }

  let loading: Promise<void> | null = null;
  let pending = false;
  let quietUntil = 0;
  let stopped = false;

  async function loadOnce(): Promise<void> {
    try {
      const next = await buildFiles(opts.factory);
      const changed = changedFiles(files, next);
      files = next;
      if (changed.length > 0) send(`event: change\ndata: ${JSON.stringify({ files: changed })}\n\n`);
    } catch (err) {
      opts.log(`pf serve: could not load the project factory, serving the last good data: ${message(err)}`);
    }
  }

  function refresh(): Promise<void> {
    if (loading) {
      pending = true;
      return loading;
    }
    loading = (async () => {
      try {
        do {
          pending = false;
          await loadOnce();
        } while (pending && !stopped);
      } finally {
        quietUntil = Date.now() + QUIET_AFTER_LOAD_MS;
        loading = null;
      }
    })();
    return loading;
  }

  const interval = setInterval(() => void refresh(), Math.max(50, opts.intervalSeconds * 1000));
  const heartbeat = setInterval(() => send(": keep-alive\n\n"), HEARTBEAT_MS);

  let debounce: ReturnType<typeof setTimeout> | undefined;
  let watcher: FSWatcher | undefined;
  if (opts.watchClone !== false) {
    try {
      watcher = watch(join(opts.factory.dir, ".git"), { recursive: true }, () => {
        if (loading || Date.now() < quietUntil || debounce) return;
        debounce = setTimeout(() => {
          debounce = undefined;
          void refresh();
        }, DEBOUNCE_MS);
      });
      watcher.on("error", (err) => opts.log(`pf serve: watching the managed clone failed: ${message(err)}`));
    } catch (err) {
      opts.log(`pf serve: cannot watch the managed clone, relying on the fetch interval: ${message(err)}`);
    }
  }

  const json = (body: string) => new Response(body, { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: opts.port,
    async fetch(req, srv) {
      if (req.method !== "GET" && req.method !== "HEAD") return new Response("method not allowed", { status: 405 });
      const path = new URL(req.url).pathname;
      if (path === "/config.json") return json(JSON.stringify({ data: "/data/", events: "/events", driver: opts.driver }));
      if (path === "/events") {
        srv.timeout(req, 0);
        let self: ReadableStreamDefaultController<Uint8Array> | undefined;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            self = controller;
            clients.add(controller);
            controller.enqueue(encoder.encode(": connected\n\n"));
          },
          cancel() {
            if (self) clients.delete(self);
          },
        });
        return new Response(stream, {
          headers: { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" },
        });
      }
      if (path.startsWith("/data/")) {
        let rel: string;
        try {
          rel = decodeURIComponent(path.slice("/data/".length));
        } catch {
          return new Response("not found", { status: 404 });
        }
        const text = Object.hasOwn(files, rel) ? files[rel] : undefined;
        return text === undefined ? new Response("not found", { status: 404 }) : json(text);
      }
      try {
        const asset = await lookupSite(path);
        if (!asset) return new Response("not found", { status: 404 });
        return new Response(asset.body, { headers: { "content-type": asset.type, "cache-control": "no-cache" } });
      } catch (err) {
        return new Response(message(err), { status: 500 });
      }
    },
  });

  const port = server.port ?? opts.port;
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    refresh,
    async stop() {
      stopped = true;
      clearInterval(interval);
      clearInterval(heartbeat);
      if (debounce) clearTimeout(debounce);
      watcher?.close();
      for (const c of clients) {
        try {
          c.close();
        } catch {}
      }
      clients.clear();
      await server.stop(true);
      await loading;
    },
  };
}
