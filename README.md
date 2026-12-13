# pf: project factory

`pf` tracks project work done by coding agents in a git repository, the project factory: stories, tasks, who is working on what, a record of every agent session, and evidence for each acceptance criterion. Agents on several machines coordinate through that repository. `pf serve` shows it all in a read-only web interface.

[SPEC.md](SPEC.md) is the full design.

## Install

macOS and Linux, arm64 and x64. You need the [GitHub CLI](https://cli.github.com), logged in (`gh auth login`) with access to this repository.

```sh
gh api repos/kgKevGomez/project-factory/contents/install.sh -H "Accept: application/vnd.github.raw" | sh
pf --version
```

This puts `pf` in `~/.local/bin`. Run the same line again to update. `PF_VERSION=v0.1.0` pins a release and `PF_BIN_DIR` picks another folder.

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
| `gh`, logged in | Pull request states in `pf pr sync` and the web interface. Without it they show as unknown |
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

4. GitHub settings, once:
   - On this toolkit repository: Settings → Actions → General → Access → "Accessible from repositories owned by the user". The project factory's `validate` workflow and the code repos' `pf verify` workflow install `pf` with this repository's action.
   - With `--ci`, in each code repo: an Actions secret `PF_FACTORY_TOKEN`, a token that can push to the project factory (a fine-grained token with Contents: read and write on that repository).

## Day to day

- Humans write discovery records and stories: `pf discovery new`, `pf story new`, `pf story ready`, then `pf story signoff` when it is done.
- Tell an agent "Work on task s-7f3a/t1." The `AGENTS.md` block makes it hand each bookkeeping step to the `pf` skill: `start`, `plan`, `pr`, `evidence`, `finish`.
- `pf serve` opens the web interface on localhost, updating live. `pf status` and `pf tasks --ready-to-start` show the same in the terminal.
- `pf pr sync` closes tasks whose pull requests have merged.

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
git tag v0.2.0 && git push origin v0.2.0
```

The release workflow builds the four binaries and attaches them and `install.sh` to a GitHub release. The workflows that `pf init` and `pf link --ci` write use the action at the tag of the `pf` version that wrote them, so tag every version you release.
