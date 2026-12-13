import { describe, expect, test } from "bun:test";
import { type Credential, type LookupDeps, lookupPrStates } from "./prstates.ts";

interface Call {
  url: string;
  authorization: string | undefined;
}

/** A host that answers each API URL in `responses` with its JSON and anything else with 404. */
function host(responses: Record<string, unknown>, opts: { env?: Record<string, string>; credential?: Credential | null } = {}) {
  const calls: Call[] = [];
  const credentialHosts: string[] = [];
  const deps: LookupDeps = {
    env: opts.env ?? {},
    gitCredential: async (h) => {
      credentialHosts.push(h);
      return opts.credential ?? null;
    },
    fetch: async (url, init) => {
      calls.push({ url, authorization: init.headers.authorization });
      return url in responses ? Response.json(responses[url]) : new Response("not found", { status: 404 });
    },
  };
  return { deps, calls, credentialHosts };
}

const GH = "https://api.github.com/repos/acme/api/pulls";

describe("GitHub", () => {
  test("maps merged (with its merge commit), draft, open and closed pull requests", async () => {
    const h = host(
      {
        [`${GH}/1`]: { state: "closed", merged: true, merged_at: "2026-12-09T10:00:00Z", merge_commit_sha: "4e7d8f4", draft: false },
        [`${GH}/2`]: { state: "open", draft: true, merged: false, merged_at: null, merge_commit_sha: "tentative" },
        [`${GH}/3`]: { state: "open", draft: false, merged: false, merged_at: null },
        [`${GH}/4`]: { state: "closed", merged: false, merged_at: null, merge_commit_sha: "never-landed" },
      },
      { env: { GITHUB_TOKEN: "t0k" } },
    );
    const urls = [1, 2, 3, 4].map((n) => `https://github.com/acme/api/pull/${n}`);
    expect(await lookupPrStates([...urls, "https://github.com/acme/api/pull/5/files"], h.deps)).toEqual({
      [urls[0]!]: { state: "merged", merged_sha: "4e7d8f4" },
      [urls[1]!]: { state: "draft", merged_sha: null },
      [urls[2]!]: { state: "open", merged_sha: null },
      [urls[3]!]: { state: "closed", merged_sha: null },
    });
    expect(h.calls.map((c) => c.url)).toEqual([1, 2, 3, 4, 5].map((n) => `${GH}/${n}`));
    expect(new Set(h.calls.map((c) => c.authorization))).toEqual(new Set(["Bearer t0k"]));
    expect(h.credentialHosts).toEqual([]);
  });

  test("GH_TOKEN wins over GITHUB_TOKEN, and an Enterprise host uses its own API and token", async () => {
    const h = host(
      {
        [`${GH}/1`]: { state: "open", draft: false },
        "https://git.acme.com/api/v3/repos/acme/web/pulls/9": { state: "open", draft: false },
      },
      { env: { GH_TOKEN: "gh", GITHUB_TOKEN: "github", GH_ENTERPRISE_TOKEN: "ghe" } },
    );
    await lookupPrStates(["https://github.com/acme/api/pull/1", "https://git.acme.com/acme/web/pull/9"], h.deps);
    expect(h.calls.map((c) => c.authorization)).toEqual(["Bearer gh", "Bearer ghe"]);
  });

  test("falls back to git's credential once per host; with none, the pull requests are left out", async () => {
    const withCredential = host({ [`${GH}/1`]: { state: "open" }, [`${GH}/2`]: { state: "open" } }, { credential: { username: "kevin", password: "from-git" } });
    const urls = ["https://github.com/acme/api/pull/1", "https://github.com/acme/api/pull/2"];
    expect(Object.keys(await lookupPrStates(urls, withCredential.deps))).toEqual(urls);
    expect(withCredential.credentialHosts).toEqual(["github.com"]);
    expect(withCredential.calls.map((c) => c.authorization)).toEqual(["Bearer from-git", "Bearer from-git"]);

    const without = host({ [`${GH}/1`]: { state: "open" } });
    expect(await lookupPrStates(urls, without.deps)).toEqual({});
    expect(without.calls).toEqual([]);
  });
});

describe("Azure DevOps", () => {
  const API = "https://dev.azure.com/acme/Billing%20App/_apis/git/repositories/api/pullrequests";

  test("maps completed (with its merge commit), abandoned, draft and active pull requests", async () => {
    const h = host(
      {
        [`${API}/11?api-version=7.1`]: { status: "completed", isDraft: false, lastMergeCommit: { commitId: "9f1c2ab" } },
        [`${API}/12?api-version=7.1`]: { status: "abandoned", isDraft: false, lastMergeCommit: { commitId: "unused" } },
        [`${API}/13?api-version=7.1`]: { status: "active", isDraft: true },
        [`${API}/14?api-version=7.1`]: { status: "active", isDraft: false },
      },
      { env: { AZURE_DEVOPS_EXT_PAT: "pat" } },
    );
    const urls = [11, 12, 13, 14].map((n) => `https://dev.azure.com/acme/Billing%20App/_git/api/pullrequest/${n}`);
    expect(await lookupPrStates(urls, h.deps)).toEqual({
      [urls[0]!]: { state: "merged", merged_sha: "9f1c2ab" },
      [urls[1]!]: { state: "closed", merged_sha: null },
      [urls[2]!]: { state: "draft", merged_sha: null },
      [urls[3]!]: { state: "open", merged_sha: null },
    });
    expect(new Set(h.calls.map((c) => c.authorization))).toEqual(new Set([`Basic ${btoa(":pat")}`]));
  });

  test("reads visualstudio.com URLs, a pipeline's access token, and git's credential", async () => {
    const api = "https://acme.visualstudio.com/Billing/_apis/git/repositories/web/pullrequests/7?api-version=7.1";
    const url = "https://acme.visualstudio.com/Billing/_git/web/pullrequest/7";
    const pipeline = host({ [api]: { status: "active", isDraft: false } }, { env: { SYSTEM_ACCESSTOKEN: "job" } });
    expect(await lookupPrStates([url], pipeline.deps)).toEqual({ [url]: { state: "open", merged_sha: null } });
    expect(pipeline.calls).toEqual([{ url: api, authorization: "Bearer job" }]);

    const git = host({ [api]: { status: "active", isDraft: false } }, { credential: { username: "kevin", password: "oauth" } });
    await lookupPrStates([url], git.deps);
    expect(git.credentialHosts).toEqual(["acme.visualstudio.com"]);
    expect(git.calls[0]?.authorization).toBe(`Basic ${btoa("kevin:oauth")}`);
  });
});

test("URLs of no known host, and pull requests the host does not find, are left out", async () => {
  const h = host({}, { env: { GITHUB_TOKEN: "t" } });
  expect(await lookupPrStates(["https://gitlab.com/acme/api/-/merge_requests/3", "not a url", "https://github.com/acme/api/pull/404"], h.deps)).toEqual({});
  expect(h.calls.map((c) => c.url)).toEqual([`${GH}/404`]);
});
