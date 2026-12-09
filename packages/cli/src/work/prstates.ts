// Pull request states: from PF_PR_STATES_FILE when set, else from the `gh` CLI when it is installed.
import { type PrStates, loadPrStates } from "@pf/core";
import type { PrState } from "@pf/schema";
import { warn } from "../output.ts";

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function fromGh(text: string): { state: PrState; merged_sha: string | null } | null {
  const v = asRecord(JSON.parse(text));
  if (!v) return null;
  const merge = asRecord(v.mergeCommit);
  const oid = merge && typeof merge.oid === "string" && merge.oid !== "" ? merge.oid : null;
  switch (v.state) {
    case "MERGED":
      return { state: "merged", merged_sha: oid };
    case "CLOSED":
      return { state: "closed", merged_sha: null };
    case "OPEN":
      return { state: v.isDraft === true ? "draft" : "open", merged_sha: null };
    default:
      return null;
  }
}

async function ghLookup(gh: string, url: string): Promise<{ state: PrState; merged_sha: string | null } | null> {
  const proc = Bun.spawn([gh, "pr", "view", url, "--json", "state,isDraft,mergeCommit"], { stdout: "pipe", stderr: "pipe", stdin: "ignore" });
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  if (code !== 0) {
    warn(`gh could not look up ${url}: ${err.trim()}`);
    return null;
  }
  return fromGh(out);
}

/** Never calls `gh` when PF_PR_STATES_FILE is set. Unknown pull requests are left out of the result. */
export async function lookupPrStates(urls: string[]): Promise<PrStates> {
  if (process.env.PF_PR_STATES_FILE) return loadPrStates();
  const gh = Bun.which("gh");
  if (!gh) return {};
  const out: PrStates = {};
  for (const url of urls) {
    const found = await ghLookup(gh, url);
    if (found) out[url] = found;
  }
  return out;
}
