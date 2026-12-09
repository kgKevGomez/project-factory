import type { ExportAssignment, PrState, StoryStatus, TaskStatus } from "@pf/schema";
import type { ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import { assignmentPhase, countdownText, formatTokens } from "./model/time.ts";

export type AnyStatus = StoryStatus | TaskStatus;

const LABELS: Record<AnyStatus, string> = {
  draft: "Draft",
  ready: "Ready",
  blocked: "Blocked",
  in_progress: "In progress",
  in_review: "In review",
  done: "Done",
  cancelled: "Cancelled",
  open: "Open",
  assigned: "Assigned",
  inactive: "Inactive",
  dropped: "Dropped",
};

export function statusLabel(status: AnyStatus): string {
  return LABELS[status];
}

export function StatusPill({ status, testId }: { status: AnyStatus; testId?: string }) {
  return (
    <span className={`pill st-${status}`} data-testid={testId}>
      {statusLabel(status)}
    </span>
  );
}

export function WarnIcon({ title }: { title?: string }) {
  return (
    <svg className="warn-icon" viewBox="0 0 16 16" width="13" height="13" role="img" aria-label={title ?? "warning"}>
      {title ? <title>{title}</title> : null}
      <path d="M8 1.5 15 14H1z" fill="currentColor" />
      <path d="M8 6v4M8 11.5v1" stroke="var(--bg)" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export function flashClass(on: boolean | undefined): string {
  return on ? " flash" : "";
}

export function Tokens({ total, className }: { total: number; className?: string }) {
  return (
    <span className={className} title={`${total.toLocaleString("en-US")} tokens`}>
      {formatTokens(total)} tokens
    </span>
  );
}

export function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      <ReactMarkdown
        components={{
          a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer noopener" />,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

const PR_LABEL: Record<PrState, string> = { open: "open", draft: "draft", merged: "merged", closed: "closed", unknown: "state unknown" };

export function prName(url: string): string {
  const m = /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(url);
  return m ? `${m[1]}#${m[2]}` : url;
}

export function PrList({ prs }: { prs: { url: string; state: PrState; merged_sha: string | null }[] }) {
  if (prs.length === 0) return <span className="muted">no pull requests</span>;
  return (
    <span className="prs">
      {prs.map((p) => (
        <span key={p.url} className="pr">
          <a href={p.url} target="_blank" rel="noreferrer noopener">
            {prName(p.url)}
          </a>
          <span className={`pr-state pr-${p.state}`}>{PR_LABEL[p.state]}</span>
        </span>
      ))}
    </span>
  );
}

/** Driver and agent (model) of one assignment. */
export function Who({ assignment }: { assignment: Pick<ExportAssignment, "driver" | "model"> }) {
  return (
    <span className="who">
      <span className="driver">{assignment.driver}</span>
      <span className="agent">{assignment.model ?? "agent not seen yet"}</span>
    </span>
  );
}

export function Countdown({ assignment, nowMs }: { assignment: Pick<ExportAssignment, "expires_at">; nowMs: number }) {
  const phase = assignmentPhase(assignment, nowMs);
  return <span className={`countdown cd-${phase}`}>{countdownText(assignment, nowMs)}</span>;
}

export function Chips({ items, empty }: { items: string[]; empty?: string }) {
  if (items.length === 0) return empty ? <span className="muted">{empty}</span> : null;
  return (
    <span className="chips">
      {items.map((i) => (
        <span key={i} className="chip">
          {i}
        </span>
      ))}
    </span>
  );
}

export function Section({ title, count, children, id }: { title: string; count?: number; children: ReactNode; id?: string }) {
  return (
    <section className="section" id={id}>
      <h2>
        {title}
        {count !== undefined ? <span className="count">{count}</span> : null}
      </h2>
      {children}
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}
