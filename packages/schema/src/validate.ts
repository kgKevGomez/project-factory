import type { Static, TSchema } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import { DiscoveryExport, ProjectExport, StoryExport } from "./export.ts";
import {
  AssignmentPayload,
  CodeRepoLink,
  DiscoveryFront,
  Evidence,
  FeatureFront,
  FactoryConfig,
  Session,
  SessionRating,
  StoryFront,
  TaskFront,
  WorktreeBinding,
} from "./records.ts";

export type CheckResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

/** Validate `value` against a schema. Errors read as `/path: message`. */
export function check<S extends TSchema>(schema: S, value: unknown): CheckResult<Static<S>> {
  if (Value.Check(schema, value)) return { ok: true, value };
  const errors: string[] = [];
  for (const e of Value.Errors(schema, value)) {
    errors.push(`${e.path || "/"}: ${e.message}`);
    if (errors.length >= 20) break;
  }
  return { ok: false, errors };
}

/** Like `check`, but throws with the file or record name in the message. */
export function parse<S extends TSchema>(schema: S, value: unknown, what: string): Static<S> {
  const r = check(schema, value);
  if (r.ok) return r.value;
  throw new Error(`${what} is invalid:\n  ${r.errors.join("\n  ")}`);
}

/** Every schema by the file name it is emitted under in `packages/schema/json/`. */
export const jsonSchemas = {
  "factory-config": FactoryConfig,
  "code-repo-link": CodeRepoLink,
  discovery: DiscoveryFront,
  feature: FeatureFront,
  story: StoryFront,
  task: TaskFront,
  session: Session,
  "session-rating": SessionRating,
  evidence: Evidence,
  "assignment-payload": AssignmentPayload,
  "worktree-binding": WorktreeBinding,
  "export-project": ProjectExport,
  "export-story": StoryExport,
  "export-discovery": DiscoveryExport,
} as const;
