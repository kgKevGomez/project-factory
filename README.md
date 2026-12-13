# pf: project factory

`pf` tracks project work done by coding agents in a git repository, the project factory: stories, tasks, who is working on what, a record of every agent session, and evidence for each acceptance criterion. Agents on several machines coordinate through that repository. `pf serve` shows it all in a read-only web interface.

[SPEC.md](SPEC.md) is the full design.

## Install

macOS and Linux, arm64 and x64, with Node 18 or newer:

```sh
npm install --global @kgkevgomez/pf
pf --version
```

Update with `npm update --global @kgkevgomez/pf`. The package installs a prebuilt binary for your platform; Bun is not needed.

From source instead: [Bun](https://bun.sh) at the version in `.bun-version`, then

```sh
git clone https://github.com/kgKevGomez/project-factory.git && cd project-factory
bun install --frozen-lockfile
bun run build:bin
cp dist/pf ~/.local/bin/pf
```

## Each machine

| What | Why |
|---|---|
| `pf` on the PATH | Agents run it through the `pf` skill |
| `git config user.email` | Your driver identity (or set `PF_DRIVER`) |
| git access to the project factory remote, with push to `main` and to `refs/assignments/*` | Every `pf` write is a push. Do not protect the project factory's `main` branch with required pull requests |
| A token for the git host, for `pf pr sync` | See below. Without one, `pr sync` warns and records nothing |
| Start agents with their working directory in the code repo or worktree | `pf finish` finds the session transcript by working directory (Claude Code, omp, Codex CLI; Copilot only via `pf session import`) |

`pf doctor`, run in a linked code repo, checks the version, git, your identity and the project factory remote.

## Set up a project

1. Create an empty private repository for the project factory, then:

   ```sh
   pf init billing-factory --project billing --remote git@github.com:acme/billing-factory.git
   ```

2. In `billing-factory/factory.yml`, list the code repos and the areas of the system tasks can touch, and push:

   ```yaml
   repos:
     - { name: api, url: https://github.com/acme/api }
   areas:
     - { name: database-schema, paths: [db/migrations/**] }
     - { name: invoices-api }
   ```

3. In each code repo, link it and commit the result:

   ```sh
   pf link --repo api --factory git@github.com:acme/billing-factory.git --claude-skill --ci
   ```

   This writes `.pf.yml`, a block in `AGENTS.md`, and the `pf` skill in `.agents/skills/pf`. `--claude-skill` links the skill into `.claude/skills` for Claude Code. `--ci` adds the post-merge verification workflow.

4. With `--ci`, in each code repo: an Actions secret `PF_FACTORY_TOKEN`, a token that can push to the project factory (a fine-grained token with Contents: read and write on that repository). The workflows `pf init` and `pf link --ci` write install `pf` from npm at the version that wrote them.

## Day to day

- Humans write discovery records and stories: `pf discovery new`, `pf story new`, `pf story ready`, then `pf story signoff` when it is done.
- Tell an agent "Work on task s-7f3a/t1." The `AGENTS.md` block makes it hand each bookkeeping step to the `pf` skill: `start`, `plan`, `pr`, `evidence`, `finish`.
- `pf serve` opens the web interface on localhost, updating live. `pf status` and `pf tasks --ready-to-start` show the same in the terminal.
- `pf pr sync` records merged pull requests and closes the tasks they finish.

## Pull request hosts

`pf pr sync` reads each pull request from its host's API. The host is recognised from the URL:

| Host | Pull request URL | Token, first found |
|---|---|---|
| GitHub | `https://github.com/<owner>/<repo>/pull/<n>` | `GH_TOKEN`, `GITHUB_TOKEN`, git's credential for `https://github.com` |
| GitHub Enterprise Server | `https://<host>/<owner>/<repo>/pull/<n>` | `GH_ENTERPRISE_TOKEN`, `GITHUB_ENTERPRISE_TOKEN`, git's credential for the host |
| Azure DevOps | `https://dev.azure.com/<org>/<project>/_git/<repo>/pullrequest/<id>`, or on `<org>.visualstudio.com` | `AZURE_DEVOPS_EXT_PAT`, `SYSTEM_ACCESSTOKEN` (pipelines), git's credential for the host |

Git's credential is whatever your credential helper holds for HTTPS (macOS keychain, Git Credential Manager, `gh auth setup-git`, ...); `pf` never prompts for one. If you clone over SSH only, set the token variable.

Every command takes `--json` and `--help`.

## Develop

| Command | What it does |
|---|---|
| `bun run typecheck` | Type-check every package |
| `bun test` | Unit and integration tests |
| `bun run e2e` | Three drivers take a story from creation to sign-off through the CLI |
| `bun run test:web` | Check every view in Chromium; first `PLAYWRIGHT_BROWSERS_PATH=0 bunx playwright install chromium` |
| `bun run demo` | A sample project factory in a temp directory, in the web interface |
| `bun run build:bin` | `dist/pf` for this machine |

## Release

Set `version` in `package.json`, commit, then tag and push:

```sh
git tag v0.3.0 && git push origin v0.3.0
```

The release workflow builds the four binaries, publishes the npm packages (`@kgkevgomez/pf` and one `@kgkevgomez/pf-<os>-<arch>` per platform), and attaches the binaries to a GitHub release. It publishes with npm trusted publishing (OIDC), so there is no npm token and every version carries provenance. Each package on npmjs.com trusts `release.yml` of this repository; a new package, for a new platform, has to be published once by hand and then trusted with `npm trust github <package> --file release.yml --repo kgKevGomez/project-factory --allow-publish`. The workflows that `pf init` and `pf link --ci` write install the `pf` version that wrote them, so publish every version you tag.
