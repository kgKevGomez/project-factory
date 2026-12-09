import type { FactoryState, Problem, StoryRecord } from "@pf/schema";
import { git } from "../git.ts";

const err = (path: string, message: string): Problem => ({ path, message, severity: "error" });
const warn = (path: string, message: string): Problem => ({ path, message, severity: "warning" });

/** Strongly connected components that contain a cycle (more than one node, or a self-edge). */
function cycles(nodes: string[], edges: (n: string) => string[]): string[][] {
  const known = new Set(nodes);
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const out: string[][] = [];
  let counter = 0;
  const visit = (v: string): void => {
    index.set(v, counter);
    low.set(v, counter);
    counter++;
    stack.push(v);
    onStack.add(v);
    for (const w of edges(v)) {
      if (!known.has(w)) continue;
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v)!, index.get(w)!));
      }
    }
    if (low.get(v) === index.get(v)) {
      const comp: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      if (comp.length > 1 || edges(v).includes(v)) out.push(comp.sort());
    }
  };
  for (const n of nodes) if (!index.has(n)) visit(n);
  return out;
}

function storyProblems(s: StoryRecord, state: FactoryState, ctx: StateIndex, out: Problem[]): void {
  const storyPath = `stories/${s.dir}/story.md`;
  if (s.front.feature !== undefined && !ctx.features.has(s.front.feature)) {
    out.push(err(storyPath, `Unknown Feature ${s.front.feature}; run pf feature list to see the Features`));
  }
  for (const d of s.front.discovery) {
    if (!ctx.discovery.has(d)) out.push(err(storyPath, `Unknown discovery record ${d}`));
  }
  for (const d of s.front.depends_on) {
    if (!ctx.stories.has(d)) out.push(err(storyPath, `depends_on references unknown story ${d}`));
  }

  const acIds = new Set(s.front.acceptance.map((a) => a.id));
  const taskIds = new Set(s.tasks.map((t) => t.front.id));
  const areas = new Set(state.config.areas.map((a) => a.name));

  const seenTasks = new Set<string>();
  for (const t of s.tasks) {
    const path = `stories/${s.dir}/tasks/${t.front.id}.md`;
    if (seenTasks.has(t.front.id)) out.push(err(path, `Duplicate task ID ${t.front.id} in story ${s.front.id}`));
    seenTasks.add(t.front.id);
    for (const b of t.front.blocked_by) {
      if (!taskIds.has(b)) out.push(err(path, `blocked_by references unknown task ${b}`));
    }
    for (const c of t.front.covers) {
      if (!acIds.has(c)) out.push(err(path, `covers references unknown acceptance criterion ${c}`));
    }
    for (const a of t.front.impacted_areas) {
      if (!areas.has(a)) out.push(warn(path, `Impacted area ${a} is not listed in factory.yml`));
    }
  }
  for (const comp of cycles([...taskIds], (id) => s.tasks.find((t) => t.front.id === id)?.front.blocked_by ?? [])) {
    for (const id of comp) {
      out.push(err(`stories/${s.dir}/tasks/${id}.md`, `Task ${id} is in a blocked_by cycle: ${comp.join(", ")}`));
    }
  }

  for (const sess of s.sessions) {
    const path = `stories/${s.dir}/sessions/${sess.id}.json`;
    if (ctx.sessionIds.get(sess.id)! > 1) out.push(err(path, `Duplicate session ID ${sess.id}`));
    if (sess.story !== s.front.id) out.push(err(path, `Session is filed under story ${s.front.id} but names story ${sess.story}`));
    const owner = ctx.stories.get(sess.story) ?? s;
    if (!ctx.stories.has(sess.story)) out.push(err(path, `Session references unknown story ${sess.story}`));
    if (!owner.tasks.some((t) => t.front.id === sess.task)) out.push(err(path, `Session references unknown task ${sess.task}`));
  }

  for (const ev of s.evidence) {
    const path = `stories/${s.dir}/evidence/${ev.id}.json`;
    if (ctx.evidenceIds.get(ev.id)! > 1) out.push(err(path, `Duplicate evidence ID ${ev.id}`));
    if (ev.story !== s.front.id) out.push(err(path, `Evidence is filed under story ${s.front.id} but names story ${ev.story}`));
    const owner = ctx.stories.get(ev.story);
    if (!owner) out.push(err(path, `Evidence references unknown story ${ev.story}`));
    if (!(owner ?? s).front.acceptance.some((a) => a.id === ev.ac)) out.push(err(path, `Evidence references unknown acceptance criterion ${ev.ac}`));
    if (ev.confirms !== null && !ctx.evidenceIds.has(ev.confirms)) out.push(err(path, `Evidence confirms unknown evidence item ${ev.confirms}`));
  }
}

interface StateIndex {
  discovery: Set<string>;
  features: Set<string>;
  stories: Map<string, StoryRecord>;
  sessionIds: Map<string, number>;
  evidenceIds: Map<string, number>;
}

const bump = (m: Map<string, number>, k: string): void => void m.set(k, (m.get(k) ?? 0) + 1);

export function validateState(state: FactoryState): Problem[] {
  const out: Problem[] = [...state.problems];
  const ctx: StateIndex = { discovery: new Set(state.discovery.map((d) => d.front.id)), features: new Set(state.features.map((f) => f.front.id)), stories: new Map(), sessionIds: new Map(), evidenceIds: new Map() };
  const seenFeatures = new Set<string>();
  for (const f of state.features) {
    if (seenFeatures.has(f.front.id)) out.push(err(`features/${f.front.id}.md`, `Duplicate Feature ID ${f.front.id}`));
    seenFeatures.add(f.front.id);
  }
  for (const s of state.stories) {
    if (ctx.stories.has(s.front.id)) out.push(err(`stories/${s.dir}/story.md`, `Duplicate story ID ${s.front.id}`));
    else ctx.stories.set(s.front.id, s);
    for (const x of s.sessions) bump(ctx.sessionIds, x.id);
    for (const e of s.evidence) bump(ctx.evidenceIds, e.id);
  }
  for (const s of state.stories) storyProblems(s, state, ctx, out);

  const ids = [...ctx.stories.keys()];
  for (const comp of cycles(ids, (id) => ctx.stories.get(id)?.front.depends_on ?? [])) {
    for (const id of comp) {
      out.push(err(`stories/${ctx.stories.get(id)!.dir}/story.md`, `Story ${id} is in a depends_on cycle: ${comp.join(", ")}`));
    }
  }
  return out;
}

const SESSION_FILE = /^stories\/[^/]+\/sessions\/[^/]+\.json$/;
const EVIDENCE_FILE = /^stories\/[^/]+\/evidence\/[^/]+\.json$/;
const isWriteOnce = (p: string): boolean => (SESSION_FILE.test(p) && !p.endsWith(".rating.json")) || EVIDENCE_FILE.test(p);

export async function checkWriteOnce(dir: string): Promise<Problem[]> {
  const log = await git(["-c", "core.quotepath=off", "log", "--reverse", "--topo-order", "--no-renames", "--name-status", "--format=commit %H"], {
    cwd: dir,
    allowFail: true,
  });
  if (log.code !== 0) return [];
  const added = new Set<string>();
  const reported = new Set<string>();
  const out: Problem[] = [];
  let commit = "";
  for (const line of log.stdout.split("\n")) {
    if (line.startsWith("commit ")) {
      commit = line.slice(7).slice(0, 12);
      continue;
    }
    const tab = line.indexOf("\t");
    if (tab < 0) continue;
    const status = line.slice(0, tab);
    const path = line.slice(tab + 1);
    if (!isWriteOnce(path)) continue;
    if (status === "A") {
      added.add(path);
    } else if ((status === "M" || status === "D" || status === "T") && added.has(path) && !reported.has(`${path}@${commit}`)) {
      reported.add(`${path}@${commit}`);
      const what = status === "D" ? "deleted" : "modified";
      out.push(err(path, `Write-once record was ${what} in commit ${commit} after the commit that added it`));
    }
  }
  return out;
}
