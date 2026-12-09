import type { DiscoveryExport, ProjectExport, StoryExport } from "@pf/schema";
import { useEffect, useSyncExternalStore } from "react";
import { diffProjects, diffStories, emptyProjectChanges, isEmptyChanges, type ProjectChanges, type StoryChanges } from "./model/diff.ts";
import { usePrefs } from "./prefs.ts";

export interface Config {
  data: string;
  events: string | null;
  /** The driver this site is served for: `pf serve` names the driver of the machine it runs on. A plain file host names none. */
  driver?: string | null;
}

export type Feed = "connecting" | "live" | "polling";

export interface Flash {
  project: ProjectChanges;
  stories: Map<string, StoryChanges>;
}

export interface Snapshot {
  project: ProjectExport | null;
  stories: Record<string, StoryExport>;
  storyErrors: Record<string, string>;
  /** Loaded on request, like stories. */
  discovery: DiscoveryExport | null;
  discoveryError: string | null;
  /** Set when the last attempt to fetch data failed; the data shown is then older than it looks. */
  error: string | null;
  feed: Feed;
  hasFeed: boolean;
  /** The driver the site is served for, when the server names one. */
  me: string | null;
  flash: Flash;
}

export const FLASH_MS = 2200;
export const POLL_MS = 30_000;
const RECONNECT_MS = 10_000;

const noFlash = (): Flash => ({ project: emptyProjectChanges(), stories: new Map() });

function union<T>(a: Set<T>, b: Set<T>): Set<T> {
  return new Set([...a, ...b]);
}

/** Loads the export, follows the change feed (or polls), and keeps what changed so views can highlight it. */
export class DataStore {
  private snap: Snapshot = {
    project: null,
    stories: {},
    storyErrors: {},
    discovery: null,
    discoveryError: null,
    error: null,
    feed: "connecting",
    hasFeed: false,
    me: null,
    flash: noFlash(),
  };
  private listeners = new Set<() => void>();
  private config: Config | null = null;
  private base = "";
  private projectText = "";
  private storyText = new Map<string, string>();
  private loaded = new Set<string>();
  private discoveryText = "";
  private wantsDiscovery = false;
  private source: EventSource | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private flashTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = (): Snapshot => this.snap;

  private set(patch: Partial<Snapshot>): void {
    this.snap = { ...this.snap, ...patch };
    for (const l of this.listeners) l();
  }

  async start(): Promise<void> {
    try {
      const res = await fetch("config.json", { cache: "no-store" });
      if (!res.ok) throw new Error(`config.json: HTTP ${res.status}`);
      const config = (await res.json()) as Config;
      this.config = config;
      this.base = new URL(config.data, document.baseURI).href;
      this.set({ hasFeed: config.events !== null, me: config.driver ?? null });
    } catch (e) {
      this.set({ error: e instanceof Error ? e.message : String(e) });
      return;
    }
    await this.refreshProject();
    if (this.config?.events) this.connect(this.config.events);
    else this.startPolling();
  }

  stop(): void {
    this.stopped = true;
    this.source?.close();
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.flashTimer) clearTimeout(this.flashTimer);
  }

  private async fetchText(file: string): Promise<string> {
    const res = await fetch(new URL(file, this.base), { cache: "no-store" });
    if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
    return res.text();
  }

  private startPolling(): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => void this.poll(), POLL_MS);
  }

  private async poll(): Promise<void> {
    const before = this.snap.project?.generated_at;
    await this.refreshProject();
    if (this.snap.project?.generated_at !== before) await this.refreshLoaded();
  }

  private connect(url: string): void {
    if (this.stopped) return;
    this.set({ feed: "connecting" });
    const source = new EventSource(new URL(url, document.baseURI).href);
    this.source = source;
    source.addEventListener("open", () => {
      if (this.pollTimer) {
        clearInterval(this.pollTimer);
        this.pollTimer = null;
      }
      this.set({ feed: "live" });
      void this.refreshProject().then(() => this.refreshLoaded());
    });
    source.addEventListener("change", (ev) => {
      let files: string[] = [];
      try {
        const parsed = JSON.parse((ev as MessageEvent<string>).data) as { files?: unknown };
        if (Array.isArray(parsed.files)) files = parsed.files.filter((f): f is string => typeof f === "string");
      } catch {
        files = [];
      }
      void this.refreshProject();
      const ids = files.flatMap((f) => /^stories\/(.+)\.json$/.exec(f)?.[1] ?? []);
      void this.refreshStories(ids.filter((id) => this.loaded.has(id)));
      if (files.includes("discovery.json") && this.wantsDiscovery) void this.refreshDiscovery();
    });
    source.addEventListener("error", () => {
      source.close();
      if (this.source === source) this.source = null;
      this.set({ feed: "polling" });
      this.startPolling();
      if (this.retryTimer) clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(() => this.connect(url), RECONNECT_MS);
    });
  }

  /** Everything loaded on request: the stories that were opened and the discovery records. */
  private async refreshLoaded(): Promise<void> {
    await Promise.all([this.refreshStories([...this.loaded]), this.wantsDiscovery ? this.refreshDiscovery() : null]);
  }

  private async refreshDiscovery(): Promise<void> {
    try {
      const text = await this.fetchText("discovery.json");
      if (text === this.discoveryText) return;
      this.discoveryText = text;
      this.set({ discovery: JSON.parse(text) as DiscoveryExport, discoveryError: null });
    } catch (e) {
      this.set({ discoveryError: e instanceof Error ? e.message : String(e) });
    }
  }

  /** Called by views that show discovery records; loads the file once, later changes arrive through the feed or polling. */
  requestDiscovery(): void {
    if (this.wantsDiscovery) return;
    this.wantsDiscovery = true;
    void this.refreshDiscovery();
  }

  private async refreshProject(): Promise<void> {
    try {
      const text = await this.fetchText("project.json");
      if (text === this.projectText) {
        if (this.snap.error) this.set({ error: null });
        return;
      }
      const project = JSON.parse(text) as ProjectExport;
      if (project.schema_version !== 1) throw new Error(`project.json: unsupported schema_version ${String(project.schema_version)}`);
      const changes = diffProjects(this.snap.project, project);
      this.projectText = text;
      this.set({ project, error: null, flash: this.withFlash(changes, null) });
    } catch (e) {
      this.set({ error: e instanceof Error ? e.message : String(e) });
    }
  }

  private async refreshStories(ids: string[]): Promise<void> {
    await Promise.all(ids.map((id) => this.refreshStory(id)));
  }

  private async refreshStory(id: string): Promise<void> {
    try {
      const text = await this.fetchText(`stories/${id}.json`);
      if (text === this.storyText.get(id)) return;
      const story = JSON.parse(text) as StoryExport;
      const changes = diffStories(this.snap.stories[id], story);
      this.storyText.set(id, text);
      const { [id]: _gone, ...errors } = this.snap.storyErrors;
      this.set({ stories: { ...this.snap.stories, [id]: story }, storyErrors: errors, flash: this.withFlash(emptyProjectChanges(), [id, changes]) });
    } catch (e) {
      this.set({ storyErrors: { ...this.snap.storyErrors, [id]: e instanceof Error ? e.message : String(e) } });
    }
  }

  /** Called by the story view; loads the file once, later changes arrive through the feed or polling. */
  requestStory(id: string): void {
    if (this.loaded.has(id)) return;
    this.loaded.add(id);
    void this.refreshStory(id);
  }

  private withFlash(project: ProjectChanges, story: [string, StoryChanges] | null): Flash {
    const prev = this.snap.flash;
    const stories = new Map(prev.stories);
    if (story) {
      const [id, c] = story;
      const old = stories.get(id);
      stories.set(id, old ? { tasks: union(old.tasks, c.tasks), acs: union(old.acs, c.acs), sessions: union(old.sessions, c.sessions) } : c);
    }
    const next: Flash = {
      project: { stories: union(prev.project.stories, project.stories), tasks: union(prev.project.tasks, project.tasks), assignments: union(prev.project.assignments, project.assignments) },
      stories,
    };
    const empty = isEmptyChanges(next.project) && [...next.stories.values()].every((c) => c.tasks.size + c.acs.size + c.sessions.size === 0);
    if (!empty) {
      if (this.flashTimer) clearTimeout(this.flashTimer);
      this.flashTimer = setTimeout(() => this.set({ flash: noFlash() }), FLASH_MS);
    }
    return next;
  }
}

export const store = new DataStore();

export function useData(): Snapshot {
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}

/** The driver whose work comes first and is marked: the one the site is served for, unless the reader chose the team view. */
export function useViewAs(): string | null {
  const { me } = useData();
  const { view } = usePrefs();
  return view === "me" ? me : null;
}

export function useStory(id: string): { story: StoryExport | undefined; error: string | undefined } {
  const snap = useData();
  useEffect(() => store.requestStory(id), [id]);
  return { story: snap.stories[id], error: snap.storyErrors[id] };
}

export function useDiscovery(): { discovery: DiscoveryExport | null; error: string | null } {
  const snap = useData();
  useEffect(() => store.requestDiscovery(), []);
  return { discovery: snap.discovery, error: snap.discoveryError };
}
