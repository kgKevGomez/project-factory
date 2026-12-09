import type { DiscoveryExport, ProjectExport } from "@pf/schema";
import { driversOf } from "./attention.ts";
import { formatRoute, storyHref, type Route, type ViewName } from "./route.ts";

export const VIEW_LABELS: Record<ViewName, string> = {
  overview: "Overview",
  board: "Board",
  backlog: "Backlog",
  graph: "Dependency graph",
  metrics: "Sessions and usage",
  discovery: "Discovery",
};

export type PaletteGroup = "Views" | "Stories" | "Features" | "Tasks" | "Drivers" | "Discovery";

export interface PaletteItem {
  key: string;
  group: PaletteGroup;
  /** The ID, when the thing has one; matched first. */
  id: string | null;
  label: string;
  /** Shown after the label: a status, a story the task belongs to. */
  hint: string;
  href: string;
}

/** Everything the command palette can jump to. Stories and tasks open in the side panel over `route`. */
export function paletteItems(project: ProjectExport, discovery: DiscoveryExport | null, route: Route): PaletteItem[] {
  const items: PaletteItem[] = [];
  for (const [view, label] of Object.entries(VIEW_LABELS) as [ViewName, string][]) {
    items.push({ key: `view:${view}`, group: "Views", id: null, label, hint: "", href: formatRoute({ view, query: {} }) });
  }
  const stories = [...project.stories].sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
  for (const s of stories) {
    items.push({ key: `story:${s.id}`, group: "Stories", id: s.id, label: s.title, hint: s.status.replace("_", " "), href: storyHref(route, s.id) });
  }
  for (const f of project.features) {
    items.push({ key: `feature:${f.id}`, group: "Features", id: f.id, label: f.title, hint: f.target_date ?? "", href: formatRoute({ view: "graph", query: { group: "feature", sel: f.id } }) });
  }
  for (const s of stories) {
    for (const t of s.tasks) {
      items.push({ key: `task:${s.id}/${t.id}`, group: "Tasks", id: `${s.id}/${t.id}`, label: t.title, hint: s.title, href: storyHref(route, s.id, t.id) });
    }
  }
  for (const d of driversOf(project)) {
    items.push({ key: `driver:${d}`, group: "Drivers", id: null, label: d, hint: "stories this driver holds", href: formatRoute({ view: "board", query: { driver: d } }) });
  }
  for (const r of discovery?.records ?? []) {
    items.push({ key: `discovery:${r.id}`, group: "Discovery", id: r.id, label: r.title, hint: r.kind, href: formatRoute({ view: "discovery", query: { sel: r.id } }) });
  }
  return items;
}

export const PALETTE_LIMIT = 12;

/**
 * Items matching every word of `query`, best first: an ID that starts with the query, then a label that does, then the rest.
 * With no query: the views, then the stories that are under way.
 */
export function searchItems(items: readonly PaletteItem[], query: string): PaletteItem[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter((w) => w !== "");
  if (words.length === 0) {
    return items.filter((i) => i.group === "Views" || (i.group === "Stories" && (i.hint === "in progress" || i.hint === "in review"))).slice(0, PALETTE_LIMIT);
  }
  const whole = words.join(" ");
  const scored: { item: PaletteItem; score: number; index: number }[] = [];
  items.forEach((item, index) => {
    const id = item.id?.toLowerCase() ?? "";
    const label = item.label.toLowerCase();
    const hay = `${id} ${label} ${item.hint.toLowerCase()}`;
    if (!words.every((w) => hay.includes(w))) return;
    const score = id.startsWith(whole) ? 0 : label.startsWith(whole) ? 1 : words.every((w) => `${id} ${label}`.includes(w)) ? 2 : 3;
    scored.push({ item, score, index });
  });
  return scored
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .slice(0, PALETTE_LIMIT)
    .map((s) => s.item);
}
