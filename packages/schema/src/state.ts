// A project factory loaded into memory. Produced by the store, consumed by derivation, validation and export.
import type { ActivityEntry, Problem } from "./export.ts";
import type {
  AssignmentPayload,
  DiscoveryFront,
  Evidence,
  FactoryConfig,
  FeatureFront,
  Session,
  SessionRating,
  StoryFront,
  TaskFront,
} from "./records.ts";

export interface DiscoveryRecord {
  front: DiscoveryFront;
  body: string;
}

export interface FeatureRecord {
  front: FeatureFront;
  /** Free text. */
  body: string;
}

export interface TaskRecord {
  front: TaskFront;
  /** Handoff notes. */
  body: string;
}

export interface StoryRecord {
  /** Directory name under stories/, e.g. `s-7f3a-export-invoices`. */
  dir: string;
  front: StoryFront;
  body: string;
  tasks: TaskRecord[];
  sessions: Session[];
  /** Plan markdown by session ID. */
  plans: Record<string, string>;
  ratings: SessionRating[];
  evidence: Evidence[];
}

/** An assignment read from a ref. */
export interface Assignment {
  ref: string;
  commit: string;
  payload: AssignmentPayload;
}

export interface FactoryState {
  config: FactoryConfig;
  discovery: DiscoveryRecord[];
  features: FeatureRecord[];
  stories: StoryRecord[];
  /** Live and inactive assignments, including planning assignments. Empty when loaded without the remote. */
  assignments: Assignment[];
  /** Commit of the main branch the state was read from. */
  commit: string;
  /** Most recent commits on the main branch, newest first, at most 200. */
  activity: ActivityEntry[];
  /** Files that could not be read or failed their schema. Such records are left out of the lists above. */
  problems: Problem[];
}
