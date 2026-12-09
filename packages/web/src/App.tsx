import type { ProjectExport } from "@pf/schema";
import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { useNow } from "./clock.ts";
import { useData } from "./data.ts";
import { Icon, type IconName } from "./icons.tsx";
import { attentionItems } from "./model/attention.ts";
import { inBacklog, onBoard, storyView } from "./model/filters.ts";
import { VIEW_LABELS } from "./model/palette.ts";
import { closeStoryHref, formatRoute, panelOf, type Route, type ViewName } from "./model/route.ts";
import { ago, formatClock, isStale } from "./model/time.ts";
import { Palette } from "./palette.tsx";
import { setPrefs, usePrefs, type ThemeChoice } from "./prefs.ts";
import { navigate, useRoute } from "./router.ts";
import { Avatar, Callout, Segmented, StoryId } from "./ui.tsx";

const Overview = lazy(() => import("./views/Overview.tsx").then((m) => ({ default: m.Overview })));
const Board = lazy(() => import("./views/Board.tsx").then((m) => ({ default: m.Board })));
const Backlog = lazy(() => import("./views/Backlog.tsx").then((m) => ({ default: m.Backlog })));
const Graph = lazy(() => import("./views/Graph.tsx").then((m) => ({ default: m.Graph })));
const Metrics = lazy(() => import("./views/Metrics.tsx").then((m) => ({ default: m.Metrics })));
const Discovery = lazy(() => import("./views/Discovery.tsx").then((m) => ({ default: m.Discovery })));
const StoryView = lazy(() => import("./views/Story.tsx").then((m) => ({ default: m.StoryView })));

const NAV: readonly { view: ViewName; icon: IconName }[] = [
  { view: "overview", icon: "overview" },
  { view: "board", icon: "board" },
  { view: "backlog", icon: "backlog" },
  { view: "graph", icon: "graph" },
  { view: "metrics", icon: "metrics" },
  { view: "discovery", icon: "discovery" },
];

const THEMES: readonly { value: ThemeChoice; label: ReactNode }[] = [
  { value: "system", label: <Icon name="system" title="Follow the system theme" /> },
  { value: "light", label: <Icon name="sun" title="Light theme" /> },
  { value: "dark", label: <Icon name="moon" title="Dark theme" /> },
];

const FEED_TEXT = { live: "Live", polling: "Feed lost, polling", connecting: "Connecting" } as const;

function Sidebar({ project, route }: { project: ProjectExport | null; route: Route }) {
  const { feed, hasFeed } = useData();
  const { theme } = usePrefs();
  const now = useNow();
  const attention = project ? attentionItems(project, now) : [];
  const urgent = attention.some((i) => i.tone === "danger");
  const stale = project ? isStale(project.generated_at, now) : false;
  const current = route.view === "story" ? storyView(project, route.id) : route.view;
  const name = project?.project.name ?? "Project factory";
  const counts: Partial<Record<ViewName, ReactNode>> = {
    overview:
      attention.length > 0 ? (
        <span className={`nav-count ${urgent ? "tone-danger" : "tone-warn"} tone-text`} title={`${attention.length} need attention`} data-testid="attention-count">
          {attention.length}
        </span>
      ) : null,
    board: project ? (
      <span className="nav-count" title="Stories on the Board that are not done">
        {project.stories.filter((s) => s.status !== "done" && onBoard(s.status)).length}
      </span>
    ) : null,
    backlog: project ? (
      <span className="nav-count" title="Stories in the Backlog">
        {project.stories.filter((s) => inBacklog(s.status)).length}
      </span>
    ) : null,
  };
  return (
    <aside className="sidebar">
      <a className="brand" href="#/overview" title={name}>
        <span className="brand-mark" aria-hidden="true">
          {name.slice(0, 1).toUpperCase()}
        </span>
        <span className="truncate">{name}</span>
      </a>
      <nav className="nav" aria-label="Views">
        {NAV.map((n) => (
          <a key={n.view} href={`#/${n.view}`} data-testid={`nav-${n.view}`} className={current === n.view ? "active" : ""} aria-current={current === n.view ? "page" : undefined}>
            <Icon name={n.icon} />
            <span className="grow truncate">{VIEW_LABELS[n.view]}</span>
            {counts[n.view] ?? null}
          </a>
        ))}
      </nav>
      <div className="sidebar-foot">
        {hasFeed ? (
          <span className={`feed feed-${feed}`} data-testid="feed-status">
            <i className="dot" />
            {FEED_TEXT[feed]}
          </span>
        ) : null}
        {project ? (
          <span className={`data-time${stale ? " stale" : ""}`} data-testid="data-time" data-stale={stale ? "true" : "false"} title={`Data from ${project.generated_at}, project factory commit ${project.factory_commit}`}>
            {stale ? <Icon name="warning" size={14} title="The data is older than 20 minutes" /> : null}
            Data from {formatClock(project.generated_at)}
            <span className="muted"> ({ago(project.generated_at, now)})</span>
          </span>
        ) : null}
        <Segmented options={THEMES} value={theme} onChange={(t) => setPrefs({ theme: t })} label="Theme" />
      </div>
    </aside>
  );
}

/** Whose work comes first: the reader's own by default, or nobody's. Shown only when the server says who the reader is. */
function ViewAs() {
  const { me } = useData();
  const { view } = usePrefs();
  if (me === null) return null;
  return (
    <div className="view-as" data-testid="view-as" data-view={view} title="Your work comes first and is marked, or the whole team is shown alike. Kept in this browser only.">
      <Segmented
        label="View as"
        value={view}
        onChange={(v) => setPrefs({ view: v })}
        options={[
          {
            value: "me",
            label: (
              <>
                <Avatar name={me} />
                <span className="truncate">{me}</span>
              </>
            ),
          },
          { value: "team", label: "Team" },
        ]}
      />
    </div>
  );
}

function Topbar({ project, route, onSearch }: { project: ProjectExport | null; route: Route; onSearch: () => void }) {
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
  return (
    <header className="topbar">
      {route.view === "story" ? (
        <h1 className="crumbs">
          <a href={`#/${storyView(project, route.id)}`}>{VIEW_LABELS[storyView(project, route.id)]}</a>
          <span className="muted">/</span>
          <StoryId id={route.id} />
        </h1>
      ) : (
        <h1 data-testid="view-title">{VIEW_LABELS[route.view]}</h1>
      )}
      <div className="topbar-right">
        <button type="button" className="search-trigger" onClick={onSearch} data-testid="open-palette">
          <Icon name="search" />
          <span className="grow">Search or jump to</span>
          <span className="kbd">{mac ? "⌘K" : "Ctrl K"}</span>
        </button>
        <ViewAs />
      </div>
    </header>
  );
}

class ViewBoundary extends Component<{ name: string; children: ReactNode }, { error: string | null }> {
  override state: { error: string | null } = { error: null };
  static getDerivedStateFromError(e: unknown): { error: string } {
    return { error: e instanceof Error ? e.message : String(e) };
  }
  override componentDidUpdate(prev: { name: string }): void {
    if (prev.name !== this.props.name && this.state.error) this.setState({ error: null });
  }
  override render(): ReactNode {
    if (this.state.error === null) return this.props.children;
    return (
      <div className="page">
        <Callout tone="tone-danger">This view could not be shown: {this.state.error}</Callout>
      </div>
    );
  }
}

const loading = (
  <div className="page">
    <p className="muted">Loading...</p>
  </div>
);

function View({ project, route }: { project: ProjectExport; route: Route }) {
  switch (route.view) {
    case "overview":
      return <Overview project={project} query={route.query} />;
    case "board":
      return <Board project={project} query={route.query} />;
    case "backlog":
      return <Backlog project={project} query={route.query} />;
    case "graph":
      return <Graph project={project} query={route.query} />;
    case "metrics":
      return <Metrics project={project} query={route.query} />;
    case "discovery":
      return <Discovery project={project} query={route.query} />;
    case "story":
      return <StoryView project={project} id={route.id} task={route.task} mode="page" query={route.query} />;
  }
}

/** The story over the current view. The address names it (`story`, `task`, `tab` in the query), so the link can be shared. */
function StoryPanel({ project, route, id, task }: { project: ProjectExport; route: Route; id: string; task: string | null }) {
  const close = closeStoryHref(route);
  const { tab } = route.query;
  return (
    <div className="drawer-layer">
      <a className="drawer-backdrop" href={close} aria-label="Close the story" tabIndex={-1} />
      <aside className="drawer" role="dialog" aria-label={`Story ${id}`} data-testid="story-panel">
        <div className="drawer-bar">
          <StoryId id={id} />
          <a className="btn ghost small-btn push" href={formatRoute({ view: "story", id, task, query: tab ? { tab } : {} })} data-testid="story-open-page">
            <Icon name="expand" size={14} />
            Open as a page
          </a>
          <a className="icon-btn" href={close} aria-label="Close the story" data-testid="story-panel-close">
            <Icon name="close" />
          </a>
        </div>
        <div className="drawer-body">
          <ViewBoundary name={`panel:${id}`}>
            <Suspense fallback={loading}>
              <StoryView project={project} id={id} task={task} mode="panel" query={route.query} />
            </Suspense>
          </ViewBoundary>
        </div>
      </aside>
    </div>
  );
}

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
}

export function App() {
  const route = useRoute();
  const { project, error } = useData();
  const [palette, setPalette] = useState(false);
  const panel = panelOf(route);
  const closePanel = panel ? closeStoryHref(route) : null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setPalette((open) => !open);
      } else if (e.key === "/" && !isTyping(e.target) && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setPalette(true);
      } else if (e.key === "Escape" && !palette && closePanel && !isTyping(e.target)) {
        navigate(closePanel);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [palette, closePanel]);

  useEffect(() => {
    const name = project?.project.name;
    const where = route.view === "story" ? route.id : VIEW_LABELS[route.view];
    document.title = name ? `${where} · ${name}` : "Project factory";
  }, [project?.project.name, route]);

  // A new view starts at its top; a change of filters or of the side panel keeps the place.
  // (Braces matter: scrollTo returns a promise in current browsers, and an effect must return nothing or a cleanup.)
  const place = route.view === "story" ? `story:${route.id}` : route.view;
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [place]);

  const covered = panel !== null || palette;
  useEffect(() => {
    document.documentElement.classList.toggle("no-scroll", covered);
  }, [covered]);

  return (
    <div className="app">
      <Sidebar project={project} route={route} />
      <div className="main">
        <Topbar project={project} route={route} onSearch={() => setPalette(true)} />
        {error && project ? (
          <div className="shell-banner">
            <Callout>Could not refresh the data: {error}</Callout>
          </div>
        ) : null}
        <main className="content" data-view={route.view}>
          {project ? (
            <ViewBoundary name={route.view === "story" ? `story:${route.id}` : route.view}>
              <Suspense fallback={loading}>
                <View project={project} route={route} />
              </Suspense>
            </ViewBoundary>
          ) : (
            <div className="page">{error ? <Callout tone="tone-danger">Could not load the data: {error}</Callout> : <p className="muted">Loading...</p>}</div>
          )}
        </main>
      </div>
      {project && panel ? <StoryPanel project={project} route={route} id={panel.id} task={panel.task} /> : null}
      {palette ? <Palette onClose={() => setPalette(false)} /> : null}
    </div>
  );
}
