import { EXPIRY_GRACE_MS, PLANNING_TASK } from "@pf/schema";
import type {
  AcState,
  Assignment,
  Check,
  FactoryState,
  Overlap,
  StoryRecord,
  StoryStatus,
  TaskRecord,
  TaskStatus,
} from "@pf/schema";

export interface ReadyTask {
  story: StoryRecord;
  task: TaskRecord;
  overlaps: Overlap[];
}

export interface Derived {
  /** The records derivation works on: the first story per ID, each with the first task per task ID. */
  readonly stories: StoryRecord[];
  storyStatus(storyId: string): StoryStatus;
  blockedByStories(storyId: string): string[];
  taskStatus(storyId: string, taskId: string): TaskStatus;
  assignmentFor(storyId: string, taskId: string): Assignment | undefined;
  overlapsFor(storyId: string, taskId: string): Overlap[];
  isReadyToStart(storyId: string, taskId: string): boolean;
  readyToStart(): ReadyTask[];
  acState(storyId: string, acId: string): AcState;
  definitionOfReady(storyId: string): Check[];
  definitionOfDone(storyId: string): Check[];
}

const taskNumber = (id: string): number => Number.parseInt(id.slice(1), 10);
const CLOSEISH: ReadonlySet<TaskStatus> = new Set<TaskStatus>(["done", "dropped", "in_review"]);

export function derive(state: FactoryState, at: Date): Derived {
  const stories = new Map<string, StoryRecord>();
  for (const s of state.stories) {
    if (stories.has(s.front.id)) continue;
    const seen = new Set<string>();
    const tasks = s.tasks.filter((t) => !seen.has(t.front.id) && !!seen.add(t.front.id));
    stories.set(s.front.id, tasks.length === s.tasks.length ? s : { ...s, tasks });
  }
  const assignments = new Map<string, Assignment>();
  for (const a of state.assignments) {
    if (a.payload.task === PLANNING_TASK) continue;
    const key = `${a.payload.story}/${a.payload.task}`;
    if (!assignments.has(key)) assignments.set(key, a);
  }

  const story = (id: string): StoryRecord => {
    const s = stories.get(id);
    if (!s) throw new Error(`Unknown story ${id}`);
    return s;
  };
  const task = (storyId: string, taskId: string): TaskRecord => {
    const t = story(storyId).tasks.find((x) => x.front.id === taskId);
    if (!t) throw new Error(`Unknown task ${taskId} in story ${storyId}`);
    return t;
  };

  const statusMemo = new Map<string, StoryStatus>();
  const visiting = new Set<string>();
  const taskMemo = new Map<string, TaskStatus>();
  const blockedByMemo = new Map<string, string[]>();
  const overlapMemo = new Map<string, Overlap[]>();

  const storyStatus = (id: string): StoryStatus => {
    const known = statusMemo.get(id);
    if (known) return known;
    const s = story(id);
    visiting.add(id);
    let status: StoryStatus;
    if (s.front.cancelled) status = "cancelled";
    else if (s.front.signoff) status = "done";
    else if (!s.front.ready) status = "draft";
    else if (dependencyBlocked(s)) status = "blocked";
    else {
      const statuses = s.tasks.map((t) => taskStatus(id, t.front.id));
      if (statuses.some((x) => x === "assigned" || x === "inactive")) status = "in_progress";
      else if (statuses.length > 0 && statuses.every((x) => CLOSEISH.has(x))) status = "in_review";
      else if (statuses.some((x) => CLOSEISH.has(x))) status = "in_progress";
      else status = "ready";
    }
    visiting.delete(id);
    statusMemo.set(id, status);
    return status;
  };

  const depStatus = (depId: string): StoryStatus | null => {
    if (!stories.has(depId) || visiting.has(depId)) return null;
    return storyStatus(depId);
  };

  const dependencyBlocked = (s: StoryRecord): boolean => s.front.depends_on.some((d) => depStatus(d) !== "done");

  const blockedByStories = (id: string): string[] => {
    const known = blockedByMemo.get(id);
    if (known) return known;
    const s = story(id);
    const out = s.front.depends_on.filter((d) => depStatus(d) !== "done");
    blockedByMemo.set(id, out);
    return out;
  };

  const storyBlocked = (s: StoryRecord): boolean => {
    if (s.front.cancelled || s.front.signoff || !s.front.ready) return false;
    return dependencyBlocked(s);
  };

  const assignmentFor = (storyId: string, taskId: string): Assignment | undefined => assignments.get(`${storyId}/${taskId}`);

  const taskStatus = (storyId: string, taskId: string): TaskStatus => {
    const key = `${storyId}/${taskId}`;
    const known = taskMemo.get(key);
    if (known) return known;
    const s = story(storyId);
    const t = task(storyId, taskId);
    let status: TaskStatus;
    const a = assignments.get(key);
    if (t.front.closed) status = t.front.closed.outcome;
    else if (a) status = at.getTime() > Date.parse(a.payload.expires_at) + EXPIRY_GRACE_MS ? "inactive" : "assigned";
    else if (t.front.prs.some((p) => !p.merged_sha)) status = "in_review";
    else if (t.front.blocked_by.some((b) => !s.tasks.find((x) => x.front.id === b)?.front.closed) || storyBlocked(s)) status = "blocked";
    else status = "open";
    taskMemo.set(key, status);
    return status;
  };

  const overlapsFor = (storyId: string, taskId: string): Overlap[] => {
    const key = `${storyId}/${taskId}`;
    const known = overlapMemo.get(key);
    if (known) return known;
    const self = task(storyId, taskId).front;
    // A closed task changes nothing any more, so it cannot collide with work in progress.
    const areas = self.closed ? [] : self.impacted_areas;
    const out: Overlap[] = [];
    if (areas.length > 0) {
      for (const other of stories.values()) {
        for (const ot of other.tasks) {
          const otherKey = `${other.front.id}/${ot.front.id}`;
          if (otherKey === key) continue;
          const st = taskStatus(other.front.id, ot.front.id);
          if (st !== "assigned" && st !== "inactive") continue;
          const a = assignments.get(otherKey);
          if (!a) continue;
          for (const area of areas) {
            if (ot.front.impacted_areas.includes(area)) out.push({ area, with: otherKey, driver: a.payload.driver });
          }
        }
      }
    }
    overlapMemo.set(key, out);
    return out;
  };

  const isReadyToStart = (storyId: string, taskId: string): boolean => {
    if (taskStatus(storyId, taskId) !== "open") return false;
    const st = storyStatus(storyId);
    return st === "ready" || st === "in_progress" || st === "in_review";
  };

  let readyMemo: ReadyTask[] | undefined;
  const readyToStart = (): ReadyTask[] => {
    if (!readyMemo) {
      const ordered = [...stories.values()].sort((a, b) => a.front.priority - b.front.priority || (a.front.id < b.front.id ? -1 : a.front.id > b.front.id ? 1 : 0));
      const out: ReadyTask[] = [];
      for (const s of ordered) {
        const tasks = [...s.tasks].sort((a, b) => taskNumber(a.front.id) - taskNumber(b.front.id));
        for (const t of tasks) {
          if (isReadyToStart(s.front.id, t.front.id)) out.push({ story: s, task: t, overlaps: overlapsFor(s.front.id, t.front.id) });
        }
      }
      readyMemo = out;
    }
    return readyMemo;
  };

  const acState = (storyId: string, acId: string): AcState => {
    const items = story(storyId).evidence.filter((e) => e.ac === acId);
    if (items.some((e) => e.produced_by.type === "ci" || e.produced_by.type === "human")) return "verified";
    if (items.some((e) => e.produced_by.type === "agent")) return "reported";
    return "none";
  };

  const definitionOfReady = (storyId: string): Check[] => {
    const acs = story(storyId).front.acceptance;
    return [
      { label: "At least one acceptance criterion", passed: acs.length > 0 },
      { label: "Every acceptance criterion has a verify mode", passed: acs.every((a) => a.verify === "automated" || a.verify === "manual") },
    ];
  };

  const definitionOfDone = (storyId: string): Check[] => {
    const s = story(storyId);
    return [
      { label: "Every task is closed", passed: s.tasks.every((t) => t.front.closed !== null) },
      { label: "Every pull request is merged", passed: s.tasks.every((t) => t.front.prs.every((p) => !!p.merged_sha)) },
      {
        label: "Every acceptance criterion is verified after merge",
        passed: s.front.acceptance.every((ac) =>
          s.evidence.some((e) => e.ac === ac.id && e.stage === "post_merge" && (e.produced_by.type === "ci" || e.produced_by.type === "human")),
        ),
      },
      { label: "Signed off by a driver", passed: s.front.signoff !== null },
    ];
  };

  return { stories: [...stories.values()], storyStatus, blockedByStories, taskStatus, assignmentFor, overlapsFor, isReadyToStart, readyToStart, acState, definitionOfReady, definitionOfDone };
}
