import type { StoryExport } from "@pf/schema";

/** Repository web address derived from a GitHub pull request URL, e.g. `https://github.com/acme/api`. */
export function repoBaseUrl(prUrl: string): string | null {
  const m = /^(https:\/\/github\.com\/[^/]+\/[^/]+)\/pull\/\d+/.exec(prUrl);
  return m?.[1] ?? null;
}

/** Link to a commit of `repo`, found through the pull requests the story's tasks and sessions record for that repo. */
export function commitUrl(story: Pick<StoryExport, "tasks" | "sessions">, repo: string | null, sha: string): string | null {
  const candidates: string[] = [];
  for (const t of story.tasks) if (repo === null || t.summary.repo === repo) candidates.push(...t.summary.prs.map((p) => p.url));
  for (const s of story.sessions) if (repo === null || s.record.code.repo === repo) candidates.push(...s.record.code.prs);
  for (const url of candidates) {
    const base = repoBaseUrl(url);
    if (base) return `${base}/commit/${sha}`;
  }
  return null;
}

export function isUrl(text: string): boolean {
  return /^https?:\/\//.test(text);
}
