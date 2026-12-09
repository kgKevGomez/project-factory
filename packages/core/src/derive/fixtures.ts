import type { Assignment, Evidence, FactoryState, Session, StoryRecord, TaskRecord } from "@pf/schema";

export const AT = new Date("2026-12-09T12:00:00Z");

type StoryOpts = {
  id: string;
  priority?: number;
  depends_on?: string[];
  discovery?: string[];
  feature?: string;
  ready?: boolean;
  signoff?: boolean;
  cancelled?: boolean;
  acs?: number;
  tasks?: TaskRecord[];
  sessions?: Session[];
  evidence?: Evidence[];
  body?: string;
};

export function task(id: string, o: Partial<TaskRecord["front"]> = {}): TaskRecord {
  return {
    front: { schema: 1, id, title: `Task ${id}`, covers: [], blocked_by: [], repo: null, impacted_areas: [], prs: [], closed: null, ...o },
    body: "",
  };
}

export const closed = (outcome: "done" | "dropped" = "done", at = "2026-12-08T10:00:00Z") => ({ at, by: "dev@acme.com", outcome });

export function story(o: StoryOpts): StoryRecord {
  const stamp = (at: string) => ({ by: "dev@acme.com", at });
  return {
    dir: `${o.id}-slug`,
    front: {
      schema: 1,
      id: o.id,
      title: `Story ${o.id}`,
      author: "dev@acme.com",
      created: "2026-12-01",
      priority: o.priority ?? 2,
      ...(o.feature === undefined ? {} : { feature: o.feature }),
      discovery: o.discovery ?? [],
      depends_on: o.depends_on ?? [],
      repos: [],
      acceptance: Array.from({ length: o.acs ?? 1 }, (_, i) => ({ id: `ac-${i + 1}`, text: `Criterion ${i + 1}`, verify: "automated" as const })),
      open_questions: [],
      ready: o.ready === false ? null : stamp("2026-12-02T09:00:00Z"),
      signoff: o.signoff ? stamp("2026-12-08T09:00:00Z") : null,
      cancelled: o.cancelled ? stamp("2026-12-08T08:00:00Z") : null,
    },
    body: o.body ?? "Context.",
    tasks: o.tasks ?? [],
    sessions: o.sessions ?? [],
    plans: {},
    ratings: [],
    evidence: o.evidence ?? [],
  };
}

export function assignment(storyId: string, taskId: string, o: { driver?: string; expires_at?: string } = {}): Assignment {
  return {
    ref: `refs/assignments/${storyId}/${taskId}`,
    commit: "abc123",
    payload: {
      schema: 1,
      story: storyId,
      task: taskId,
      driver: o.driver ?? "dev@acme.com",
      host: "laptop",
      worktree: "/tmp/wt",
      assigned_at: "2026-12-09T10:00:00Z",
      expires_at: o.expires_at ?? "2026-12-09T14:00:00Z",
      model: "model-a",
      took_over_from: null,
      accepted_overlaps: [],
    },
  };
}

export function evidence(storyId: string, ac: string, type: "agent" | "ci" | "human", o: Partial<Evidence> = {}): Evidence {
  return {
    schema: 1,
    id: `${ac}-${Math.random().toString(16).slice(2, 6).padEnd(4, "0")}`,
    story: storyId,
    ac,
    kind: "test",
    statement: "It works",
    repo: null,
    commit: null,
    stage: "pre_merge",
    produced_by: { type, session: null, who: null },
    command: null,
    exit_code: null,
    output_sha256: null,
    artifact: null,
    confirms: null,
    created_at: "2026-12-05T10:00:00Z",
    ...o,
  };
}

export function session(storyId: string, taskId: string, id: string, o: Partial<Session> = {}): Session {
  return {
    schema: 1,
    id,
    story: storyId,
    task: taskId,
    driver: "dev@acme.com",
    model: "model-a",
    assignment: { assigned_at: "2026-12-05T08:00:00Z", finished_at: "2026-12-05T09:00:00Z", took_over_from: null, accepted_overlaps: [] },
    started_at: null,
    ended_at: "2026-12-05T09:00:00Z",
    active_seconds: 600,
    outcome: "completed",
    models: [],
    plan: null,
    skills: [],
    tools: {},
    subagents: 0,
    code: { repo: null, branch: null, base: null, commits: [], prs: [] },
    friction: { human_turns: 1, interruptions: 0, tool_errors: 0, permission_denials: 0, compactions: 0, fail_loops: 0 },
    session_notes: null,
    missing_report_acs: [],
    transcript: null,
    ...o,
  };
}

export function state(stories: StoryRecord[], assignments: Assignment[] = [], areas: string[] = ["api", "web"]): FactoryState {
  return {
    config: { schema: 1, project: "acme", repos: [{ name: "api" }, { name: "web" }], areas: areas.map((name) => ({ name })) },
    discovery: [],
    features: [],
    stories,
    assignments,
    commit: "deadbeef",
    activity: [],
    problems: [],
  };
}
