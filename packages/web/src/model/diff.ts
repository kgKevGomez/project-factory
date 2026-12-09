import type { ProjectExport, StoryExport } from "@pf/schema";

export interface ProjectChanges {
  stories: Set<string>;
  /** `<story>/<task>` */
  tasks: Set<string>;
  /** `<story>/<task>`, planning assignments use `_plan` as the task. */
  assignments: Set<string>;
}

export interface StoryChanges {
  tasks: Set<string>;
  acs: Set<string>;
  sessions: Set<string>;
}

export function emptyProjectChanges(): ProjectChanges {
  return { stories: new Set(), tasks: new Set(), assignments: new Set() };
}

export function isEmptyChanges(c: ProjectChanges): boolean {
  return c.stories.size === 0 && c.tasks.size === 0 && c.assignments.size === 0;
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  }
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  const rb = b as Record<string, unknown>;
  const ra = a as Record<string, unknown>;
  return ka.every((k) => k in rb && deepEqual(ra[k], rb[k]));
}

function without<T extends object, K extends keyof T>(o: T, key: K): Omit<T, K> {
  const { [key]: _omitted, ...rest } = o;
  return rest;
}

/** What changed between two project exports: new or modified stories, tasks and assignments. Nothing is reported without a previous export. */
export function diffProjects(prev: ProjectExport | null, next: ProjectExport): ProjectChanges {
  const out = emptyProjectChanges();
  if (!prev) return out;
  const prevStories = new Map(prev.stories.map((s) => [s.id, s]));
  for (const story of next.stories) {
    const old = prevStories.get(story.id);
    if (!old) {
      out.stories.add(story.id);
      for (const t of story.tasks) out.tasks.add(`${story.id}/${t.id}`);
      continue;
    }
    if (!deepEqual(without(old, "tasks"), without(story, "tasks"))) out.stories.add(story.id);
    const oldTasks = new Map(old.tasks.map((t) => [t.id, t]));
    for (const task of story.tasks) {
      const before = oldTasks.get(task.id);
      if (!before || !deepEqual(without(before, "assignment"), without(task, "assignment"))) out.tasks.add(`${story.id}/${task.id}`);
      if (!deepEqual(before?.assignment ?? null, task.assignment)) out.assignments.add(`${story.id}/${task.id}`);
    }
  }
  const prevAssignments = new Map(prev.assignments.map((a) => [`${a.story}/${a.task}`, a]));
  for (const a of next.assignments) {
    const key = `${a.story}/${a.task}`;
    if (!deepEqual(prevAssignments.get(key) ?? null, a)) out.assignments.add(key);
  }
  return out;
}

export function diffStories(prev: StoryExport | undefined, next: StoryExport): StoryChanges {
  const out: StoryChanges = { tasks: new Set(), acs: new Set(), sessions: new Set() };
  if (!prev) return out;
  const oldTasks = new Map(prev.tasks.map((t) => [t.summary.id, t]));
  for (const t of next.tasks) if (!deepEqual(oldTasks.get(t.summary.id), t)) out.tasks.add(t.summary.id);
  const oldAcs = new Map(prev.acceptance.map((a) => [a.criterion.id, a]));
  for (const a of next.acceptance) if (!deepEqual(oldAcs.get(a.criterion.id), a)) out.acs.add(a.criterion.id);
  const oldSessions = new Map(prev.sessions.map((s) => [s.record.id, s]));
  for (const s of next.sessions) if (!deepEqual(oldSessions.get(s.record.id), s)) out.sessions.add(s.record.id);
  return out;
}
