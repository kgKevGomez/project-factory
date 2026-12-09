import { useData } from "./data.ts";
import { useNow } from "./clock.ts";
import { useRoute } from "./router.ts";
import { ago, formatClock, isStale } from "./model/time.ts";
import { Active } from "./views/Active.tsx";
import { Backlog } from "./views/Backlog.tsx";
import { Graph } from "./views/Graph.tsx";
import { StoryView } from "./views/Story.tsx";
import { WarnIcon } from "./ui.tsx";

const NAV = [
  { view: "backlog", label: "Backlog", testId: "nav-backlog" },
  { view: "graph", label: "Dependencies", testId: "nav-graph" },
  { view: "active", label: "Active", testId: "nav-active" },
] as const;

function Header() {
  const { project, feed, hasFeed, error } = useData();
  const route = useRoute();
  const now = useNow();
  const stale = project ? isStale(project.generated_at, now) : false;
  const problems = project?.problems ?? [];
  return (
    <header className="top">
      <div className="top-inner">
        <a className="brand" href="#/backlog">
          {project?.project.name ?? "Project factory"}
        </a>
        <nav>
          {NAV.map((n) => (
            <a key={n.view} href={`#/${n.view}`} data-testid={n.testId} className={route.view === n.view ? "active" : ""} aria-current={route.view === n.view ? "page" : undefined}>
              {n.label}
            </a>
          ))}
        </nav>
        <div className="top-right">
          {problems.length > 0 ? (
            <span className="problems" title={problems.map((p) => `${p.severity}: ${p.path}: ${p.message}`).join("\n")}>
              {problems.length} {problems.length === 1 ? "problem" : "problems"} in the project factory
            </span>
          ) : null}
          {hasFeed ? <span className={`feed feed-${feed}`}>{feed === "live" ? "live" : feed === "polling" ? "feed lost, polling" : "connecting"}</span> : null}
          {project ? (
            <span className={`data-time${stale ? " stale" : ""}`} data-testid="data-time" data-stale={stale ? "true" : "false"} title={project.generated_at}>
              {stale ? <WarnIcon title="Data is older than 20 minutes" /> : null}
              Data from {formatClock(project.generated_at)} ({ago(project.generated_at, now)})
            </span>
          ) : null}
        </div>
      </div>
      {error ? (
        <div className="banner" role="alert">
          <WarnIcon /> Could not refresh the data: {error}
        </div>
      ) : null}
    </header>
  );
}

function Body() {
  const route = useRoute();
  const { project, error } = useData();
  if (!project) return <main className="page"><p className="empty">{error ? `Could not load the data: ${error}` : "Loading..."}</p></main>;
  switch (route.view) {
    case "backlog":
      return <Backlog project={project} query={route.query} />;
    case "graph":
      return <Graph project={project} query={route.query} />;
    case "active":
      return <Active project={project} />;
    case "story":
      return <StoryView project={project} id={route.id} task={route.task} />;
  }
}

export function App() {
  return (
    <>
      <Header />
      <Body />
    </>
  );
}
