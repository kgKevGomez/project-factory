# Project factory: spec

Status: built, 2026-12-09. All four build steps of section 14 exist in this repo; section 16 says how to build, check and try it.
`pf` is the command-line tool.

## 1. Purpose

A git repository, the project factory, that a human dev team uses to track project work done by coding agents.
It holds discovery notes, user stories, tasks, a record of every agent session, and evidence that each acceptance criterion is met.
Agents on several machines coordinate through the same repository by taking assignments on tasks.
A read-only web interface shows the backlog, the dependencies, the tasks and the work in progress, from a static JSON export.

Out of scope: a server, a database, user accounts, a web UI that writes, storage of raw transcripts, and an orchestrator that launches agents.

## 2. Decisions taken

| Topic | Decision |
|---|---|
| Placement | The project factory is its own repository, separate from the code repositories. One per project, any number of code repos. |
| Coding tools | Sessions are captured from Claude Code, omp, Codex CLI and GitHub Copilot (assumed to mean the Copilot CLI, see 15). |
| Agent identity | An agent is identified by its model, always read from the transcript and never typed in, because the model can change during a session. The coding tool it ran in is used to read the transcript and is not stored. |
| Session data in git | A summary record per session plus a hash of the transcript. Raw transcripts stay on the developer's machine. |
| Concurrency | Several developers, each running agents locally, coordinating through the shared remote. |
| Writers | Agents never edit project factory files by hand. Every agent write goes through `pf`. Humans may edit discovery and story files directly. |
| Status | Never stored. Derived from records, assignments and pull requests each time it is shown or exported. |
| Git host | GitHub is assumed for CI. Pull request states are read from GitHub (including Enterprise Server) and Azure DevOps, through one adapter per host (section 11). |
| Language | TypeScript throughout. `pf` is bundled with Bun into one JavaScript file that runs on Node 22 or newer, published to npm. Bun is the development toolchain only. The web interface imports the export types from the same workspace. |
| Assignment lifetime | Two hours, renewed by every `pf` call from the assigned worktree. |
| Launching agents | Developers start agents by hand. `pf` never starts one. |
| Overlapping areas | When a task shares an impacted area with a task in progress, `pf` does not decide. The driver does. |
| Web interface | A static, read-only site, separate from the export. It holds no data of its own and reads the export from a configurable address. For now it runs only on the developer's machine, with `pf serve`. |

## 3. Two kinds of repository

- **Toolkit repo** (this one): the `pf` CLI, schemas, session capture, exporter, CI template, web interface.
- **Project factory** (one per project): created by `pf init`. Contains only data and one CI workflow.

Each code repo gets a small committed file, `.pf.yml`, that names its project factory:

```yaml
factory: git@github.com:acme/billing-factory.git
repo: api            # this repo's name in the project factory's factory.yml
```

`pf` keeps its own clone of the project factory under `~/.cache/pf/<name>/`, guarded by a file lock so that several local agents can share it.
Agents work in code repo worktrees and never see a project factory checkout.

## 4. Terms

| Term | Meaning | Written by |
|---|---|---|
| Project factory | The repository that holds everything below | |
| Discovery record | Notes from a stakeholder interview, workshop or research, with findings, decisions and questions | Humans |
| Feature | A named group of stories, with a title and an optional target date. Its state is derived from its stories | Humans |
| Story | A user story with acceptance criteria (AC) and links to discovery records | Humans |
| Task | A slice of a story that one agent can take. Every story has at least one. Names the ACs it covers, the code repo and its impacted areas | Whoever holds the story's planning assignment |
| Impacted areas | The parts of the system a task expects to change: named areas such as `infra`, `database-schema` or `invoices-screen`. Used to warn about tasks that would collide | With the task |
| Driver | The human who took the task and started the agent | |
| Agent | The model doing the work, for example `claude-sonnet-5-5` | |
| Assignment | The marker that a task is being worked on, by which driver and agent. It expires after two hours unless renewed | `pf` |
| Inactive | An assignment that expired without being renewed | |
| Take over | Starting a task whose assignment is inactive, replacing it. Needed when the agent crashed or the driver is gone, since otherwise the task stays taken | A driver, with `pf start --take-over` |
| Session | One agent run on one task: models, tokens, plan, skills, PRs, friction, session notes | `pf`, at finish |
| Friction | Counts of what went wrong in a session: aborted turns, tool errors, repeated failures | `pf`, from the transcript |
| Session notes | A short note the agent writes at finish on what slowed it down | Agent |
| Evidence | One item of proof for one AC, tied to a commit | Agents, CI, humans |
| Agent completion report | The evidence items an agent files itself for the ACs of its task. An AC with only these is reported, not verified | Agent |
| Verified evidence | Evidence from CI or a human | CI, humans |
| Definition of Ready | What a story must satisfy before agents may start on it | |
| Definition of Done | What a story must satisfy before it counts as finished | |
| Export | The project factory's data as JSON files, for the web interface | `pf export` |

## 5. Project factory layout

```
factory.yml                          # project name, code repos, areas, assignment lifetime
discovery/
  d-2026-12-01-billing-interview.md
features/
  f-invoice-export.md
stories/
  s-7f3a-export-invoices/
    story.md
    tasks/
      t1.md
      t2.md
    sessions/
      2026-12-09-00263458.json
      2026-12-09-00263458.plan.md
    evidence/
      ac-1-9c2e.json
      files/                         # small artifacts only, 500 KB cap per file
.github/workflows/
  validate.yml
```

Rules that keep concurrent writers from conflicting:

1. One file per record. No index or summary files are stored; they are derived.
2. Session and evidence files are written once and never edited.
3. A task file is edited only by the holder of that task's assignment. The task list of a story is changed only by the holder of the story's planning assignment.
4. Story IDs are `s-` plus four random hex digits, lengthened on collision. Task IDs are `t1`, `t2`, ... within a story, which is safe because of rule 3. Feature IDs are `f-` plus a slug of the title, chosen when the Feature is created, and `new` refuses an ID that exists.

## 6. Record formats

Markdown files carry YAML front matter. All records have a `schema` version field, omitted from the examples below.

### 6.1 Discovery record

```yaml
id: d-2026-12-01-billing-interview
date: 2026-12-01
kind: interview            # interview | workshop | research | decision
author: kevin@acme.com
stakeholders:
  - { name: Ana Ruiz, role: Finance lead }
```

Body sections: Findings, Decisions, Open questions. Which stories cite a record is derived.

### 6.2 Feature

`features/<id>.md`; the file name is the ID.

```yaml
id: f-invoice-export
title: Invoice export
target_date: 2026-12-31    # or null
author: kevin@acme.com
created: 2026-12-09
```

The body is free text. A Feature holds nothing else: which stories belong to it is the `feature` field on each story, and its state and progress are derived (section 7). A story belongs to at most one Feature. Stories can be reassigned or taken out of a Feature at any time.

### 6.3 Story

```yaml
id: s-7f3a
title: Export invoices as CSV
author: kevin@acme.com
created: 2026-12-09
priority: 2                # 0 highest
feature: f-invoice-export  # optional; leave it out when the story belongs to no Feature
discovery: [d-2026-12-01-billing-interview]
depends_on: [s-2b9c]       # stories that must be done first
repos: [api, web]
acceptance:
  - id: ac-1
    text: A finance user can download all invoices of a month as CSV
    verify: automated      # automated | manual
  - id: ac-2
    text: Amounts use the customer's currency and two decimals
    verify: automated
open_questions: []
ready:    { by: kevin@acme.com, at: 2026-12-09T10:02:00Z }   # stamped by `story ready`
signoff:  null                                               # stamped by `story signoff`
cancelled: null
```

Body sections: Context, Out of scope.

### 6.4 Task

```yaml
id: t1
title: CSV endpoint
covers: [ac-1, ac-2]
blocked_by: []             # task IDs in the same story
repo: api
impacted_areas: [invoices-api, database-schema]
prs:
  - { url: https://github.com/acme/api/pull/41, merged_sha: null }
closed: null               # { at, by, outcome: done | dropped }
```

The body holds handoff notes for whoever takes the task next. `merged_sha` is filled once by `pr sync`; open, draft and review states are not stored.

A task is closed in one of three ways. `finish --outcome completed` closes it as done when it has no PR waiting to merge. Otherwise it stays in review until `pr sync` sees every PR merged, and `pr sync` then closes it. `task close` and `task drop` close it by hand.

Impacted areas are names from the `areas` list in `factory.yml`. An area is any part of the system the team wants to name; it may carry path patterns but does not have to:

```yaml
areas:
  - { name: infra, description: Terraform and deployment }
  - { name: database-schema, paths: [db/migrations/**] }
  - { name: invoices-api }
  - { name: invoices-screen }
```

`task add` offers the existing names, and `validate` warns about a name that is not in the list, since a misspelt area would hide a collision.
`tasks --ready-to-start` marks a task that shares an area with a task in progress. `start` does not decide for itself: it stops, lists the overlapping tasks with their drivers, and puts the question to the driver.
- In a terminal, it asks a yes or no question.
- When an agent runs it, it exits with a distinct code and the list. The agent must ask the driver, and may run `start --accept-overlap` only after the driver agrees.

The decision is recorded in the assignment and in the session record: the areas, the other tasks, and the driver who accepted. `pf` cannot tell whether an agent really asked, so the record is what makes it visible afterwards.

### 6.5 Session

```json
{
  "id": "2026-12-09-00263458",
  "story": "s-7f3a",
  "task": "t1",
  "driver": "kevin@acme.com",
  "model": "claude-sonnet-5-5",
  "assignment": { "assigned_at": "2026-12-09T10:05:00Z", "finished_at": "2026-12-09T11:40:00Z", "took_over_from": null,
                  "accepted_overlaps": [ { "area": "database-schema", "with": "s-91d0/t1", "by": "kevin@acme.com" } ] },
  "started_at": "2026-12-09T10:06:10Z",
  "ended_at": "2026-12-09T11:38:02Z",
  "active_seconds": 3120,
  "outcome": "completed",
  "models": [
    { "model": "claude-sonnet-5-5", "requests": 126, "input": 412000, "output": 58000,
      "cache_read": 3900000, "cache_write": 310000, "reasoning": 21000 },
    { "model": "claude-opus-5-5", "requests": 3, "input": 9000, "output": 2100,
      "cache_read": 0, "cache_write": 0, "reasoning": 800 }
  ],
  "plan": "2026-12-09-00263458.plan.md",
  "skills": ["shopify"],
  "tools": { "bash": 41, "edit": 17, "read": 63 },
  "subagents": 2,
  "code": { "repo": "api", "branch": "s-7f3a/t1", "base": "9f1c2ab", "commits": ["4e7d8f4"], "prs": ["https://github.com/acme/api/pull/41"] },
  "friction": {
    "human_turns": 9,
    "interruptions": 2,
    "tool_errors": 7,
    "permission_denials": 1,
    "compactions": 1,
    "fail_loops": 2
  },
  "session_notes": "Fixture data lacked multi-currency invoices; built them by hand.",
  "missing_report_acs": [],
  "transcript": { "id": "00263458-a18a-4f23-86ee-ae276e32dc31", "sha256": "…", "bytes": 1843200 }
}
```

- `models` lists every model the transcript shows, with its usage, so a change of model during the session is kept. `model` is the agent shown in summaries: the one that made the most requests. Where a session used more than one, the web interface shows them all.
- `outcome`: `completed`, `handed_off`, `abandoned` or `failed`.
- Usage is recorded as token counts only. Cost in money is not recorded. `input` is uncached input, `cache_read` and `cache_write` are counted separately, `output` is all output, and `reasoning` is the part of `output` spent on reasoning. A session's total is `input + output + cache_read + cache_write`.
- `missing_report_acs` lists the ACs the task covers for which the agent filed no evidence.
- A finish with no agent transcript (a human did the work) still writes a record, with `model: null` and no usage.

Friction fields in the first version are those that can be counted without judgment:

| Field | Definition |
|---|---|
| `human_turns` | Human messages after the first prompt |
| `interruptions` | Agent turns the human aborted |
| `tool_errors` | Tool calls that returned an error |
| `permission_denials` | Tool calls the human or policy refused |
| `compactions` | Context compactions |
| `fail_loops` | Runs of three or more consecutive failures of the same command |

A human rating (1 to 5) and note can be added later with `session rate`. They are stored in a separate file, `<session id>.rating.json`, because the session record itself is never edited.

Counting human messages that correct the agent needs a classifier and is deferred (see 15).

### 6.6 Evidence

```json
{
  "id": "ac-1-9c2e",
  "story": "s-7f3a",
  "ac": "ac-1",
  "kind": "test",
  "statement": "GET /invoices.csv?month=2026-11 returns all 214 fixture invoices",
  "repo": "api",
  "commit": "4e7d8f4",
  "stage": "pre_merge",
  "produced_by": { "type": "agent", "session": "2026-12-09-00263458", "who": "kevin@acme.com" },
  "command": "npm test -- invoices.csv",
  "exit_code": 0,
  "output_sha256": "…",
  "artifact": null,
  "confirms": null,
  "created_at": "2026-12-09T11:40:00Z"
}
```

- `kind`: `test`, `ci_run`, `screenshot`, `recording`, `review` or `manual_check`.
- `stage`: `pre_merge` or `post_merge`.
- `produced_by.type`: `agent`, `ci` or `human`.

The items an agent files for the ACs of its task make up its agent completion report. While the agent works, `evidence add` collects them in the worktree; `finish` files them in the project factory together with the session record, so each item names its session. `finish --outcome completed` expects one item per AC the task covers, and the session record lists any that are missing. Evidence from CI or a human is written straight away.

An AC is in one of three states: `none`, `reported` (only items from an agent completion report) or `verified` (at least one item from CI or a human). A human or CI job that checks an agent's item writes a new item with `confirms` set to the original ID.

## 7. Derived status, Definition of Ready and Definition of Done

Task status:

| Status | Condition |
|---|---|
| `blocked` | A task in `blocked_by` is not closed, or the story is blocked |
| `open` | Not blocked, no assignment, not closed |
| `assigned` | An assignment exists and has not expired |
| `inactive` | An assignment exists and has expired |
| `in_review` | No assignment, at least one PR without `merged_sha` |
| `done` / `dropped` | `closed` is set |

Where more than one condition holds, the first in this order applies: closed, has an assignment, in review, blocked, open.

Story status: `draft`, `ready`, `blocked`, `in_progress`, `in_review`, `done`, `cancelled`.

A ready story is `blocked` while any story in its `depends_on` is not done. `tasks --ready-to-start` leaves its tasks out and `start` refuses them. `validate` rejects dependency cycles, between stories and between tasks.

The other story statuses follow from the tasks. A story is `in_progress` when a task is assigned or inactive, or when some but not all of its tasks are done, dropped or in review. It is `in_review` when every task is done, dropped or in review and it is not yet signed off. It is `done` once signed off.

**Definition of Ready**, checked by `story ready` before it stamps the story: at least one AC, each with a `verify` mode.

Linked discovery records, open questions and `repos` are optional and do not hold a story back. The web interface shows open questions on the story so they are not missed.

A Feature has no stored state. It is derived from its stories, leaving cancelled stories out:
- `done` when every one of them is done (a Feature with no such stories is not done);
- otherwise `active` when any is in progress or in review;
- otherwise `blocked` when any is blocked;
- otherwise `ready` or `draft`, like its most advanced story.

Progress is the number of done stories out of those stories. A Feature may have a target date; whether it has passed is read from the clock.

`validate` reports a story whose `feature` names no Feature, a Feature file whose name does not match its ID, and duplicate Feature IDs, all as errors.

Agents can only start tasks of stories that are ready and not blocked.

**Definition of Done**, checked by `story signoff`:
- every task is closed;
- every PR has a `merged_sha`;
- every AC is verified by an item at stage `post_merge`;
- then a human stamps `signoff`.

The export also reports the state of each AC (none, reported, verified) for stories still in progress.

## 8. Assignment protocol

An assignment is the ref `refs/assignments/<story>/<task>` on the project factory's remote.
It points to a commit with an empty tree whose message is a JSON payload:

```json
{ "story": "s-7f3a", "task": "t1", "driver": "kevin@acme.com", "host": "kevins-mbp",
  "worktree": "/Users/kevin/dev/api-wt/s-7f3a-t1", "assigned_at": "2026-12-09T10:05:00Z",
  "expires_at": "2026-12-09T12:05:00Z", "model": "claude-sonnet-5-5",
  "took_over_from": null, "accepted_overlaps": [] }
```

`model` is never typed in. It is the model of the most recent request in the transcript being written in that worktree, and it is empty until the first request exists. `pf` refreshes it at every renewal, so a change of model during the session reaches teammates then. For assignments on the same machine, `serve` reads the transcript directly and shows a change within seconds. Finding the live transcript from the worktree is not yet tested.

The remote decides who wins. All four operations are a single conditional push:

| Operation | Command | Git push | Succeeds only if |
|---|---|---|---|
| Start | `pf start` | `git push origin <new>:<ref> --force-with-lease=<ref>:` | The ref does not exist |
| Renew | `pf renew` | `git push origin <new>:<ref> --force-with-lease=<ref>:<mine>` | The ref still points at my commit |
| Take over | `pf start --take-over` | `git push origin <new>:<ref> --force-with-lease=<ref>:<expired>` | The ref still points at the expired commit |
| Finish | `pf finish` | `git push origin :<ref> --force-with-lease=<ref>:<mine>` | The ref still points at my commit |

Renew and take-over commits have the previous assignment commit as parent, so a live assignment carries its own history.

Checked on git 2.55.0 against a local bare remote: a second start on the same task was rejected, a renew and a finish by someone who no longer held the assignment were rejected, and with eight clones starting the same task at once exactly one won. Not yet checked against GitHub.

Further rules:

- Live assignments are listed with `git ls-remote origin 'refs/assignments/*'`; payloads are read after fetching that namespace.
- Starting needs the network. There is no offline start.
- The lifetime is two hours, set in `factory.yml`. Every `pf` command run from the assigned worktree renews it. Readers allow five minutes of clock difference.
- An expired assignment is shown as inactive, and the task stays taken: a plain `start` by someone else still fails. Inactive does not always mean abandoned, because an agent can work for more than two hours without calling `pf`. So nobody takes a task over automatically. `start --take-over` is a deliberate act by a driver, works only on an inactive assignment, and is recorded in the next session record with the name of the driver it replaced.
- `refs/assignments/<story>/_plan` is the planning assignment: a short one held while adding, splitting or reordering the story's tasks.
- An assignment stops two agents taking the same task. It does not stop two tasks changing the same part of the system; that is what impacted areas are for.
- One worktree holds at most one assignment. `start` writes the binding (story, task, assignment commit, start time) into that worktree's git directory, which is how later commands and session capture know the task.
- Taking over is still subject to the overlap rule: `start --take-over` on a task that shares an impacted area with work in progress also needs the driver's decision.
- Interrupted commands can be run again. If `start` is cut off after the assignment is created, running it again from the same worktree picks the assignment up. If `finish` is cut off after the records are written, running it again releases the assignment without writing them twice.
- `task drop` and `task close` are refused while the task's assignment is live, and remove an inactive one.

## 9. Writing to the project factory's main branch

Every `pf` write is: fetch, change files in the managed clone, commit, push. If the push is rejected `pf` rebases and retries, up to five times. The rules in section 5 mean a rebase never meets a textual conflict; if one occurs, `pf` stops and reports it.

Commit subjects follow `pf(<story>/<task>): <verb> <object>`, so `git log` reads as an activity feed.

`validate.yml` runs `pf validate` on every push. It checks the schema of every file, references that point nowhere, duplicate IDs, dependency cycles, area names that are not in `factory.yml`, and session records or evidence items changed after they were written. It cannot check that a task file was edited only by the holder of its assignment, since assignments leave no history once finished. There is no pull request gate on the project factory, so a failure is reported after the fact and the export flags the invalid record.

## 10. Session capture

Capture does not depend on hooks. At `finish`, `pf`:

1. reads the worktree binding to get the task and the assignment's time window;
2. asks each adapter for transcripts whose working directory is this worktree and whose records fall in the window;
3. slices each transcript to the window, normalises it to the session format, and computes the friction counts;
4. asks the agent for the session notes and the plan file if one was attached;
5. writes one session record per transcript and commits them with the finish.

`session import <transcript>` does steps 2 to 5 for a session whose agent crashed before finish.

There is one adapter per coding tool. Its contract: `find(worktree, window)` returns transcript paths; `normalise(path, window)` returns models, usage, tools, skills, subagents, timings and friction events. Which coding tool a transcript came from is not stored.

What the transcripts on this machine contain:

| | Claude Code | Codex CLI | omp | Copilot |
|---|---|---|---|---|
| Location | `~/.claude/projects/<cwd-slug>/<id>.jsonl` | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` | `~/.omp/agent/sessions/<cwd-slug>/<time>_<id>.jsonl` | `~/.copilot/history-session-state/session_*.json` |
| Token usage per request | Yes, with cache read and write | Yes, cumulative and last, with cached and reasoning | Yes, with cache and reasoning | Not found |
| Model per request | Yes | Yes | Yes | Not found |
| Working directory | Yes, plus git branch | Yes | Yes | No |
| Skills loaded | Yes, from skill calls | No signal found | Yes, from reads of skill files | No |
| Aborted turns, tool errors, compactions | Yes | Yes | Yes, except refused tool calls | Tool errors and refusals only |

Copilot's session files carry no token counts, no model names and no working directory. A Copilot session therefore cannot be found from a worktree at finish; it can only be brought in with `pf session import`, and its record has timings, tool counts and human turns but no agent and no usage. The files here date from September 2025 and the CLI is not installed, so a newer format may record more.

Whether each coding tool can run a command at session end was not checked; if it can, the adapter may install a hook that calls `pf renew`, but nothing depends on it.

## 11. CLI

All commands accept `--json`.

| Area | Commands |
|---|---|
| Setup | `init` (new project factory), `link` (add `.pf.yml` and the agent instructions to a code repo), `doctor` |
| Discovery | `discovery new` |
| Features | `feature new --title <title> [--target-date <YYYY-MM-DD>] [--id <slug>]`, `feature list` (with how many stories are done), `feature set <feature> [--title <title>] [--target-date <YYYY-MM-DD> \| --no-target-date]` |
| Stories | `story new` (`--feature <feature>` puts it in a Feature), `story feature <story> <feature>` and `story feature <story> --none`, `story show`, `story ready`, `story signoff`, `story cancel`, `status` (board in the terminal) |
| Planning | `task add`, `task edit`, `task drop` (each takes the planning assignment for the duration) |
| Work | `tasks` (every task with its status), `tasks --ready-to-start` (only those that can be started now, by priority), `start [--accept-overlap]`, `renew`, `finish --outcome`, `start --take-over`, `assignments` |
| Records | `plan attach`, `pr link`, `pr sync`, `session import`, `session rate`, `evidence add`, `task close` |
| Output | `validate`, `export` (data only), `serve` (the web interface on localhost, updating live) |

`pf start s-7f3a` on a story with no tasks creates `t1` covering every AC and starts it.

A task is ready to start when its story is ready and not blocked, no task it is blocked by is still open, nobody is assigned to it, and it is not closed. `tasks` only lists; `start` is what takes a task.

`link` installs the instructions for agents in the code repo, in two places:
- a block in `AGENTS.md`, which most coding tools load into every session. It only says when to hand a step over and what to say: `next`, `start <story>/<task>`, `plan <file>`, `pr <url>`, `evidence ...`, `finish ...`.
- a skill at `.agents/skills/pf/SKILL.md`, the folder the Agent Skills convention shares between coding tools. It holds the `pf` commands for each step and the rules: stop and report when the driver has to decide, never take over or accept an overlap unless the request says the driver agreed, never invent evidence.

The split keeps project factory bookkeeping out of the context that does the task. The agent hands one step at a time to the skill, running in a separate agent context, and gets back at most ten lines: the task brief after `start`, a confirmation after the others, or "driver decision needed".

How strictly that separation holds depends on the coding tool:
- The skill's front matter carries `context: fork` and `background: false`. Claude Code then runs the skill as a subagent that sees only the skill text and the request, and waits for its reply. VS Code has the same field as an experimental feature.
- Tools without that field are told by the `AGENTS.md` block to use a subagent, and to run the step themselves only if they have none. Nothing forces them to.

Claude Code reads skills only from `.claude/skills/`, so `link --claude-skill` (or any repo that already has a `.claude/` folder) also gets `.claude/skills/pf` as a link to the same folder. There is one copy of the text.

`link --ci` adds a workflow to the code repo that runs `pf evidence verify` after each merge. That command runs the commands listed under `verify` in `.pf.yml` (one per story and AC) and writes verified evidence for those that pass.

Exit codes: 0 success; 1 failure; 2 wrong usage; 3 the driver has to decide (an impacted-area overlap); 4 someone else holds the assignment; 5 this worktree's assignment is no longer held.

Environment overrides, mainly for tests and pipelines:

| Variable | Effect |
|---|---|
| `PF_FACTORY` | Project factory remote, instead of `.pf.yml` |
| `PF_DRIVER` | Driver identity, instead of `git config user.email` |
| `PF_CACHE_DIR` | Where `pf` keeps its clones, instead of `~/.cache/pf` |
| `PF_TRANSCRIPT_HOME` | Home directory searched for transcripts |
| `PF_PR_STATES_FILE` | A JSON file of PR states, instead of asking the git host |
| `GH_TOKEN`, `GITHUB_TOKEN` (github.com), `GH_ENTERPRISE_TOKEN`, `GITHUB_ENTERPRISE_TOKEN` (other GitHub hosts), `AZURE_DEVOPS_EXT_PAT`, `SYSTEM_ACCESSTOKEN` (Azure DevOps) | Token `pr sync` sends to the host's API. Without one, `pr sync` uses what git's credential helper holds for the host, without prompting |
| `PF_NOW`, `PF_HOST` | Fixed clock and host name |

The planning assignment lasts five minutes. Unlike a task's assignment, one left behind by a crashed command is replaced automatically once it is inactive.

## 12. Export

The export is data only. It contains no part of the web interface.

`pf export --out dist/` writes:

```
dist/
  project.json             # project, generated_at, factory_commit, schema_version,
                           # Features, story summaries, live assignments, activity, metrics
  stories/<id>.json        # story, tasks, sessions, evidence, discovery links, timeline
  discovery.json
```

Features in `project.json`: ID, title and target date, sorted by target date (none last), then title. Their state and progress are not exported; readers derive them from the story summaries.

Story summary in `project.json`: ID, title, Feature (an ID or null), priority, derived status, `depends_on`, the dependencies that are not done yet, AC states, the Definition of Ready checks, total tokens, session count, active time, friction totals, when it was signed off, last activity, and one line per task (ID, title, status, `blocked_by`, repo, impacted areas, assignment driver, model and expiry, PR URLs and states). The Board, Backlog, dependency and overview views need no other file.

Activity in `project.json`: the last 200 project factory commits (time, author, subject).

Metrics in `project.json`: `metrics.sessions` with one entry per session (story, task, driver, agent, outcome, end time, active time, tokens, friction); tokens by model, by story and by driver; time from ready to done; share of sessions by outcome; friction per session over time; stories with reported but unverified ACs; inactive assignments.

The format carries `schema_version` and its JSON Schema lives in the toolkit, which is the contract the web interface is built against.

`pr sync` reads PR states from the API of the host each PR URL belongs to, recognised from the URL: GitHub (`/<owner>/<repo>/pull/<n>`) or Azure DevOps (`/_git/<repo>/pullrequest/<id>`), and stores the merge commit of each merged PR. The export shows a PR with a stored merge commit as merged; it reads other states only from `PF_PR_STATES_FILE`, and shows them as unknown otherwise.

Publishing is not part of the first version. Later, a pipeline can run `pf export` and upload `dist/` to any file host, for example an S3 bucket, and a hosted copy of the web interface can read it from there. Three things to settle then:
- the data contains story text, developer emails and usage figures, so the host needs access control;
- if the site and the data are on different origins, the data host must allow cross-origin reads;
- an assignment does not trigger a pipeline, so the pipeline also needs a schedule.

## 13. Web interface

### 13.1 Shape

- A static site: HTML, JavaScript and CSS, with no data inside it and no backend of its own. Every change to the project still goes through git.
- At start it reads `config.json` next to `index.html`: the address of the export, optionally the address of a change feed, and optionally the driver the site is served for. The same build therefore works on localhost and on any static host. `pf serve` names the driver of the machine it runs on.
- For now it runs locally. `pf serve` starts a small server bound to localhost that serves the site (embedded in the `pf` bundle), the export (built in memory, never written to disk) and a change feed.
- Hash routes (`#/board`), so every view, filter and story can be linked.
- Built with React and Vite. Story and task bodies are rendered from Markdown with raw HTML disabled.
- Light and dark themes. The theme follows the system unless the reader picks one; the choice is kept in the browser.
- The site carries its own font and uses no chart or component library, so it makes no request to any other host.

### 13.2 Live updates

While `serve` runs, the page follows the project without reloading:

- `serve` watches `pf`'s managed clone, so a start, finish or record written by an agent on this machine shows within a second.
- It fetches the project factory's remote (main branch and assignments) every 15 seconds, so teammates' work shows within that interval.
- On any change it rebuilds the export and sends an event on the change feed (server-sent events). The page then reloads only the files that changed.
- The page updates in place: filters, the graph position and the open story stay as they are, and whatever changed is highlighted briefly.
- Assignment countdowns and the switch from assigned to inactive are computed in the browser from the expiry time, so they move without any new data.

Without a change feed, as on a plain file host later, the page reloads `project.json` every 30 seconds. The time of the data is always shown in the sidebar, with a warning once it is older than 20 minutes.

### 13.3 Frame

Every view sits in the same frame:

- **Sidebar.** The six views, with a count on Overview (what needs attention), on Board (its stories that are not done) and on Backlog (its stories). Below: whether the change feed is live, the time of the data, and the theme switch.
- **Top bar.** The name of the view, the search, and "View as".
- **Search (command palette).** Opened from the top bar, with Cmd+K or Ctrl+K, or with `/`. It jumps to a view, a story, a Feature, a task, a driver (the stories that driver holds) or a discovery record.
- **View as.** Two choices: the reader's own view, which is the default, and the team view. In their own view the reader's work comes first in lists and is marked; in the team view nobody's does. The reader is the driver `pf serve` runs as; a site that names no driver shows only the team view. The choice is kept in the browser.
- **Story side panel.** A link to a story or task opens it in a panel over the current view, so the view and its filters stay as they are. The address names the story (`?story=<id>&task=<task>`), so it can be shared; the panel can be opened as a page.

### 13.4 Views

| View | Route | Purpose |
|---|---|---|
| Overview | `#/overview` (default) | What needs a driver now, who is working, what can start next |
| Board | `#/board` | The stories that can be picked up or have been: Ready, In progress, In review, Done |
| Backlog | `#/backlog` | The stories on their way to being picked up: what each draft still needs, what blocked stories wait on, what is ready |
| Dependency graph | `#/graph` | Everything that is going on: every story and task, what waits on what, grouped by Feature or by state |
| Sessions and usage | `#/metrics` | Where tokens go and where agents struggle |
| Discovery | `#/discovery` | Discovery records and open questions |
| Story | `#/story/<id>` | One story: what is left until Done, with its evidence, tasks and sessions |
| Task | `#/story/<id>/<task>` | A panel inside the story view |

**Overview.** The landing page.
- A strip with the stories by status, how many Features are done, the ACs by state, and four counts: needs attention, working now, ready to start, in review.
- **Needs attention**: one ranked list, derived from the export in the browser. In order:
  1. inactive assignments;
  2. errors found by `pf validate`;
  3. assignments that expire within 15 minutes;
  4. stories that only wait for sign-off;
  5. tasks with a pull request waiting for review;
  6. stories with ACs that are reported but not verified;
  7. stories that are ready or under way with open questions;
  8. warnings from `pf validate`.

  An item carries the one line that resolves it, with a button to copy it. Agents run `pf` themselves, so for starting or taking over a task the line is what the driver tells the agent ("Work on task s-2b02/t4."); for the steps a driver does in a terminal (sign-off, `pf validate`, `pf pr sync`) it is the command. The interface stays read-only.
- **Working now**: one card per live assignment with the driver, agent, host, impacted areas, any accepted overlap, and a bar showing how much of the assignment's time is used.
- **Ready to start**: the tasks an agent can be given now, by story priority and then by how many tasks each unblocks, with a warning on those that share an impacted area with work in progress.
- **Recent activity**: the project factory's commits, grouped by day, with repeats merged.

**Board.** The stories that can be picked up or have been, in the columns Ready, In progress, In review and Done. Drafts and blocked stories are in the Backlog, not here. A ready story is in both: it is where the Backlog ends and the Board begins.
- The Done column shows the stories signed off within a period picked in its head: the last 2 weeks (the default), the last 30 days, the last 3 months, or all time. It says how many were done earlier. The period is part of the address.
- The board can also be grouped by Feature, priority, repo or driver. Each card then says its status, done stories come last in their group, and the period for done stories is picked next to the grouping.
- Cancelled stories are hidden unless the status filter asks for them.

Each card shows:
- ID, title and priority;
- a bar of the tasks by status, how many are closed and how many are ready to start;
- how many ACs are verified;
- the driver and agent of each assignment, an inactive one marked as such;
- open questions, tokens used and the last activity.

One search field, and filters added from a menu: status, Feature, repo, impacted area, driver, priority, "has an inactive assignment", "has unverified ACs".

**Backlog.** What it takes to get each story to the point where it can be picked up. One list in three sections, each ordered by how close its stories are to that point:
- **Draft**: the stories that meet the Definition of Ready first. Each row names the checks it does not meet yet, its open questions and whether tasks are planned; one that meets them all carries the line to give an agent to mark it ready ("Mark story s-5e05 as ready."). A draft that depends on unfinished stories says what it will be blocked by once ready.
- **Blocked**: ready stories that wait on other work, the one with the least work ahead first. Each row names every unfinished story ahead of it, directly or through another story, in the order they have to finish, with each one's status and, when it is under way, how many of its tasks are closed.
- **Ready**: by priority, each with how many tasks are ready to start and the line to give an agent to start the first ("Work on task s-6f06/t1.").

The same search and filters as the Board, without the status filter: the sections are the statuses. Work that is under way, done or cancelled is not in the Backlog.

**Dependency graph.** Every unfinished story is on the canvas, laid out left to right. An arrow from A to B means B waits on A. Edges are `depends_on` between stories and `blocked_by` between tasks.
- Frames group the stories, with a switch:
  - by Feature: one frame per Feature with its state, how many of its stories are done, and its target date (marked when the date has passed and the Feature is not done). A Feature that others wait on sits to the left of them. Stories in no Feature share one frame, always at the bottom;
  - by state: lanes stacked top to bottom, all starting on the left: Active (in progress and in review), Ready to start, Blocked, Draft.
- Stories start collapsed: ID, status, title, task bar and who is working. Expanding a story shows its tasks inside it; all can be expanded or collapsed at once.
- Done stories are not in the graph. When a story is selected, the done stories it depended on appear beside it, muted, and leave again when the selection is cleared.
- A blocked story or task says what it is blocked by. Each story shows how many unfinished stories are waiting on it, and the longest chain of unfinished stories is drawn stronger.
- Selecting a story, a task or a frame highlights it with everything it waits on and everything that waits on it, and a card lists what it is blocked by and what is waiting on it.
- Assigned tasks carry the driver and the agent.
- Cancelled stories are hidden unless asked for.

**Task states in the interface.** A task that nothing blocks and nobody holds is shown as "Ready to start" when its story can be worked on, and with no state at all while its story is still a draft; the word "open" is not shown. "Blocked" is always followed by what blocks it: the tasks it depends on that are not closed, or the stories its story waits on.

**Sessions and usage.** Token counts only; no money anywhere.
- Headline numbers: tokens, sessions and the share completed, active time, tokens per done story, ready-to-done time.
- Findings: a few plain sentences computed from the numbers, such as the story with the largest share of tokens or the session with the most friction. A finding appears only when the data supports it.
- Tokens by agent (input, output, cache read, cache write, reasoning), by story and by driver; tokens and friction over time; friction by kind; sessions by outcome; ready-to-done time per story.
- A sortable, filterable table of every session.

**Discovery.** Every open question in the project, grouped by story, with stories that are ready or under way first. Below, the discovery records as a list with search and a filter by kind, and the selected record with its stakeholders, the stories that cite it, and its text.

**Story.** A header with status, priority, Feature, repos, tokens, sessions, and who created, readied and signed off the story. Then "Left until Done": the Definition of Done as four checks, each with a count (for a draft story, the Definition of Ready instead). The rest is in tabs:
- **Acceptance**: one row per AC with its state, the tasks that cover it, the agent completion report and the verified evidence. A row opens to show every evidence item, linking to the commit, PR or artifact.
- **Tasks**: status, what each covers and waits on, assignment, impacted areas with overlaps, PRs. Selecting a task opens its panel: text, assignment details, sessions, and the line to give an agent to start or take over the task when one applies.
- **Sessions**: one row per session with driver, agent, outcome, active time, tokens, friction and rating. A row opens to the tokens per agent, friction by kind, code facts, session notes and the plan.
- **Timeline**, **Story text**, and the cited **Discovery** records.

## 14. Components to build

The toolkit is one Bun workspace with the packages `schema`, `core` (store, assignments, derivation), `capture`, `cli` and `web`.

| # | Component | Contents | Needs |
|---|---|---|---|
| 1 | Schemas and fixtures | JSON Schema for story, task, discovery, session, evidence, assignment payload, export; a sample project factory | |
| 2 | Store | Read, validate and write records; managed clone; commit and push with retry | 1 |
| 3 | Assignment engine | The four ref operations, expiry, listing, worktree binding | 2 |
| 4 | Derivation engine | Task and story status, Definition of Ready and Done, AC states, metrics | 1 |
| 5 | CLI | Section 11 | 2, 3, 4 |
| 6 | Session capture | Adapter contract, four adapters, friction counters | 1 |
| 7 | Agent instructions | The protocol text, installed per coding tool by `link` | 5 |
| 8 | Exporter | Section 12 | 4 |
| 9 | CI template | `validate.yml`, installed by `init`. It installs the `pf` version that wrote it from npm and validates the checkout with `pf validate --dir .` | 5 |
| 10 | Code-repo verifier | `pf evidence verify` and the `pf-verify.yml` workflow installed by `link --ci`: runs after merge and writes verified evidence for automated ACs | 5 |
| 11 | Web interface | Sections 13.1, 13.3 and 13.4, and the browser side of 13.2 | 8 |
| 12 | Local server | `serve`: site, export and change feed on localhost; watches the managed clone and polls the remote | 8, 11 |

Suggested order:

1. **Coordination**: components 1 to 5 and 7, without sessions or evidence. Result: agents on several machines can pick, start, split and finish tasks.
2. **Export and web interface**: components 8, 11 and 12 with the Overview, Board, Backlog, Dependency graph, Discovery and Story views. Result: each developer can see the backlog and the work in progress, live, on their own machine.
3. **Session records**: component 6 for Claude Code and omp, then Codex, then Copilot; the session panels and the Sessions and usage view.
4. **Evidence**: evidence commands, agent completion reports, the Definition of Done, component 10, and the evidence panels.

## 15. Open questions

1. **Copilot.** Is it the Copilot CLI or the cloud coding agent? The session files found here show no token usage, model or working directory, so a Copilot session can only be imported by hand and names no agent (see section 10).
2. **Publishing, later.** Where the export and a hosted copy of the web interface will live, and who may read them. Not needed for the first version.
3. **Transcripts.** With only a hash in git, a lost laptop means the transcript is gone. Is that acceptable, or should transcripts go to a team bucket?
4. **Trust in evidence.** `produced_by.type` is whatever the writer says. An agent could label its own evidence as human. Options: accept it, require signed commits for human evidence, or accept `ci` evidence only from a CI identity.
5. **Corrections.** Counting human messages that correct the agent needs keyword rules or a model call. Wanted in the first version?

## 16. Building and running

Requires Bun (the version in `.bun-version`) and git. The published `pf` needs only Node 22 or newer. `README.md` covers installing it from npm, setting up a project, and releasing.

| Command | What it does |
|---|---|
| `bun install` | Install dependencies |
| `bun run typecheck` | Type-check every package |
| `bun test` | Unit and integration tests, against local bare git remotes in temp directories |
| `bun run e2e` | Three drivers take a story from creation to sign-off through the real CLI, including the race for one task, an overlap, a take over, and a schema check of the export. `PF_E2E_COMMAND` runs another `pf`, such as the installed package under Node |
| `bun run test:web` | Build the web interface and check every view and the frame in Chromium against `pf serve`; rewrites `docs/screenshots/`. Before the first run, install the browser into the repo with `PLAYWRIGHT_BROWSERS_PATH=0 bunx playwright install chromium` |
| `bun run build` | Build the npm package in `dist/npm/pf`: the CLI and the web interface bundled into `bin/pf.js` for Node |
| `bun run demo` | Create a sample project factory in a temp directory and open the web interface on it |

To try it on a real project: `pf init <dir> --project <name> --remote <url>`, then in each code repo `pf link --repo <name> --factory <url>`.
