import type { ExportAssignment, ProjectExport, StorySummary, TaskSummary } from "@pf/schema";
import { useNow } from "../clock.ts";
import { useData } from "../data.ts";
import { ago, effectiveTaskStatus, formatClock, formatDuration, isInactiveAt, parseTime } from "../model/time.ts";
import { storyHref } from "../model/route.ts";
import { Chips, Countdown, Empty, PrList, Section, StatusPill, Who, WarnIcon, flashClass } from "../ui.tsx";

function find(project: ProjectExport, a: ExportAssignment): { story: StorySummary | undefined; task: TaskSummary | undefined } {
  const story = project.stories.find((s) => s.id === a.story);
  return { story, task: story?.tasks.find((t) => t.id === a.task) };
}

function TaskCell({ a, story, task }: { a: ExportAssignment; story: StorySummary | undefined; task: TaskSummary | undefined }) {
  return (
    <div className="stack">
      <a href={storyHref(a.story)} className="story-link">
        <span className="story-id">{a.story}</span> {story?.title ?? ""}
      </a>
      {a.planning ? (
        <span className="muted">planning assignment</span>
      ) : (
        <a href={storyHref(a.story, a.task)}>
          {a.task} {task?.title ?? ""}
        </a>
      )}
    </div>
  );
}

function ActivitySubject({ subject }: { subject: string }) {
  const m = /^pf\((s-[0-9a-f]+)(?:\/([^)]+))?\):\s*(.*)$/.exec(subject);
  if (!m) return <span>{subject}</span>;
  const [, story, task, rest] = m;
  const id = story as string;
  return (
    <span>
      <a href={storyHref(id, task && task !== "_plan" ? task : null)} className="mono">
        {id}
        {task ? `/${task}` : ""}
      </a>{" "}
      {rest}
    </span>
  );
}

export function Active({ project }: { project: ProjectExport }) {
  const nowMs = useNow();
  const { flash } = useData();
  const live = project.assignments.filter((a) => !isInactiveAt(a, nowMs));
  const inactive = project.assignments.filter((a) => isInactiveAt(a, nowMs));
  const inReview = project.stories.flatMap((s) => s.tasks.filter((t) => effectiveTaskStatus(t, nowMs) === "in_review").map((t) => ({ story: s, task: t })));
  const key = (a: ExportAssignment) => `${a.story}-${a.task}`;
  const flashed = (a: ExportAssignment) => flash.project.assignments.has(`${a.story}/${a.task}`);

  return (
    <main className="page wide">
      <div className="active-grid">
        <div className="active-main">
          <Section title="Live assignments" count={live.length}>
            {live.length === 0 ? (
              <Empty>Nobody is working on a task right now.</Empty>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Story and task</th>
                    <th>Driver and agent</th>
                    <th>Host</th>
                    <th>Impacted areas</th>
                    <th>Assigned for</th>
                    <th>Expiry</th>
                  </tr>
                </thead>
                <tbody>
                  {live.map((a) => {
                    const { story, task } = find(project, a);
                    return (
                      <tr key={key(a)} data-testid={`active-assignment-${key(a)}`} className={flashClass(flashed(a)).trim()}>
                        <td><TaskCell a={a} story={story} task={task} /></td>
                        <td><Who assignment={a} /></td>
                        <td className="mono">{a.host}</td>
                        <td>
                          <div className="stack">
                            <Chips items={task?.impacted_areas ?? []} empty={a.planning ? "story planning" : "none"} />
                            {a.accepted_overlaps.map((o) => (
                              <span key={`${o.area}-${o.with}`} className="overlap-note" title={`Accepted by ${o.by}`}>
                                <WarnIcon title="Accepted overlap" /> accepted overlap on {o.area} with {o.with}, by {o.by}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td>{formatDuration(nowMs - parseTime(a.assigned_at))}</td>
                        <td><Countdown assignment={a} nowMs={nowMs} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </Section>

          <Section title="Inactive assignments" count={inactive.length}>
            {inactive.length === 0 ? (
              <Empty>No inactive assignments.</Empty>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Story and task</th>
                    <th>Driver and agent</th>
                    <th>Host</th>
                    <th>Inactive since</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {inactive.map((a) => {
                    const { story, task } = find(project, a);
                    return (
                      <tr key={key(a)} data-testid={`inactive-assignment-${key(a)}`} className={flashClass(flashed(a)).trim()}>
                        <td><TaskCell a={a} story={story} task={task} /></td>
                        <td><Who assignment={a} /></td>
                        <td className="mono">{a.host}</td>
                        <td title={a.expires_at}>
                          <WarnIcon title="Inactive" /> {formatClock(a.expires_at)} <span className="muted">({ago(a.expires_at, nowMs)})</span>
                        </td>
                        <td className="muted">The task stays taken until a driver runs <code>pf start --take-over</code>.</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </Section>

          <Section title="In review" count={inReview.length}>
            {inReview.length === 0 ? (
              <Empty>No task is waiting on review.</Empty>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Story and task</th>
                    <th>Status</th>
                    <th>Pull requests</th>
                  </tr>
                </thead>
                <tbody>
                  {inReview.map(({ story, task }) => (
                    <tr key={`${story.id}-${task.id}`} data-testid={`review-task-${story.id}-${task.id}`} className={flashClass(flash.project.tasks.has(`${story.id}/${task.id}`)).trim()}>
                      <td>
                        <div className="stack">
                          <a href={storyHref(story.id)} className="story-link">
                            <span className="story-id">{story.id}</span> {story.title}
                          </a>
                          <a href={storyHref(story.id, task.id)}>
                            {task.id} {task.title}
                          </a>
                        </div>
                      </td>
                      <td><StatusPill status="in_review" /></td>
                      <td><div className="stack"><PrList prs={task.prs} /></div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Section>
        </div>

        <aside className="active-side">
          <Section title="Recent activity" count={project.activity.length}>
            {project.activity.length === 0 ? (
              <Empty>No commits yet.</Empty>
            ) : (
              <ul className="feed-list" data-testid="activity-feed">
                {project.activity.map((e) => (
                  <li key={e.commit}>
                    <div className="feed-meta">
                      <span title={e.at}>{ago(e.at, nowMs)}</span>
                      <span className="muted">{e.author}</span>
                    </div>
                    <ActivitySubject subject={e.subject} />
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </aside>
      </div>
    </main>
  );
}
