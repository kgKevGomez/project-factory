// The web interface's static files: embedded in the bundled CLI, or read from packages/web/dist during development.
import { readFile, stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";

export interface EmbeddedFile {
  type: string;
  base64: string;
}

export interface SiteAsset {
  type: string;
  body: Uint8Array;
}

const DEFAULT_DIST = resolve(import.meta.dirname, "..", "..", "..", "web", "dist");

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

export function contentType(path: string): string {
  return TYPES[extname(path).toLowerCase()] ?? "application/octet-stream";
}

let embedded: Record<string, EmbeddedFile> | undefined;
const decoded = new Map<string, Uint8Array>();

/** Use these files (keyed by URL path, e.g. `/index.html`) instead of reading the disk. */
export function setEmbeddedSite(files: Record<string, EmbeddedFile>): void {
  embedded = files;
  decoded.clear();
}

/** Go back to reading the disk. */
export function clearEmbeddedSite(): void {
  embedded = undefined;
  decoded.clear();
}

function normalize(urlPath: string): string | null {
  let path: string;
  try {
    path = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (path === "" || path.endsWith("/")) path += "index.html";
  const parts = path.split("/").filter((p) => p !== "");
  if (parts.some((p) => p === "." || p === ".." || p.includes("\\") || p.includes("\0"))) return null;
  if (parts[0] === "data" || (parts.length === 1 && parts[0] === "config.json")) return null;
  return `/${parts.join("/")}`;
}

/** The file served (never `config.json` or `data/`: the server answers those itself) at `urlPath`, or null when there is none. Throws when the site is not built. */
export async function lookupSite(urlPath: string, dist: string = DEFAULT_DIST): Promise<SiteAsset | null> {
  const path = normalize(urlPath);
  if (path === null) return null;
  if (embedded) {
    const file = embedded[path];
    if (!file) return null;
    let body = decoded.get(path);
    if (!body) {
      body = Buffer.from(file.base64, "base64");
      decoded.set(path, body);
    }
    return { type: file.type, body };
  }
  await requireSite(dist);
  const full = resolve(join(dist, path));
  if (!full.startsWith(dist + sep)) return null;
  const info = await stat(full).catch(() => null);
  if (!info?.isFile()) return null;
  return { type: contentType(full), body: await readFile(full) };
}

/** Throws, telling the user what to run, when the site is neither embedded nor built on disk. */
export async function requireSite(dist: string = DEFAULT_DIST): Promise<void> {
  if (embedded) return;
  const info = await stat(join(dist, "index.html")).catch(() => null);
  if (!info?.isFile()) throw new Error(`The web interface is not built (${dist}/index.html is missing). Run \`bun run build:web\` first.`);
}
