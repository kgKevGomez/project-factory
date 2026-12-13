// Pull request states for `pf pr sync`: from PF_PR_STATES_FILE when set, else from the API of the git host each URL
// belongs to. The host is recognised from the URL; its token comes from the environment, else from git's credential
// helper, so whatever already lets git reach the host also lets pf read its pull requests.
import { type PrStates, loadPrStates } from "@pf/core";
import type { PrState } from "@pf/schema";
import { warn } from "../output.ts";

export interface PrLookup {
  state: PrState;
  merged_sha: string | null;
}

export interface Credential {
  username: string;
  password: string;
}

export interface LookupDeps {
  fetch: (url: string, init: { headers: Record<string, string> }) => Promise<Response>;
  env: Record<string, string | undefined>;
  gitCredential: (host: string) => Promise<Credential | null>;
}

interface Provider {
  name: string;
  /** Environment variables holding a token for `host`, in order of preference. */
  tokenVars(host: string): string[];
  /** The REST URL of the pull request, or null when `url` is not one of this provider's. */
  apiUrl(url: URL): string | null;
  headers(auth: { token: string; from: string } | { credential: Credential }): Record<string, string>;
  state(json: unknown): PrLookup | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function nonEmpty(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

const basic = (username: string, password: string) => `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;

/** github.com and GitHub Enterprise Server: https://<host>/<owner>/<repo>/pull/<n>. */
const github: Provider = {
  name: "GitHub",
  tokenVars: (host) => (host === "github.com" ? ["GH_TOKEN", "GITHUB_TOKEN"] : ["GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN"]),
  apiUrl(url) {
    const m = /^\/([^/]+)\/([^/]+)\/pull\/(\d+)(?:\/.*)?$/.exec(url.pathname);
    if (!m) return null;
    const api = url.host === "github.com" ? "https://api.github.com" : `${url.origin}/api/v3`;
    return `${api}/repos/${m[1]}/${m[2]}/pulls/${m[3]}`;
  },
  headers: (auth) => ({
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    authorization: "token" in auth ? `Bearer ${auth.token}` : `Bearer ${auth.credential.password}`,
  }),
  state(json) {
    const v = asRecord(json);
    if (!v) return null;
    if (v.merged === true || nonEmpty(v.merged_at)) return { state: "merged", merged_sha: nonEmpty(v.merge_commit_sha) };
    if (v.state === "closed") return { state: "closed", merged_sha: null };
    if (v.state === "open") return { state: v.draft === true ? "draft" : "open", merged_sha: null };
    return null;
  },
};

/**
 * Azure DevOps Services and Server: <origin>/<org>/<project>/_git/<repo>/pullrequest/<id> on dev.azure.com,
 * <origin>/<project>/_git/<repo>/pullrequest/<id> on <org>.visualstudio.com.
 */
const azureDevOps: Provider = {
  name: "Azure DevOps",
  tokenVars: () => ["AZURE_DEVOPS_EXT_PAT", "SYSTEM_ACCESSTOKEN"],
  apiUrl(url) {
    const m = /^(.*)\/_git\/([^/]+)\/pullrequest\/(\d+)\/?$/.exec(url.pathname);
    if (!m) return null;
    return `${url.origin}${m[1]}/_apis/git/repositories/${m[2]}/pullrequests/${m[3]}?api-version=7.1`;
  },
  headers(auth) {
    let authorization: string;
    if ("credential" in auth) authorization = basic(auth.credential.username, auth.credential.password);
    // A pipeline's System.AccessToken is a bearer token; a personal access token goes in basic auth with no user.
    else authorization = auth.from === "SYSTEM_ACCESSTOKEN" ? `Bearer ${auth.token}` : basic("", auth.token);
    return { accept: "application/json", authorization };
  },
  state(json) {
    const v = asRecord(json);
    if (!v) return null;
    switch (v.status) {
      case "completed":
        return { state: "merged", merged_sha: nonEmpty(asRecord(v.lastMergeCommit)?.commitId) };
      case "abandoned":
        return { state: "closed", merged_sha: null };
      case "active":
        return { state: v.isDraft === true ? "draft" : "open", merged_sha: null };
      default:
        return null;
    }
  },
};

const PROVIDERS = [github, azureDevOps];

/** What git's credential helper holds for https://<host>, without ever prompting. */
export async function gitCredential(host: string): Promise<Credential | null> {
  const env: Record<string, string | undefined> = { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" };
  delete env.GIT_ASKPASS;
  delete env.SSH_ASKPASS;
  const proc = Bun.spawn(["git", "-c", "core.askPass=", "credential", "fill"], {
    stdin: new Blob([`protocol=https\nhost=${host}\n\n`]),
    stdout: "pipe",
    stderr: "ignore",
    env,
  });
  const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
  if (code !== 0) return null;
  const fields = new Map(out.split("\n").map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)] as const));
  const password = fields.get("password");
  return password ? { username: fields.get("username") ?? "", password } : null;
}

const DEFAULT_DEPS: LookupDeps = { fetch: (url, init) => fetch(url, init), env: process.env, gitCredential };

/** Never asks a host when PF_PR_STATES_FILE is set. Pull requests whose state cannot be read are left out of the result. */
export async function lookupPrStates(urls: string[], deps: LookupDeps = DEFAULT_DEPS): Promise<PrStates> {
  if (deps.env.PF_PR_STATES_FILE) return loadPrStates();
  const auth = new Map<string, Promise<Record<string, string> | null>>();
  const headersFor = (provider: Provider, host: string) => {
    const key = `${provider.name} ${host}`;
    let found = auth.get(key);
    if (!found) {
      found = (async () => {
        for (const name of provider.tokenVars(host)) {
          const token = deps.env[name];
          if (token) return provider.headers({ token, from: name });
        }
        const credential = await deps.gitCredential(host);
        if (credential) return provider.headers({ credential });
        warn(`no token for ${host}: set ${provider.tokenVars(host).join(" or ")}, or store a credential for https://${host} in git.`);
        return null;
      })();
      auth.set(key, found);
    }
    return found;
  };

  const out: PrStates = {};
  for (const url of urls) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      warn(`${url} is not a URL.`);
      continue;
    }
    const match = PROVIDERS.map((provider) => ({ provider, api: provider.apiUrl(parsed) })).find((m) => m.api !== null);
    if (!match?.api) {
      warn(`${url} is not a GitHub or Azure DevOps pull request URL.`);
      continue;
    }
    const headers = await headersFor(match.provider, parsed.host);
    if (!headers) continue;
    const res = await deps.fetch(match.api, { headers }).catch((err: unknown) => err as Error);
    if (res instanceof Error) {
      warn(`${match.provider.name} could not be reached for ${url}: ${res.message}`);
      continue;
    }
    if (!res.ok) {
      warn(`${match.provider.name} answered ${res.status} for ${url}.`);
      continue;
    }
    const found = match.provider.state(await res.json().catch(() => null));
    if (found) out[url] = found;
    else warn(`${match.provider.name} gave no usable state for ${url}.`);
  }
  return out;
}
