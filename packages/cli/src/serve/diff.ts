// Which export files really changed between two builds.

/** Text of an export file with the volatile `generated_at` field removed, so a rebuild with no real change compares equal. */
function stable(text: string): string {
  try {
    const value: unknown = JSON.parse(text);
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      const { generated_at: _ignored, ...rest } = value as Record<string, unknown>;
      return JSON.stringify(rest);
    }
    return JSON.stringify(value);
  } catch {
    return text;
  }
}

/** Paths present in only one build, or whose text differs ignoring `generated_at`. Sorted. */
export function changedFiles(previous: Record<string, string>, next: Record<string, string>): string[] {
  const changed = new Set<string>();
  for (const [path, text] of Object.entries(next)) {
    const before = previous[path];
    if (before === undefined || stable(before) !== stable(text)) changed.add(path);
  }
  for (const path of Object.keys(previous)) if (!(path in next)) changed.add(path);
  return [...changed].sort();
}
