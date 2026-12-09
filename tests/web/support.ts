import { resolve } from "node:path";

export const screenshots = resolve(import.meta.dirname, "..", "..", "docs", "screenshots");

export const url = (): string => {
  const u = process.env.PF_WEB_URL;
  if (!u) throw new Error("PF_WEB_URL is not set: global setup did not run");
  return u;
};

export const sample = (): { remote: string; prStates: string } => JSON.parse(process.env.PF_WEB_SAMPLE ?? "{}");
export const workDir = (): string => process.env.PF_WEB_DIR ?? "";

export const S = {
  done: "s-1a01",
  progress: "s-2b02",
  blocked: "s-3c03",
  chainEnd: "s-4d04",
  draft: "s-5e05",
  ready: "s-6f06",
  review: "s-7a07",
  cancelled: "s-8b08",
} as const;
