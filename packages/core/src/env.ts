// Environment overrides shared by every package. Tests rely on these to stay out of the real home directory.
import { homedir, hostname } from "node:os";
import { join } from "node:path";

/** Current time. `PF_NOW` (ISO date-time) overrides the clock. */
export function now(): Date {
  const fixed = process.env.PF_NOW;
  if (fixed) {
    const d = new Date(fixed);
    if (Number.isNaN(d.getTime())) throw new Error(`PF_NOW is not a date: ${fixed}`);
    return d;
  }
  return new Date();
}

/** ISO date-time with whole seconds, e.g. `2026-12-09T10:05:00Z`. */
export function iso(d: Date = now()): string {
  return `${d.toISOString().slice(0, 19)}Z`;
}

/** Where managed clones of project factories live. `PF_CACHE_DIR` overrides `~/.cache/pf`. */
export function cacheDir(): string {
  return process.env.PF_CACHE_DIR || join(homedir(), ".cache", "pf");
}

/** Home directory used to find coding-tool transcripts. `PF_TRANSCRIPT_HOME` overrides it. */
export function transcriptHome(): string {
  return process.env.PF_TRANSCRIPT_HOME || homedir();
}

/** This machine's name as recorded in assignments. `PF_HOST` overrides it. */
export function hostName(): string {
  return process.env.PF_HOST || hostname();
}
