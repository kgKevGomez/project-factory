import type { DiscoveryExport, StorySummary } from "@pf/schema";

export type DiscoveryRecord = DiscoveryExport["records"][number];
export type DiscoveryKind = DiscoveryRecord["kind"];

export const KIND_LABEL: Record<DiscoveryKind, string> = { interview: "Interview", workshop: "Workshop", research: "Research", decision: "Decision" };
const KIND_ORDER: readonly DiscoveryKind[] = ["interview", "workshop", "research", "decision"];

/** Newest first; the id breaks ties so the order is stable. */
export function sortRecords(records: readonly DiscoveryRecord[]): DiscoveryRecord[] {
  return [...records].sort((a, b) => (a.date === b.date ? b.id.localeCompare(a.id) : b.date.localeCompare(a.date)));
}

/** The kinds that occur in `records`, in a fixed order. */
export function kindsPresent(records: readonly DiscoveryRecord[]): DiscoveryKind[] {
  const seen = new Set(records.map((r) => r.kind));
  return KIND_ORDER.filter((k) => seen.has(k));
}

export function filterRecords(records: readonly DiscoveryRecord[], q: string, kind: string): DiscoveryRecord[] {
  const needle = q.trim().toLowerCase();
  return records.filter((r) => {
    if (kind !== "" && r.kind !== kind) return false;
    if (needle === "") return true;
    const hay = [r.title, r.id, r.author, r.body, ...r.stakeholders.flatMap((s) => [s.name, s.role ?? ""])].join("\n").toLowerCase();
    return hay.includes(needle);
  });
}

/**
 * Stories whose open questions are worth showing: ready or under way first (the questions block real work), drafts after,
 * done and cancelled left out. Within a group, by priority then id.
 */
export function storiesWithQuestions(stories: readonly StorySummary[]): StorySummary[] {
  const rank = (s: StorySummary) => (s.status === "draft" ? 1 : 0);
  return stories
    .filter((s) => s.open_questions > 0 && s.status !== "done" && s.status !== "cancelled")
    .sort((a, b) => rank(a) - rank(b) || a.priority - b.priority || a.id.localeCompare(b.id));
}
