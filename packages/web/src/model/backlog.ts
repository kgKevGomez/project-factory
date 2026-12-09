import type { StorySummary } from "@pf/schema";
import { startPrompt } from "./attention.ts";
import { byPriority, type BacklogStatus } from "./filters.ts";

export interface BacklogRow {
  story: StorySummary;
  /** Labels of the Definition of Ready checks the story does not meet yet. */
  unmet: string[];
  /** The unfinished stories it waits on, directly or through another story, as steps in the order they have to finish. */
  ahead: StorySummary[][];
}

export type BacklogSections = Record<BacklogStatus, BacklogRow[]>;

/**
 * The unfinished stories ahead of `story`, as steps, first to finish first: step one is the work nothing holds back,
 * each later step waits on an earlier one, and the stories `story` waits on directly come no later than the last step.
 * Stories in one step do not wait on each other. A story reached along two paths is listed once.
 */
export function workAhead(story: StorySummary, byId: ReadonlyMap<string, StorySummary>): StorySummary[][] {
  const depth = new Map<string, number>();
  const walking = new Set<string>();
  // How many stories deep the longest chain under `id` is. `validate` rejects cycles; a story met again mid-walk counts as a leaf.
  const depthOf = (id: string): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    walking.add(id);
    let d = 0;
    for (const dep of byId.get(id)?.blocked_by_stories ?? []) {
      if (byId.has(dep) && !walking.has(dep)) d = Math.max(d, depthOf(dep) + 1);
    }
    walking.delete(id);
    depth.set(id, d);
    return d;
  };
  const steps: StorySummary[][] = Array.from({ length: depthOf(story.id) }, () => []);
  for (const [id, d] of depth) {
    if (id !== story.id) steps[d]?.push(byId.get(id) as StorySummary);
  }
  for (const step of steps) step.sort(byPriority);
  return steps;
}

const storiesAhead = (row: BacklogRow): number => row.ahead.reduce((n, step) => n + step.length, 0);

/**
 * The Backlog: `shown` in three sections, each ordered by how close a story is to being picked up.
 * - Drafts: fewest unmet Definition of Ready checks first.
 * - Blocked: fewest stories ahead first.
 * - Ready: by priority.
 * `all` is every story of the project, so that work ahead is found even when a filter hides it.
 */
export function backlogSections(shown: readonly StorySummary[], all: readonly StorySummary[]): BacklogSections {
  const byId = new Map(all.map((s) => [s.id, s]));
  const rows = (status: BacklogStatus): BacklogRow[] =>
    shown
      .filter((s) => s.status === status)
      .map((story) => ({ story, unmet: story.definition_of_ready.filter((c) => !c.passed).map((c) => c.label), ahead: workAhead(story, byId) }));
  return {
    draft: rows("draft").sort((a, b) => a.unmet.length - b.unmet.length || byPriority(a.story, b.story)),
    blocked: rows("blocked").sort((a, b) => storiesAhead(a) - storiesAhead(b) || byPriority(a.story, b.story)),
    ready: rows("ready").sort((a, b) => byPriority(a.story, b.story)),
  };
}

/**
 * What the driver tells an agent to pick a ready story up: its first task that is ready to start, or the story itself,
 * which gets its first task when it is started. Null when it has tasks and none can start.
 */
export function pickUpPrompt(story: Pick<StorySummary, "id" | "tasks">): string | null {
  if (story.tasks.length === 0) return `Work on story ${story.id}.`;
  const first = story.tasks.find((t) => t.ready_to_start);
  return first ? startPrompt(story.id, first.id) : null;
}
