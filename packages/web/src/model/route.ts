export type ViewName = "overview" | "board" | "backlog" | "graph" | "metrics" | "discovery";

export type Route =
  | { view: ViewName; query: Record<string, string> }
  | { view: "story"; id: string; task: string | null; query: Record<string, string> };

export const VIEWS: readonly ViewName[] = ["overview", "board", "backlog", "graph", "metrics", "discovery"];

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
  return { view: view ?? "overview", query };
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

/**
 * A story target. Over a view it lives in the query: `story` and `task` name what the side panel shows, and `tab` is the
 * open tab of the story (on the story page too). No view uses these three keys for anything else.
 */
export interface StoryTarget {
  id: string;
  task: string | null;
}

/** The story shown in the side panel over a view, when the route asks for one. */
export function panelOf(route: Route): StoryTarget | null {
  if (route.view === "story" || !route.query.story) return null;
  return { id: route.query.story, task: route.query.task ?? null };
}

/** The story a route shows, as a page or in the side panel. */
export function storyOf(route: Route): StoryTarget | null {
  return route.view === "story" ? { id: route.id, task: route.task } : panelOf(route);
}

/**
 * Link to a story (and optionally one of its tasks) from `route`: on the story page it stays a page,
 * on any other view it opens the side panel over that view and keeps the view's own query.
 */
export function storyHref(route: Route, id: string, task?: string | null): string {
  const same = storyOf(route)?.id === id;
  if (route.view === "story") {
    return formatRoute({ view: "story", id, task: task ?? null, query: same && route.query.tab ? { tab: route.query.tab } : {} });
  }
  const { story: _story, task: _task, tab, ...rest } = route.query;
  const query: Record<string, string> = { ...rest, story: id };
  if (task) query.task = task;
  if (same && tab) query.tab = tab;
  return formatRoute({ view: route.view, query });
}

/** The same view without the side panel. On the story page, the Board. */
export function closeStoryHref(route: Route): string {
  if (route.view === "story") return formatRoute({ view: "board", query: {} });
  const { story: _story, task: _task, tab: _tab, ...rest } = route.query;
  return formatRoute({ view: route.view, query: rest });
}
