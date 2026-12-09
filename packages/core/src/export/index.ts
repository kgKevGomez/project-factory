import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { EXPIRY_GRACE_MS, EXPORT_SCHEMA_VERSION, PLANNING_TASK } from "@pf/schema";
import type {
  Assignment,
  DiscoveryExport,
  Evidence,
  ExportAssignment,
  ExportBundle,
  ExportSession,
  FactoryState,
  Friction,
  Metrics,
  ModelUsage,
  PrState,
  ProjectExport,
  Session,
  StoryExport,
  StoryRecord,
  StorySummary,
  TaskRecord,
  TaskSummary,
  TimelineEntry,
  TokenTotals,
} from "@pf/schema";
import { iso } from "../env.ts";
import { derive } from "../derive/index.ts";
import type { Derived } from "../derive/index.ts";
import { validateState } from "../validate/index.ts";

export type PrStates = Record<string, { state: PrState; merged_sha: string | null }>;

const PR_STATES: readonly string[] = ["open", "draft", "merged", "closed", "unknown"];

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const taskNumber = (id: string): number => Number.parseInt(id.slice(1), 10);

function sessionTokens(s: Session): TokenTotals {
  const t: TokenTotals = { input: 0, output: 0, cache_read: 0, cache_write: 0, reasoning: 0, total: 0 };
  for (const m of s.models) {
    t.input += m.input;
    t.output += m.output;
    t.cache_read += m.cache_read;
    t.cache_write += m.cache_write;
    t.reasoning += m.reasoning;
  }
  t.total = t.input + t.output + t.cache_read + t.cache_write;
  return t;
}

function addTokens(into: TokenTotals, add: TokenTotals): void {
  into.input += add.input;
  into.output += add.output;
  into.cache_read += add.cache_read;
  into.cache_write += add.cache_write;
  into.reasoning += add.reasoning;
  into.total += add.total;
}

const emptyTokens = (): TokenTotals => ({ input: 0, output: 0, cache_read: 0, cache_write: 0, reasoning: 0, total: 0 });
const emptyFriction = (): Friction => ({ human_turns: 0, interruptions: 0, tool_errors: 0, permission_denials: 0, compactions: 0, fail_loops: 0 });

function addFriction(into: Friction, add: Friction): void {
  into.human_turns += add.human_turns;
  into.interruptions += add.interruptions;
  into.tool_errors += add.tool_errors;
  into.permission_denials += add.permission_denials;
  into.compactions += add.compactions;
  into.fail_loops += add.fail_loops;
}

function latest(values: (string | null | undefined)[]): string | null {
  let best: string | null = null;
  for (const v of values) if (v && (best === null || Date.parse(v) > Date.parse(best))) best = v;
  return best;
}

function exportAssignment(a: Assignment, at: Date): ExportAssignment {
  const p = a.payload;
  return {
    story: p.story,
    task: p.task,
    planning: p.task === PLANNING_TASK,
    driver: p.driver,
    host: p.host,
    model: p.model,
    assigned_at: p.assigned_at,
    expires_at: p.expires_at,
    inactive: at.getTime() > Date.parse(p.expires_at) + EXPIRY_GRACE_MS,
    took_over_from: p.took_over_from,
    accepted_overlaps: p.accepted_overlaps,
  };
}

function taskSummary(s: StoryRecord, t: TaskRecord, d: Derived, at: Date, prStates: PrStates): TaskSummary {
  const sid = s.front.id;
  const a = d.assignmentFor(sid, t.front.id);
  return {
    id: t.front.id,
    title: t.front.title,
    status: d.taskStatus(sid, t.front.id),
    covers: t.front.covers,
    blocked_by: t.front.blocked_by,
    repo: t.front.repo,
    impacted_areas: t.front.impacted_areas,
    ready_to_start: d.isReadyToStart(sid, t.front.id),
    overlaps: d.overlapsFor(sid, t.front.id),
    assignment: a ? exportAssignment(a, at) : null,
    prs: t.front.prs.map((pr) => {
      const known = prStates[pr.url];
      return {
        url: pr.url,
        state: pr.merged_sha ? "merged" : (known?.state ?? "unknown"),
        merged_sha: pr.merged_sha ?? known?.merged_sha ?? null,
      };
    }),
  };
}

const sortedTasks = (s: StoryRecord): TaskRecord[] => [...s.tasks].sort((a, b) => taskNumber(a.front.id) - taskNumber(b.front.id));
const sortedSessions = (s: StoryRecord): Session[] =>
  [...s.sessions].sort((a, b) => cmp(a.assignment.assigned_at, b.assignment.assigned_at) || cmp(a.id, b.id));
const sortedEvidence = (s: StoryRecord): Evidence[] => [...s.evidence].sort((a, b) => cmp(a.created_at, b.created_at) || cmp(a.id, b.id));

/** The Feature a story names, or null when it names none or one that does not exist (validation reports that). */
const featureOf = (state: FactoryState, s: StoryRecord): string | null =>
  s.front.feature !== undefined && state.features.some((f) => f.front.id === s.front.feature) ? s.front.feature : null;

function storySummary(state: FactoryState, s: StoryRecord, d: Derived, at: Date, prStates: PrStates): StorySummary {
  const id = s.front.id;
  const tokens = emptyTokens();
  const friction = emptyFriction();
  let active = 0;
  for (const sess of s.sessions) {
    addTokens(tokens, sessionTokens(sess));
    addFriction(friction, sess.friction);
    active += sess.active_seconds;
  }
  const ac_states = { none: 0, reported: 0, verified: 0 };
  for (const ac of s.front.acceptance) ac_states[d.acState(id, ac.id)]++;
  return {
    id,
    title: s.front.title,
    feature: featureOf(state, s),
    priority: s.front.priority,
    status: d.storyStatus(id),
    depends_on: s.front.depends_on,
    blocked_by_stories: d.blockedByStories(id),
    repos: s.front.repos,
    ac_states,
    open_questions: s.front.open_questions.length,
    definition_of_ready: d.definitionOfReady(id),
    tokens,
    session_count: s.sessions.length,
    active_seconds: active,
    friction,
    done_at: s.front.signoff?.at ?? null,
    last_activity: latest([
      ...s.sessions.map((x) => x.assignment.finished_at),
      ...s.evidence.map((e) => e.created_at),
      s.front.ready?.at,
      s.front.signoff?.at,
      s.front.cancelled?.at,
      ...s.tasks.map((t) => t.front.closed?.at),
    ]),
    tasks: sortedTasks(s).map((t) => taskSummary(s, t, d, at, prStates)),
  };
}

function discoveryTitle(id: string, body: string): string {
  for (const line of body.split("\n")) {
    const m = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (m?.[1]) return m[1];
  }
  return id;
}

function timeline(s: StoryRecord): TimelineEntry[] {
  const out: TimelineEntry[] = [{ at: `${s.front.created}T00:00:00Z`, kind: "created", text: `Story created by ${s.front.author}` }];
  if (s.front.ready) out.push({ at: s.front.ready.at, kind: "ready", text: `Marked ready by ${s.front.ready.by}` });
  for (const sess of sortedSessions(s)) {
    const agent = sess.model ? `agent ${sess.model}` : "no agent model";
    out.push({ at: sess.assignment.assigned_at, kind: "session_assigned", text: `${sess.task} assigned to ${sess.driver} (${agent})` });
    out.push({
      at: sess.assignment.finished_at,
      kind: "session_finished",
      text: `${sess.task} session ${sess.id} finished by ${sess.driver} (${agent}): ${sess.outcome}`,
    });
  }
  for (const e of sortedEvidence(s)) {
    const who = e.produced_by.type === "agent" ? "the agent" : e.produced_by.type === "ci" ? "CI" : (e.produced_by.who ?? "a human");
    out.push({ at: e.created_at, kind: "evidence", text: `Evidence for ${e.ac} from ${who} (${e.produced_by.type}): ${e.statement}` });
  }
  for (const t of sortedTasks(s)) {
    const c = t.front.closed;
    if (c) out.push({ at: c.at, kind: "task_closed", text: `${t.front.id} closed as ${c.outcome} by ${c.by}` });
  }
  if (s.front.signoff) out.push({ at: s.front.signoff.at, kind: "signoff", text: `Signed off by ${s.front.signoff.by}` });
  if (s.front.cancelled) out.push({ at: s.front.cancelled.at, kind: "cancelled", text: `Cancelled by ${s.front.cancelled.by}` });
  return out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

function storyExport(state: FactoryState, s: StoryRecord, d: Derived, at: Date, prStates: PrStates): StoryExport {
  const id = s.front.id;
  const discovery: StoryExport["discovery"] = [];
  for (const did of s.front.discovery) {
    const rec = state.discovery.find((r) => r.front.id === did);
    if (rec) discovery.push({ id: did, title: discoveryTitle(did, rec.body), date: rec.front.date, kind: rec.front.kind });
  }
  const sessions: ExportSession[] = sortedSessions(s).map((record) => {
    const rating = s.ratings.filter((r) => r.session === record.id).sort((a, b) => cmp(a.at, b.at)).at(-1);
    return {
      record,
      plan_text: s.plans[record.id] ?? null,
      human_rating: rating?.human_rating ?? null,
      human_note: rating?.human_note ?? null,
    };
  });
  const evidence = sortedEvidence(s);
  return {
    schema_version: EXPORT_SCHEMA_VERSION,
    generated_at: iso(at),
    id,
    title: s.front.title,
    feature: featureOf(state, s),
    author: s.front.author,
    created: s.front.created,
    priority: s.front.priority,
    status: d.storyStatus(id),
    depends_on: s.front.depends_on,
    blocked_by_stories: d.blockedByStories(id),
    repos: s.front.repos,
    discovery,
    body: s.body,
    open_questions: s.front.open_questions,
    ready: s.front.ready,
    signoff: s.front.signoff,
    cancelled: s.front.cancelled,
    definition_of_ready: d.definitionOfReady(id),
    definition_of_done: d.definitionOfDone(id),
    acceptance: s.front.acceptance.map((criterion) => ({
      criterion,
      state: d.acState(id, criterion.id),
      evidence: evidence.filter((e) => e.ac === criterion.id),
    })),
    tasks: sortedTasks(s).map((t) => ({ summary: taskSummary(s, t, d, at, prStates), body: t.body, closed: t.front.closed })),
    sessions,
    timeline: timeline(s),
  };
}

function metrics(state: FactoryState, stories: StoryRecord[], d: Derived, at: Date): Metrics {
  const byModel = new Map<string, ModelUsage>();
  const byDriver = new Map<string, number>();
  const byOutcome: Record<string, number> = {};
  const tokensByStory: Metrics["tokens_by_story"] = [];
  const sessionRows: Metrics["sessions"] = [];
  const readyToDone: Metrics["ready_to_done_seconds"] = [];
  const unverified: string[] = [];
  for (const s of stories) {
    let storyTotal = 0;
    for (const sess of s.sessions) {
      const total = sessionTokens(sess).total;
      storyTotal += total;
      byDriver.set(sess.driver, (byDriver.get(sess.driver) ?? 0) + total);
      byOutcome[sess.outcome] = (byOutcome[sess.outcome] ?? 0) + 1;
      sessionRows.push({
        session: sess.id,
        story: s.front.id,
        task: sess.task,
        driver: sess.driver,
        model: sess.model,
        outcome: sess.outcome,
        ended_at: sess.ended_at,
        active_seconds: sess.active_seconds,
        tokens: total,
        friction: sess.friction,
      });
      for (const m of sess.models) {
        const cur = byModel.get(m.model) ?? { model: m.model, requests: 0, input: 0, output: 0, cache_read: 0, cache_write: 0, reasoning: 0 };
        cur.requests += m.requests;
        cur.input += m.input;
        cur.output += m.output;
        cur.cache_read += m.cache_read;
        cur.cache_write += m.cache_write;
        cur.reasoning += m.reasoning;
        byModel.set(m.model, cur);
      }
    }
    tokensByStory.push({ story: s.front.id, total: storyTotal });
    if (s.front.ready && s.front.signoff) {
      const seconds = Math.max(0, Math.floor((Date.parse(s.front.signoff.at) - Date.parse(s.front.ready.at)) / 1000));
      readyToDone.push({ story: s.front.id, seconds });
    }
    if (s.front.acceptance.some((ac) => d.acState(s.front.id, ac.id) === "reported")) unverified.push(s.front.id);
  }
  sessionRows.sort((a, b) => cmp(a.ended_at ?? "", b.ended_at ?? "") || cmp(a.session, b.session));
  return {
    tokens_by_model: [...byModel.values()].sort((a, b) => cmp(a.model, b.model)),
    tokens_by_story: tokensByStory,
    tokens_by_driver: [...byDriver].map(([driver, total]) => ({ driver, total })).sort((a, b) => cmp(a.driver, b.driver)),
    ready_to_done_seconds: readyToDone,
    sessions_by_outcome: byOutcome,
    sessions: sessionRows,
    stories_with_unverified_acs: unverified,
    inactive_assignments: state.assignments.filter((a) => a.payload.task !== PLANNING_TASK && exportAssignment(a, at).inactive).length,
  };
}

export function buildExport(state: FactoryState, opts: { at: Date; prStates?: PrStates }): ExportBundle {
  const { at } = opts;
  const prStates = opts.prStates ?? {};
  const d = derive(state, at);
  const generated_at = iso(at);
  const ordered = [...d.stories].sort((a, b) => a.front.priority - b.front.priority || cmp(a.front.id, b.front.id));

  const project: ProjectExport = {
    schema_version: EXPORT_SCHEMA_VERSION,
    generated_at,
    factory_commit: state.commit,
    project: { name: state.config.project, repos: state.config.repos.map((r) => r.name), areas: state.config.areas },
    features: state.features
      .filter((f, i) => state.features.findIndex((x) => x.front.id === f.front.id) === i)
      .map((f) => ({ id: f.front.id, title: f.front.title, target_date: f.front.target_date }))
      .sort((a, b) => (a.target_date === null ? 1 : 0) - (b.target_date === null ? 1 : 0) || cmp(a.target_date ?? "", b.target_date ?? "") || cmp(a.title, b.title) || cmp(a.id, b.id)),
    stories: ordered.map((s) => storySummary(state, s, d, at, prStates)),
    assignments: [...state.assignments]
      .sort((a, b) => cmp(a.payload.story, b.payload.story) || cmp(a.payload.task, b.payload.task))
      .map((a) => exportAssignment(a, at)),
    activity: state.activity,
    metrics: metrics(state, ordered, d, at),
    problems: validateState(state),
  };

  const stories: Record<string, StoryExport> = {};
  for (const s of ordered) stories[s.front.id] = storyExport(state, s, d, at, prStates);

  const citing = new Map<string, string[]>();
  for (const s of ordered) for (const did of new Set(s.front.discovery)) citing.set(did, [...(citing.get(did) ?? []), s.front.id].sort(cmp));
  const discovery: DiscoveryExport = {
    schema_version: EXPORT_SCHEMA_VERSION,
    generated_at,
    records: state.discovery
      .filter((r, i) => state.discovery.findIndex((x) => x.front.id === r.front.id) === i)
      .sort((a, b) => cmp(a.front.date, b.front.date) || cmp(a.front.id, b.front.id))
      .map((r) => ({
        id: r.front.id,
        title: discoveryTitle(r.front.id, r.body),
        date: r.front.date,
        kind: r.front.kind,
        author: r.front.author,
        stakeholders: r.front.stakeholders,
        body: r.body,
        stories: citing.get(r.front.id) ?? [],
      })),
  };
  return { project, stories, discovery };
}

const json = (v: unknown): string => `${JSON.stringify(v, null, 2)}\n`;

export function exportFiles(bundle: ExportBundle): Record<string, string> {
  const files: Record<string, string> = { "project.json": json(bundle.project) };
  for (const id of Object.keys(bundle.stories).sort(cmp)) files[`stories/${id}.json`] = json(bundle.stories[id]);
  files["discovery.json"] = json(bundle.discovery);
  return files;
}

export async function writeExport(bundle: ExportBundle, outDir: string): Promise<void> {
  for (const [rel, text] of Object.entries(exportFiles(bundle))) {
    const path = join(outDir, rel);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }
}

export async function loadPrStates(): Promise<PrStates> {
  const file = process.env.PF_PR_STATES_FILE;
  if (!file) return {};
  const raw: unknown = JSON.parse(await readFile(file, "utf8"));
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error(`${file}: expected an object keyed by pull request URL`);
  const out: PrStates = {};
  for (const [url, v] of Object.entries(raw)) {
    const rec = v as { state?: unknown; merged_sha?: unknown } | null;
    if (!rec || typeof rec.state !== "string" || !PR_STATES.includes(rec.state)) throw new Error(`${file}: ${url} has an invalid state`);
    if (rec.merged_sha !== null && rec.merged_sha !== undefined && typeof rec.merged_sha !== "string") throw new Error(`${file}: ${url} has an invalid merged_sha`);
    out[url] = { state: rec.state as PrState, merged_sha: rec.merged_sha ?? null };
  }
  return out;
}
