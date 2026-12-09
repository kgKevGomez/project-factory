import type { Evidence, StoryExport } from "@pf/schema";

/** Evidence split by who produced it: the agent's own report versus what CI or a human confirmed. */
export function splitEvidence(evidence: readonly Evidence[]): { report: Evidence[]; verified: Evidence[] } {
  const report: Evidence[] = [];
  const verified: Evidence[] = [];
  for (const e of evidence) (e.produced_by.type === "agent" ? report : verified).push(e);
  const newestFirst = (a: Evidence, b: Evidence) => Date.parse(b.created_at) - Date.parse(a.created_at);
  return { report: report.sort(newestFirst), verified: verified.sort(newestFirst) };
}

export function newest(items: readonly Evidence[]): Evidence | null {
  let best: Evidence | null = null;
  for (const e of items) if (best === null || Date.parse(e.created_at) > Date.parse(best.created_at)) best = e;
  return best;
}

/** The count line under a Definition of Done or Ready check, worked out from the export; null when the label is not known. */
export function checkDetail(label: string, story: Pick<StoryExport, "tasks" | "acceptance" | "signoff">): string | null {
  if (label === "Every task is closed") {
    const closed = story.tasks.filter((t) => t.closed !== null).length;
    return `${closed} of ${story.tasks.length} closed`;
  }
  if (label === "Every pull request is merged") {
    const prs = story.tasks.flatMap((t) => t.summary.prs);
    return `${prs.filter((p) => p.state === "merged" || p.merged_sha).length} of ${prs.length} merged`;
  }
  if (label === "Every acceptance criterion is verified after merge") {
    const verified = story.acceptance.filter((a) => a.evidence.some((e) => e.stage === "post_merge" && e.produced_by.type !== "agent")).length;
    return `${verified} of ${story.acceptance.length} verified`;
  }
  if (label === "Signed off by a driver") return story.signoff ? `by ${story.signoff.by}` : "not yet";
  if (label === "At least one acceptance criterion") return `${story.acceptance.length} defined`;
  if (label === "Every acceptance criterion has a verify mode") return `${story.acceptance.length} of ${story.acceptance.length} set`;
  return null;
}
