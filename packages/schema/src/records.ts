// Records stored in a project factory (SPEC.md sections 5, 6 and 8).
// Every schema here is plain JSON Schema; the TypeScript types are derived from it.
import { Type as T, type Static, type TSchema } from "@sinclair/typebox";

export const SCHEMA_VERSION = 1;

const strict = { additionalProperties: false } as const;
export const Nullable = <S extends TSchema>(s: S) => T.Union([s, T.Null()]);

export const IsoDateTime = T.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d+)?Z$" });
export const IsoDate = T.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" });
export const StoryId = T.String({ pattern: "^s-[0-9a-f]{4,}$" });
export const TaskId = T.String({ pattern: "^t[1-9][0-9]*$" });
export const AcId = T.String({ pattern: "^ac-[1-9][0-9]*$" });
export const DiscoveryId = T.String({ pattern: "^d-\\d{4}-\\d{2}-\\d{2}-[a-z0-9-]+$" });
export const FeatureId = T.String({ pattern: "^f-[a-z0-9][a-z0-9-]*$" });
export const SessionId = T.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}-[a-z0-9]{8}$" });
export const EvidenceId = T.String({ pattern: "^ac-[1-9][0-9]*-[0-9a-f]{4,}$" });
const Count = T.Integer({ minimum: 0 });

export const Stamp = T.Object({ by: T.String(), at: IsoDateTime }, strict);
export type Stamp = Static<typeof Stamp>;

// factory.yml
export const Area = T.Object(
  { name: T.String({ pattern: "^[a-z0-9][a-z0-9-]*$" }), description: T.Optional(T.String()), paths: T.Optional(T.Array(T.String())) },
  strict,
);
export type Area = Static<typeof Area>;

export const FactoryConfig = T.Object(
  {
    schema: T.Literal(SCHEMA_VERSION),
    project: T.String({ minLength: 1 }),
    repos: T.Array(T.Object({ name: T.String(), url: T.Optional(T.String()) }, strict)),
    areas: T.Array(Area),
    assignment_lifetime_minutes: T.Optional(T.Number({ exclusiveMinimum: 0 })),
  },
  strict,
);
export type FactoryConfig = Static<typeof FactoryConfig>;
export const DEFAULT_ASSIGNMENT_LIFETIME_MINUTES = 120;
/** Readers tolerate this much clock difference before calling an assignment inactive. */
export const EXPIRY_GRACE_MS = 5 * 60 * 1000;

// .pf.yml in a code repo
export const VerifyEntry = T.Object({ story: StoryId, ac: AcId, command: T.String({ minLength: 1 }) }, strict);
export type VerifyEntry = Static<typeof VerifyEntry>;

export const CodeRepoLink = T.Object(
  {
    factory: T.String({ minLength: 1 }),
    repo: T.String({ minLength: 1 }),
    /** Commands that `pf evidence verify` runs after merge to write verified evidence for automated ACs. */
    verify: T.Optional(T.Array(VerifyEntry)),
  },
  strict,
);
export type CodeRepoLink = Static<typeof CodeRepoLink>;

// discovery/<id>.md front matter
export const DiscoveryKind = T.Union([T.Literal("interview"), T.Literal("workshop"), T.Literal("research"), T.Literal("decision")]);
export const DiscoveryFront = T.Object(
  {
    schema: T.Literal(SCHEMA_VERSION),
    id: DiscoveryId,
    date: IsoDate,
    kind: DiscoveryKind,
    author: T.String(),
    stakeholders: T.Array(T.Object({ name: T.String(), role: T.Optional(T.String()) }, strict)),
  },
  strict,
);
export type DiscoveryFront = Static<typeof DiscoveryFront>;

// features/<id>.md front matter; the body is free text
export const FeatureFront = T.Object(
  {
    schema: T.Literal(SCHEMA_VERSION),
    id: FeatureId,
    title: T.String({ minLength: 1 }),
    target_date: Nullable(IsoDate),
    author: T.String(),
    created: IsoDate,
  },
  strict,
);
export type FeatureFront = Static<typeof FeatureFront>;

// stories/<id>-<slug>/story.md front matter
export const AcceptanceCriterion = T.Object(
  { id: AcId, text: T.String({ minLength: 1 }), verify: T.Union([T.Literal("automated"), T.Literal("manual")]) },
  strict,
);
export type AcceptanceCriterion = Static<typeof AcceptanceCriterion>;

export const StoryFront = T.Object(
  {
    schema: T.Literal(SCHEMA_VERSION),
    id: StoryId,
    title: T.String({ minLength: 1 }),
    author: T.String(),
    created: IsoDate,
    priority: Count,
    /** The Feature this story belongs to; absent when it belongs to none. */
    feature: T.Optional(FeatureId),
    discovery: T.Array(DiscoveryId),
    depends_on: T.Array(StoryId),
    repos: T.Array(T.String()),
    acceptance: T.Array(AcceptanceCriterion),
    open_questions: T.Array(T.String()),
    ready: Nullable(Stamp),
    signoff: Nullable(Stamp),
    cancelled: Nullable(Stamp),
  },
  strict,
);
export type StoryFront = Static<typeof StoryFront>;

// stories/<id>-<slug>/tasks/<task>.md front matter
export const TaskPr = T.Object({ url: T.String({ minLength: 1 }), merged_sha: Nullable(T.String()) }, strict);
export type TaskPr = Static<typeof TaskPr>;

export const TaskClosed = T.Object(
  { at: IsoDateTime, by: T.String(), outcome: T.Union([T.Literal("done"), T.Literal("dropped")]) },
  strict,
);
export const TaskFront = T.Object(
  {
    schema: T.Literal(SCHEMA_VERSION),
    id: TaskId,
    title: T.String({ minLength: 1 }),
    covers: T.Array(AcId),
    blocked_by: T.Array(TaskId),
    repo: Nullable(T.String()),
    impacted_areas: T.Array(T.String()),
    prs: T.Array(TaskPr),
    closed: Nullable(TaskClosed),
  },
  strict,
);
export type TaskFront = Static<typeof TaskFront>;

// Assignments (git refs under refs/assignments/<story>/<task>)
export const PLANNING_TASK = "_plan";
export const ASSIGNMENT_REF_PREFIX = "refs/assignments/";

export const AcceptedOverlap = T.Object(
  { area: T.String(), with: T.String({ pattern: "^s-[0-9a-f]{4,}/t[1-9][0-9]*$" }), by: T.String() },
  strict,
);
export type AcceptedOverlap = Static<typeof AcceptedOverlap>;

export const AssignmentPayload = T.Object(
  {
    schema: T.Literal(SCHEMA_VERSION),
    story: StoryId,
    task: T.Union([TaskId, T.Literal(PLANNING_TASK)]),
    driver: T.String({ minLength: 1 }),
    host: T.String(),
    worktree: T.String(),
    assigned_at: IsoDateTime,
    expires_at: IsoDateTime,
    /** Model of the most recent request in the live transcript; never typed in. */
    model: Nullable(T.String()),
    /** Driver whose inactive assignment this one replaced. */
    took_over_from: Nullable(T.String()),
    accepted_overlaps: T.Array(AcceptedOverlap),
  },
  strict,
);
export type AssignmentPayload = Static<typeof AssignmentPayload>;

// stories/<id>-<slug>/sessions/<session>.json
export const SessionOutcome = T.Union([T.Literal("completed"), T.Literal("handed_off"), T.Literal("abandoned"), T.Literal("failed")]);
export type SessionOutcome = Static<typeof SessionOutcome>;

/** Token counts for one model. Cost in money is never recorded. */
export const ModelUsage = T.Object(
  { model: T.String({ minLength: 1 }), requests: Count, input: Count, output: Count, cache_read: Count, cache_write: Count, reasoning: Count },
  strict,
);
export type ModelUsage = Static<typeof ModelUsage>;

export const Friction = T.Object(
  { human_turns: Count, interruptions: Count, tool_errors: Count, permission_denials: Count, compactions: Count, fail_loops: Count },
  strict,
);
export type Friction = Static<typeof Friction>;

export const Session = T.Object(
  {
    schema: T.Literal(SCHEMA_VERSION),
    id: SessionId,
    story: StoryId,
    task: TaskId,
    driver: T.String({ minLength: 1 }),
    /** The agent: the model that made the most requests. Null when a human did the work. */
    model: Nullable(T.String()),
    assignment: T.Object(
      { assigned_at: IsoDateTime, finished_at: IsoDateTime, took_over_from: Nullable(T.String()), accepted_overlaps: T.Array(AcceptedOverlap) },
      strict,
    ),
    started_at: Nullable(IsoDateTime),
    ended_at: Nullable(IsoDateTime),
    active_seconds: Count,
    outcome: SessionOutcome,
    models: T.Array(ModelUsage),
    /** File name of the attached plan, next to the session record. */
    plan: Nullable(T.String()),
    skills: T.Array(T.String()),
    tools: T.Record(T.String(), Count),
    subagents: Count,
    code: T.Object(
      { repo: Nullable(T.String()), branch: Nullable(T.String()), base: Nullable(T.String()), commits: T.Array(T.String()), prs: T.Array(T.String()) },
      strict,
    ),
    friction: Friction,
    session_notes: Nullable(T.String()),
    /** ACs the task covers for which the agent completion report has no item. */
    missing_report_acs: T.Array(AcId),
    transcript: Nullable(T.Object({ id: T.String(), sha256: T.String(), bytes: Count }, strict)),
  },
  strict,
);
export type Session = Static<typeof Session>;

// stories/<id>-<slug>/sessions/<session>.rating.json (written by `pf session rate`)
export const SessionRating = T.Object(
  {
    schema: T.Literal(SCHEMA_VERSION),
    session: SessionId,
    human_rating: Nullable(T.Integer({ minimum: 1, maximum: 5 })),
    human_note: Nullable(T.String()),
    by: T.String(),
    at: IsoDateTime,
  },
  strict,
);
export type SessionRating = Static<typeof SessionRating>;

// stories/<id>-<slug>/evidence/<id>.json
export const EvidenceKind = T.Union([
  T.Literal("test"),
  T.Literal("ci_run"),
  T.Literal("screenshot"),
  T.Literal("recording"),
  T.Literal("review"),
  T.Literal("manual_check"),
]);
export const EvidenceStage = T.Union([T.Literal("pre_merge"), T.Literal("post_merge")]);
export const EvidenceProducer = T.Union([T.Literal("agent"), T.Literal("ci"), T.Literal("human")]);

export const Evidence = T.Object(
  {
    schema: T.Literal(SCHEMA_VERSION),
    id: EvidenceId,
    story: StoryId,
    ac: AcId,
    kind: EvidenceKind,
    statement: T.String({ minLength: 1 }),
    repo: Nullable(T.String()),
    commit: Nullable(T.String()),
    stage: EvidenceStage,
    produced_by: T.Object({ type: EvidenceProducer, session: Nullable(SessionId), who: Nullable(T.String()) }, strict),
    command: Nullable(T.String()),
    exit_code: Nullable(T.Integer()),
    output_sha256: Nullable(T.String()),
    artifact: Nullable(T.String()),
    /** ID of the agent's evidence item this one checks. */
    confirms: Nullable(EvidenceId),
    created_at: IsoDateTime,
  },
  strict,
);
export type Evidence = Static<typeof Evidence>;

// <worktree git dir>/pf-assignment.json: which task this worktree is working on
export const WorktreeBinding = T.Object(
  { factory: T.String(), story: StoryId, task: TaskId, commit: T.String(), assigned_at: IsoDateTime },
  strict,
);
export type WorktreeBinding = Static<typeof WorktreeBinding>;
