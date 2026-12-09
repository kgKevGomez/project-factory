import type { Friction } from "@pf/schema";

export type FrictionKind = keyof Friction;

/** The friction counters of a session, in the one order and with the one wording every view uses. */
export const FRICTION_KINDS: readonly { key: FrictionKind; label: string; short: string }[] = [
  { key: "human_turns", label: "Human turns", short: "Turns" },
  { key: "interruptions", label: "Interruptions", short: "Intr." },
  { key: "tool_errors", label: "Tool errors", short: "Errors" },
  { key: "permission_denials", label: "Permission denials", short: "Denied" },
  { key: "compactions", label: "Compactions", short: "Comp." },
  { key: "fail_loops", label: "Fail loops", short: "Loops" },
];

export function frictionLabel(kind: FrictionKind): string {
  return FRICTION_KINDS.find((k) => k.key === kind)?.label ?? kind;
}

export function frictionTotal(f: Friction): number {
  return f.human_turns + f.interruptions + f.tool_errors + f.permission_denials + f.compactions + f.fail_loops;
}

export function noFriction(): Friction {
  return { human_turns: 0, interruptions: 0, tool_errors: 0, permission_denials: 0, compactions: 0, fail_loops: 0 };
}

export function addFriction(a: Friction, b: Friction): Friction {
  const sum = noFriction();
  for (const { key } of FRICTION_KINDS) sum[key] = a[key] + b[key];
  return sum;
}

/** "9 human turns, 2 interruptions, ..." with the zero counters left out; "no friction" when all are zero. */
export function frictionSummary(f: Friction): string {
  const parts = FRICTION_KINDS.filter((k) => f[k.key] > 0).map((k) => `${f[k.key]} ${k.label.toLowerCase()}`);
  return parts.length > 0 ? parts.join(", ") : "no friction";
}
