import type { ProjectExport } from "@pf/schema";
import { useMemo } from "react";
import "./discovery.css";
import { useData, useDiscovery, useStory } from "../data.ts";
import { Empty, CopyCommand, Markdown, Section, Segmented, StatusPill, StoryId, StoryLink } from "../ui.tsx";
import { filterRecords, kindsPresent, KIND_LABEL, sortRecords, storiesWithQuestions, type DiscoveryRecord } from "../model/discovery.ts";
import { setQuery } from "../router.ts";
import { flashClass } from "../ui.tsx";

type Summary = ProjectExport["stories"][number];

export function Discovery({ project, query }: { project: ProjectExport; query: Record<string, string> }) {
  return (
    <div className="page">
      <OpenQuestions project={project} />
      <Records project={project} query={query} />
    </div>
  );
}

function StoryQuestions({ summary }: { summary: Summary }) {
  const { story, error } = useStory(summary.id);
  const flash = useData().flash.project.stories.has(summary.id);
  return (
    <div className={`card dq-story${flashClass(flash)}`} data-testid={`open-questions-${summary.id}`}>
      <div className="row dq-story-head">
        <StoryId id={summary.id} />
        <StoryLink id={summary.id} className="medium truncate grow">
          {summary.title}
        </StoryLink>
        <StatusPill status={summary.status} />
      </div>
      {error ? (
        <p className="muted small">The questions could not be loaded: {error}</p>
      ) : story ? (
        <ul className="dq-list">
          {story.open_questions.map((q, i) => (
            <li key={i}>{q}</li>
          ))}
        </ul>
      ) : (
        <p className="muted small">Loading...</p>
      )}
    </div>
  );
}

function OpenQuestions({ project }: { project: ProjectExport }) {
  const stories = storiesWithQuestions(project.stories);
  const total = stories.reduce((n, s) => n + s.open_questions, 0);
  return (
    <Section title="Open questions" count={total} testId="open-questions">
      {stories.length === 0 ? (
        <Empty>Nothing is waiting for an answer: no story that is still open has open questions.</Empty>
      ) : (
        <div className="dq-grid">
          {stories.map((s) => (
            <StoryQuestions key={s.id} summary={s} />
          ))}
        </div>
      )}
    </Section>
  );
}

function Records({ project, query }: { project: ProjectExport; query: Record<string, string> }) {
  const { discovery, error } = useDiscovery();
  const records = useMemo(() => sortRecords(discovery?.records ?? []), [discovery]);
  const q = query.q ?? "";
  const kind = query.kind ?? "";

  if (error && !discovery) return <Section title="Records"><Empty>The discovery records could not be loaded: {error}</Empty></Section>;
  if (!discovery) return <Section title="Records"><Empty>Loading the discovery records...</Empty></Section>;
  if (records.length === 0) {
    return (
      <Section title="Records" count={0}>
        <Empty>
          No discovery records yet. Add one with <CopyCommand command="pf discovery new" />
        </Empty>
      </Section>
    );
  }

  const kinds = kindsPresent(records);
  const shown = filterRecords(records, q, kind);
  const selected = records.find((r) => r.id === query.sel) ?? shown[0] ?? records[0];
  const options = [{ value: "", label: "All" }, ...kinds.map((k) => ({ value: k as string, label: KIND_LABEL[k] }))];

  return (
    <Section title="Records" count={records.length} testId="discovery-records">
      <div className="dq-toolbar">
        <input className="input dq-search" type="search" placeholder="Search records" aria-label="Search records" value={q} onChange={(e) => setQuery({ q: e.target.value })} data-testid="discovery-search" />
        {kinds.length > 1 ? <Segmented label="Kind" options={options} value={kind} onChange={(v) => setQuery({ kind: v })} /> : null}
      </div>
      <div className="dq-split">
        <div className="card flush dq-list" role="list" data-testid="discovery-list">
          {shown.length === 0 ? (
            <p className="empty inline dq-none">No record matches this search.</p>
          ) : (
            shown.map((r) => <RecordRow key={r.id} record={r} selected={r.id === selected?.id} />)
          )}
        </div>
        {selected ? <Detail record={selected} project={project} /> : null}
      </div>
    </Section>
  );
}

function RecordRow({ record, selected }: { record: DiscoveryRecord; selected: boolean }) {
  return (
    <button type="button" role="listitem" className={`dq-row${selected ? " selected" : ""}`} aria-current={selected ? "true" : undefined} data-testid={`discovery-record-${record.id}`} onClick={() => setQuery({ sel: record.id })}>
      <span className="row dq-row-top">
        <span className="chip">{KIND_LABEL[record.kind]}</span>
        <span className="xs muted push">{record.date}</span>
      </span>
      <span className="medium dq-row-title">{record.title}</span>
      <span className="row xs muted dq-row-meta">
        <span className="truncate grow">{record.author}</span>
        <span className="num">{record.stories.length === 1 ? "1 story" : `${record.stories.length} stories`}</span>
      </span>
    </button>
  );
}

function Detail({ record, project }: { record: DiscoveryRecord; project: ProjectExport }) {
  const cited = record.stories.map((id) => project.stories.find((s) => s.id === id) ?? null);
  return (
    <article className="dq-detail" data-testid="discovery-detail">
      <header className="dq-head">
        <h3 className="dq-title">{record.title}</h3>
        <div className="row dq-meta xs muted">
          <span className="chip">{KIND_LABEL[record.kind]}</span>
          <span>{record.date}</span>
          <span>{record.author}</span>
          <span className="id">{record.id}</span>
        </div>
      </header>
      <div className="dq-facts">
        <div className="dq-block">
          <span className="label">Stakeholders</span>
          {record.stakeholders.length === 0 ? (
            <span className="muted small">No stakeholders recorded.</span>
          ) : (
            <ul className="dq-people">
              {record.stakeholders.map((p) => (
                <li key={p.name}>
                  <span className="medium">{p.name}</span>
                  {p.role ? <span className="muted"> {p.role}</span> : null}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="dq-block">
          <span className="label">Stories that cite this record</span>
          {cited.length === 0 ? (
            <span className="muted small">No story cites this record yet.</span>
          ) : (
            <ul className="dq-cites">
              {record.stories.map((id, i) => {
                const s = cited[i];
                return (
                  <li key={id} className="row">
                    <StoryId id={id} />
                    {s ? (
                      <>
                        <StoryLink id={id} className="truncate grow">
                          {s.title}
                        </StoryLink>
                        <StatusPill status={s.status} />
                      </>
                    ) : (
                      <span className="muted">not in this project</span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
      <div className="card dq-body">
        <Markdown text={record.body} />
      </div>
    </article>
  );
}
