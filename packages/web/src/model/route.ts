export type ViewName = "backlog" | "graph" | "active";

export type Route =
  | { view: ViewName; query: Record<string, string> }
  | { view: "story"; id: string; task: string | null; query: Record<string, string> };

const VIEWS: readonly ViewName[] = ["backlog", "graph", "active"];

export function parseHash(hash: string): Route {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  const q = raw.indexOf("?");
  const path = q === -1 ? raw : raw.slice(0, q);
  const query: Record<string, string> = {};
  if (q !== -1) {
    for (const [k, v] of new URLSearchParams(raw.slice(q + 1))) if (v !== "") query[k] = v;
  }
  const parts = path.split("/").filter((p) => p !== "");
  const head = parts[0];
  if (head === "story" && parts[1]) {
    return { view: "story", id: decodeURIComponent(parts[1]), task: parts[2] ? decodeURIComponent(parts[2]) : null, query };
  }
  const view = VIEWS.find((v) => v === head);
  return { view: view ?? "backlog", query };
}

export function formatRoute(route: Route): string {
  const path =
    route.view === "story"
      ? `#/story/${encodeURIComponent(route.id)}${route.task ? `/${encodeURIComponent(route.task)}` : ""}`
      : `#/${route.view}`;
  const entries = Object.entries(route.query).filter(([, v]) => v !== "");
  if (entries.length === 0) return path;
  return `${path}?${new URLSearchParams(entries).toString()}`;
}

export function storyHref(id: string, task?: string | null): string {
  return formatRoute({ view: "story", id, task: task ?? null, query: {} });
}
