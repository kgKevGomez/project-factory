// The export (SPEC.md section 12): the contract between `pf export` / `pf serve` and the web interface.
import { Type as T, type Static } from "@sinclair/typebox";
import {
  AcId,
  AcceptanceCriterion,
  AcceptedOverlap,
  Area,
  DiscoveryId,
  DiscoveryKind,
  Evidence,
  FeatureId,
  Friction,
  IsoDate,
  IsoDateTime,
  ModelUsage,
  Nullable,
  Session,
  SessionOutcome,
  Stamp,
  StoryId,
  TaskClosed,
  TaskId,
} from "./records.ts";

export const EXPORT_SCHEMA_VERSION = 1;

const strict = { additionalProperties: false } as const;
const Count = T.Integer({ minimum: 0 });

export const TaskStatus = T.Union([
  T.Literal("blocked"),
  T.Literal("open"),
  T.Literal("assigned"),
  T.Literal("inactive"),
  T.Literal("in_review"),
  T.Literal("done"),
  T.Literal("dropped"),
]);
export type TaskStatus = Static<typeof TaskStatus>;

export const StoryStatus = T.Union([
  T.Literal("draft"),
  T.Literal("ready"),
  T.Literal("blocked"),
  T.Literal("in_progress"),
  T.Literal("in_review"),
  T.Literal("done"),
  T.Literal("cancelled"),
]);
export type StoryStatus = Static<typeof StoryStatus>;

export const AcState = T.Union([T.Literal("none"), T.Literal("reported"), T.Literal("verified")]);
export type AcState = Static<typeof AcState>;

export const PrState = T.Union([T.Literal("open"), T.Literal("draft"), T.Literal("merged"), T.Literal("closed"), T.Literal("unknown")]);
export type PrState = Static<typeof PrState>;

export const TokenTotals = T.Object(
  { input: Count, output: Count, cache_read: Count, cache_write: Count, reasoning: Count, total: Count },
  strict,
);
export type TokenTotals = Static<typeof TokenTotals>;

/** A live or inactive assignment. `inactive` is as of `generated_at`; the browser recomputes it from `expires_at`. */
export const ExportAssignment = T.Object(
  {
    story: StoryId,
    task: T.String(),
    planning: T.Boolean(),
    driver: T.String(),
    host: T.String(),
    model: Nullable(T.String()),
    assigned_at: IsoDateTime,
    expires_at: IsoDateTime,
    inactive: T.Boolean(),
    took_over_from: Nullable(T.String()),
    accepted_overlaps: T.Array(AcceptedOverlap),
  },
  strict,
);
export type ExportAssignment = Static<typeof ExportAssignment>;

export const Overlap = T.Object({ area: T.String(), with: T.String(), driver: T.String() }, strict);
export type Overlap = Static<typeof Overlap>;

export const TaskSummary = T.Object(
  {
    id: TaskId,
    title: T.String(),
    status: TaskStatus,
    covers: T.Array(AcId),
    blocked_by: T.Array(TaskId),
    repo: Nullable(T.String()),
    impacted_areas: T.Array(T.String()),
    ready_to_start: T.Boolean(),
    /** Tasks in progress elsewhere that share an impacted area with this one. */
    overlaps: T.Array(Overlap),
    assignment: Nullable(ExportAssignment),
    prs: T.Array(T.Object({ url: T.String(), state: PrState, merged_sha: Nullable(T.String()) }, strict)),
  },
  strict,
);
export type TaskSummary = Static<typeof TaskSummary>;

export const AcCounts = T.Object({ none: Count, reported: Count, verified: Count }, strict);

export const FeatureSummary = T.Object(
  { id: FeatureId, title: T.String(), target_date: Nullable(IsoDate) },
  strict,
);
export type FeatureSummary = Static<typeof FeatureSummary>;

export const Check = T.Object({ label: T.String(), passed: T.Boolean() }, strict);
export type Check = Static<typeof Check>;

export const StorySummary = T.Object(
  {
    id: StoryId,
    title: T.String(),
    feature: Nullable(FeatureId),
    priority: Count,
    status: StoryStatus,
    depends_on: T.Array(StoryId),
    /** Stories in `depends_on` that are not done yet. */
    blocked_by_stories: T.Array(StoryId),
    repos: T.Array(T.String()),
    ac_states: AcCounts,
    open_questions: Count,
    /** The Definition of Ready checks, so a list of drafts can say what each still needs. */
    definition_of_ready: T.Array(Check),
    tokens: TokenTotals,
    session_count: Count,
    active_seconds: Count,
    friction: Friction,
    /** When the story was signed off; null until then. */
    done_at: Nullable(IsoDateTime),
    last_activity: Nullable(IsoDateTime),
    tasks: T.Array(TaskSummary),
  },
  strict,
);
export type StorySummary = Static<typeof StorySummary>;

export const ActivityEntry = T.Object({ at: IsoDateTime, author: T.String(), subject: T.String(), commit: T.String() }, strict);
export type ActivityEntry = Static<typeof ActivityEntry>;

export const Problem = T.Object(
  { path: T.String(), message: T.String(), severity: T.Union([T.Literal("error"), T.Literal("warning")]) },
  strict,
);
export type Problem = Static<typeof Problem>;

/** One row per session record, for the sessions and usage view. Token counts only, never money. */
export const SessionMetric = T.Object(
  {
    session: T.String(),
    story: StoryId,
    task: TaskId,
    driver: T.String(),
    /** The session record's model (the agent); null when a human did the work. */
    model: Nullable(T.String()),
    outcome: SessionOutcome,
    ended_at: Nullable(IsoDateTime),
    active_seconds: Count,
    tokens: Count,
    friction: Friction,
  },
  strict,
);
export type SessionMetric = Static<typeof SessionMetric>;

export const Metrics = T.Object(
  {
    tokens_by_model: T.Array(ModelUsage),
    tokens_by_story: T.Array(T.Object({ story: StoryId, total: Count }, strict)),
    tokens_by_driver: T.Array(T.Object({ driver: T.String(), total: Count }, strict)),
    ready_to_done_seconds: T.Array(T.Object({ story: StoryId, seconds: Count }, strict)),
    sessions_by_outcome: T.Record(T.String(), Count),
    sessions: T.Array(SessionMetric),
    stories_with_unverified_acs: T.Array(StoryId),
    inactive_assignments: Count,
  },
  strict,
);
export type Metrics = Static<typeof Metrics>;

// project.json
export const ProjectExport = T.Object(
  {
    schema_version: T.Literal(EXPORT_SCHEMA_VERSION),
    generated_at: IsoDateTime,
    factory_commit: T.String(),
    project: T.Object({ name: T.String(), repos: T.Array(T.String()), areas: T.Array(Area) }, strict),
    /** Sorted by target date (none last), then title. */
    features: T.Array(FeatureSummary),
    stories: T.Array(StorySummary),
    assignments: T.Array(ExportAssignment),
    activity: T.Array(ActivityEntry),
    metrics: Metrics,
    problems: T.Array(Problem),
  },
  strict,
);
export type ProjectExport = Static<typeof ProjectExport>;

export const ExportSession = T.Object(
  {
    record: Session,
    /** Markdown of the attached plan, when there is one. */
    plan_text: Nullable(T.String()),
    human_rating: Nullable(T.Integer({ minimum: 1, maximum: 5 })),
    human_note: Nullable(T.String()),
  },
  strict,
);
export type ExportSession = Static<typeof ExportSession>;

export const TaskDetail = T.Object(
  { summary: TaskSummary, body: T.String(), closed: Nullable(TaskClosed) },
  strict,
);
export type TaskDetail = Static<typeof TaskDetail>;

export const TimelineEntry = T.Object({ at: IsoDateTime, kind: T.String(), text: T.String() }, strict);
export type TimelineEntry = Static<typeof TimelineEntry>;

// stories/<id>.json
export const StoryExport = T.Object(
  {
    schema_version: T.Literal(EXPORT_SCHEMA_VERSION),
    generated_at: IsoDateTime,
    id: StoryId,
    title: T.String(),
    feature: Nullable(FeatureId),
    author: T.String(),
    created: IsoDate,
    priority: Count,
    status: StoryStatus,
    depends_on: T.Array(StoryId),
    blocked_by_stories: T.Array(StoryId),
    repos: T.Array(T.String()),
    discovery: T.Array(T.Object({ id: DiscoveryId, title: T.String(), date: IsoDate, kind: DiscoveryKind }, strict)),
    body: T.String(),
    open_questions: T.Array(T.String()),
    ready: Nullable(Stamp),
    signoff: Nullable(Stamp),
    cancelled: Nullable(Stamp),
    definition_of_ready: T.Array(Check),
    definition_of_done: T.Array(Check),
    acceptance: T.Array(T.Object({ criterion: AcceptanceCriterion, state: AcState, evidence: T.Array(Evidence) }, strict)),
    tasks: T.Array(TaskDetail),
    sessions: T.Array(ExportSession),
    timeline: T.Array(TimelineEntry),
  },
  strict,
);
export type StoryExport = Static<typeof StoryExport>;

// discovery.json
export const DiscoveryExport = T.Object(
  {
    schema_version: T.Literal(EXPORT_SCHEMA_VERSION),
    generated_at: IsoDateTime,
    records: T.Array(
      T.Object(
        {
          id: DiscoveryId,
          title: T.String(),
          date: IsoDate,
          kind: DiscoveryKind,
          author: T.String(),
          stakeholders: T.Array(T.Object({ name: T.String(), role: T.Optional(T.String()) }, strict)),
          body: T.String(),
          /** Stories that cite this record. */
          stories: T.Array(StoryId),
        },
        strict,
      ),
    ),
  },
  strict,
);
export type DiscoveryExport = Static<typeof DiscoveryExport>;

/** Everything `pf export` writes: project.json, stories/<id>.json, discovery.json. */
export interface ExportBundle {
  project: ProjectExport;
  stories: Record<string, StoryExport>;
  discovery: DiscoveryExport;
}
