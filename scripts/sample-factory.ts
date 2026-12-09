// Builds a rich sample project factory in <dir>/factory.git (bare), through @pf/core, with times relative to the real clock.
//   bun scripts/sample-factory.ts <dir>
// Prints one JSON line: the remote path, the PR states file and the story IDs by role.
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  Factory,
  git,
  initFactory,
  iso,
  now,
  publishFactory,
  startAssignment,
  storyDirName,
  writeConfig,
  writeDiscovery,
  writeFeature,
  writeEvidence,
  writePlan,
  writeSession,
  writeStory,
  writeTask,
} from "../packages/core/src/index.ts";
import type { Evidence, Session, StoryFront, TaskFront } from "../packages/schema/src/index.ts";

export const KEVIN = "kevin@acme.com";
export const ANA = "ana@acme.com";
export const LEE = "lee@acme.com";

export const STORIES = {
  done: "s-1a01",
  done_earlier: "s-0a0a",
  in_progress: "s-2b02",
  blocked: "s-3c03",
  chain_end: "s-4d04",
  draft: "s-5e05",
  draft_no_acs: "s-9c09",
  ready: "s-6f06",
  in_review: "s-7a07",
  cancelled: "s-8b08",
} as const;

export const TASKS = {
  live: "s-2b02/t2",
  inactive: "s-2b02/t3",
  review: "s-7a07/t1",
  startable: "s-2b02/t4",
} as const;

export interface SampleInfo {
  remote: string;
  prStates: string;
  stories: typeof STORIES;
  tasks: typeof TASKS;
}

const MINUTE = 60_000;

function withEnv<T>(vars: Record<string, string>, fn: () => Promise<T>): Promise<T> {
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  return fn().finally(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
}

export async function createSampleFactory(dir: string): Promise<SampleInfo> {
  const root = resolve(dir);
  await mkdir(root, { recursive: true });
  const remote = join(root, "factory.git");
  const cache = join(root, "cache");
  const t0 = now().getTime();
  const ago = (minutes: number) => new Date(t0 - minutes * MINUTE);
  const stamp = (minutes: number) => iso(ago(minutes));
  const day = (minutes: number) => stamp(minutes).slice(0, 10);
  const HOUR = 60;
  const DAY = 24 * HOUR;

  await git(["init", "--bare", "-b", "main", remote], { cwd: root });
  const seed = join(root, "seed");
  const initDate = iso(ago(22 * 24 * 60));
  await withEnv({ GIT_AUTHOR_DATE: initDate, GIT_COMMITTER_DATE: initDate }, () => initFactory(seed, { project: "Acme billing", driver: KEVIN }));
  await publishFactory(seed, remote);
  await rm(seed, { recursive: true, force: true });

  const d1 = `d-${day(21 * DAY)}-billing-interview`;
  const d2 = `d-${day(14 * DAY)}-export-workshop`;

  const story = (
    id: string,
    title: string,
    o: Partial<StoryFront> & Pick<StoryFront, "priority" | "acceptance">,
  ): { dirName: string; front: StoryFront } => ({
    dirName: storyDirName(id, title),
    front: {
      schema: 1,
      id,
      title,
      author: KEVIN,
      created: day(15 * DAY),
      discovery: [],
      depends_on: [],
      repos: [],
      open_questions: [],
      ready: { by: KEVIN, at: stamp(14 * DAY) },
      signoff: null,
      cancelled: null,
      ...o,
    },
  });

  const task = (id: string, title: string, o: Partial<TaskFront>): TaskFront => ({
    schema: 1,
    id,
    title,
    covers: [],
    blocked_by: [],
    repo: null,
    impacted_areas: [],
    prs: [],
    closed: null,
    ...o,
  });
  const closed = (minutesAgo: number, by = KEVIN) => ({ at: stamp(minutesAgo), by, outcome: "done" as const });

  const stories = {
    done: story(STORIES.done, "Customer accounts and login", {
      priority: 1,
      feature: "f-accounts",
      discovery: [d1],
      repos: ["api", "web"],
      ready: { by: KEVIN, at: stamp(20 * DAY) },
      signoff: { by: KEVIN, at: stamp(10 * DAY) },
      acceptance: [
        { id: "ac-1", text: "A customer can sign up and log in with email and password", verify: "automated" },
        { id: "ac-2", text: "The login screen shows a clear message for a wrong password", verify: "manual" },
      ],
    }),
    doneEarlier: story(STORIES.done_earlier, "Password reset by email", {
      priority: 2,
      feature: "f-accounts",
      repos: ["api"],
      created: day(62 * DAY),
      ready: { by: KEVIN, at: stamp(60 * DAY) },
      signoff: { by: KEVIN, at: stamp(40 * DAY) },
      acceptance: [{ id: "ac-1", text: "A customer can set a new password from a link sent by email", verify: "automated" }],
    }),
    progress: story(STORIES.in_progress, "Export invoices as CSV", {
      priority: 1,
      feature: "f-invoice-export",
      discovery: [d1, d2],
      depends_on: [STORIES.done],
      repos: ["api", "web"],
      ready: { by: ANA, at: stamp(6 * DAY) },
      acceptance: [
        { id: "ac-1", text: "A finance user can download all invoices of a month as CSV", verify: "automated" },
        { id: "ac-2", text: "Amounts use the customer's currency and two decimals", verify: "automated" },
        { id: "ac-3", text: "Only users with the finance role see the export button", verify: "manual" },
        { id: "ac-4", text: "An export of more than 10,000 invoices finishes without a timeout", verify: "automated" },
      ],
    }),
    blocked: story(STORIES.blocked, "Scheduled monthly export", {
      priority: 2,
      feature: "f-invoice-export",
      discovery: [d2],
      depends_on: [STORIES.in_progress],
      repos: ["api", "web"],
      ready: { by: KEVIN, at: stamp(3 * DAY) },
      acceptance: [
        { id: "ac-1", text: "The export runs on the first day of each month without anyone starting it", verify: "automated" },
        { id: "ac-2", text: "A finance user can change the schedule from the settings screen", verify: "manual" },
      ],
    }),
    chainEnd: story(STORIES.chain_end, "Email the monthly export to finance", {
      priority: 3,
      feature: "f-invoice-export",
      depends_on: [STORIES.blocked],
      repos: ["api"],
      ready: { by: KEVIN, at: stamp(2 * DAY) },
      acceptance: [{ id: "ac-1", text: "Finance receives the CSV as an attachment on the schedule day", verify: "automated" }],
    }),
    draft: story(STORIES.draft, "Audit log for exports", {
      priority: 2,
      discovery: [d2],
      repos: ["api"],
      ready: null,
      created: day(2 * DAY),
      acceptance: [{ id: "ac-1", text: "Every export is recorded with who ran it and when", verify: "automated" }],
    }),
    draftNoAcs: story(STORIES.draft_no_acs, "Credit notes", {
      priority: 3,
      feature: "f-invoice-documents",
      depends_on: [STORIES.in_review],
      repos: ["api", "web"],
      ready: null,
      created: day(7 * DAY),
      open_questions: ["Does a credit note get its own number sequence?"],
      acceptance: [],
    }),
    ready: story(STORIES.ready, "Configurable invoice number format", {
      priority: 3,
      feature: "f-invoice-documents",
      repos: ["api"],
      ready: { by: ANA, at: stamp(1 * DAY) },
      open_questions: [
        "Must old invoices keep their number format, or are they renumbered?",
        "Does the tax office require an unbroken sequence per year?",
      ],
      acceptance: [
        { id: "ac-1", text: "An admin can set a prefix and a zero-padded counter width", verify: "automated" },
        { id: "ac-2", text: "Existing invoice numbers do not change", verify: "automated" },
      ],
    }),
    review: story(STORIES.in_review, "Invoice PDF layout", {
      priority: 2,
      feature: "f-invoice-documents",
      repos: ["web"],
      ready: { by: ANA, at: stamp(8 * DAY) },
      acceptance: [
        { id: "ac-1", text: "The PDF fits a page of A4 for invoices up to 30 lines", verify: "automated" },
        { id: "ac-2", text: "The company logo is printed in the header", verify: "manual" },
      ],
    }),
    cancelled: story(STORIES.cancelled, "Support exports in XML", {
      priority: 4,
      repos: ["api"],
      ready: { by: KEVIN, at: stamp(12 * DAY) },
      cancelled: { by: KEVIN, at: stamp(5 * DAY) },
      acceptance: [{ id: "ac-1", text: "A finance user can download invoices as XML", verify: "automated" }],
    }),
  };

  const model = (name: string, requests: number, input: number, output: number, cacheRead: number, cacheWrite: number, reasoning: number) => ({
    model: name,
    requests,
    input,
    output,
    cache_read: cacheRead,
    cache_write: cacheWrite,
    reasoning,
  });
  const noFriction = { human_turns: 0, interruptions: 0, tool_errors: 0, permission_denials: 0, compactions: 0, fail_loops: 0 };
  const session = (id: string, storyId: string, taskId: string, driver: string, startedAgo: number, minutes: number, o: Partial<Session>): Session => ({
    schema: 1,
    id,
    story: storyId,
    task: taskId,
    driver,
    model: null,
    assignment: {
      assigned_at: stamp(startedAgo + 2),
      finished_at: stamp(startedAgo - minutes),
      took_over_from: null,
      accepted_overlaps: [],
    },
    started_at: stamp(startedAgo),
    ended_at: stamp(startedAgo - minutes + 1),
    active_seconds: Math.round(minutes * 60 * 0.8),
    outcome: "completed",
    models: [],
    plan: null,
    skills: [],
    tools: {},
    subagents: 0,
    code: { repo: null, branch: null, base: null, commits: [], prs: [] },
    friction: noFriction,
    session_notes: null,
    missing_report_acs: [],
    transcript: null,
    ...o,
  });
  const evidence = (id: string, storyId: string, ac: string, o: Partial<Evidence>): Evidence => ({
    schema: 1,
    id,
    story: storyId,
    ac,
    kind: "test",
    statement: "",
    repo: null,
    commit: null,
    stage: "pre_merge",
    produced_by: { type: "agent", session: null, who: null },
    command: null,
    exit_code: null,
    output_sha256: null,
    artifact: null,
    confirms: null,
    created_at: stamp(0),
    ...o,
  });

  const sidDone = `${day(19 * DAY)}-a1b2c3d4`;
  const sidCsv = `${day(3 * DAY)}-5e6f7a8b`;
  const sidHandoff = `${day(1 * DAY)}-9c0d1e2f`;
  const sidReview = `${day(7 * HOUR)}-3a4b5c6d`;
  const sidPdf = `${day(6 * DAY)}-7e8f9a0b`;
  const sha = (n: number) => `${n.toString(16).padStart(7, "0")}`;
  const prDone = "https://github.com/acme/api/pull/31";
  const prCsv = "https://github.com/acme/api/pull/41";
  const prReview = "https://github.com/acme/web/pull/58";
  const prPdf = "https://github.com/acme/web/pull/49";

  const factory = await withEnv({ PF_CACHE_DIR: cache }, () => Factory.open(remote));
  const sb = (s: { dirName: string }) => s.dirName;
  /** A factory.write whose commit carries a date `minutesAgo` in the past, so the activity feed has some history. */
  const write = (message: string, driver: string, minutesAgo: number, mutate: (dir: string) => void) =>
    withEnv({ GIT_AUTHOR_DATE: iso(ago(minutesAgo)), GIT_COMMITTER_DATE: iso(ago(minutesAgo)) }, () => factory.write(message, driver, mutate));

  await write("pf: describe areas, repos and discovery", KEVIN, 21 * DAY, (dir) => {
    writeConfig(dir, {
      schema: 1,
      project: "Acme billing",
      repos: [{ name: "api" }, { name: "web" }, { name: "infra" }],
      areas: [
        { name: "infra", description: "Terraform and deployment" },
        { name: "database-schema", paths: ["db/migrations/**"] },
        { name: "invoices-api", paths: ["api/src/invoices/**"] },
        { name: "invoices-screen", paths: ["web/src/invoices/**"] },
        { name: "auth" },
        { name: "reporting" },
      ],
    });
    writeDiscovery(dir, {
      front: {
        schema: 1,
        id: d1,
        date: day(21 * DAY),
        kind: "interview",
        author: KEVIN,
        stakeholders: [{ name: "Ana Ruiz", role: "Finance lead" }],
      },
      body: "# Billing interview\n\n## Findings\n\nFinance rebuilds the month-end invoice list by hand in a spreadsheet.\n\n## Decisions\n\nStart with a CSV export, then schedule it.\n\n## Open questions\n\nWho receives the file when finance is on leave?\n",
    });
    writeDiscovery(dir, {
      front: {
        schema: 1,
        id: d2,
        date: day(14 * DAY),
        kind: "workshop",
        author: ANA,
        stakeholders: [
          { name: "Ana Ruiz", role: "Finance lead" },
          { name: "Marc Dubois", role: "Support" },
        ],
      },
      body: "# Export workshop\n\n## Findings\n\nTwo teams need the same export, in different currencies.\n\n## Decisions\n\nAmounts follow the customer's currency.\n\n## Open questions\n\nShould exports be audited?\n",
    });
  });

  await write("pf: add Features", KEVIN, 20 * DAY, (dir) => {
    const feature = (id: string, title: string, target_date: string | null) =>
      writeFeature(dir, { front: { schema: 1, id, title, target_date, author: KEVIN, created: day(20 * DAY) }, body: "" });
    feature("f-accounts", "Customer accounts", null);
    feature("f-invoice-export", "Invoice export", day(-10 * DAY));
    feature("f-invoice-documents", "Invoice documents", day(3 * DAY));
  });

  const storyBody = (context: string) => `## Context\n\n${context}\n\n## Out of scope\n\nAnything not named in the acceptance criteria.\n`;
  const addStory = (s: { dirName: string; front: StoryFront }, context: string, driver: string, minutesAgo: number, tasks: [TaskFront, string][]) =>
    write(`pf(${s.front.id}): create story`, driver, minutesAgo, (dir) => {
      writeStory(dir, s.dirName, s.front, storyBody(context));
      for (const [t, body] of tasks) writeTask(dir, s.dirName, t, body);
    });

  await addStory(stories.done, "Customers need their own accounts before anything else can be personal.", KEVIN, 20 * DAY, [
    [
      task("t1", "Account model and login endpoint", {
        covers: ["ac-1"],
        repo: "api",
        impacted_areas: ["auth", "database-schema"],
        prs: [{ url: prDone, merged_sha: sha(0x3f9a1c2) }],
        closed: closed(18 * DAY),
      }),
      "Passwords are hashed with argon2id. The migration adds the `accounts` table.\n",
    ],
    [
      task("t2", "Login screen", {
        covers: ["ac-2"],
        blocked_by: ["t1"],
        repo: "web",
        impacted_areas: ["auth"],
        closed: closed(15 * DAY, ANA),
      }),
      "The error text lives in the shared message catalogue.\n",
    ],
  ]);
  await addStory(stories.doneEarlier, "Customers who forget their password write to support today.", KEVIN, 20 * DAY, []);

  await addStory(stories.progress, "Finance rebuilds the month-end invoice list by hand. A CSV export removes that work.", ANA, 15 * DAY, [
    [
      task("t1", "CSV endpoint", {
        covers: ["ac-1"],
        repo: "api",
        impacted_areas: ["invoices-api", "database-schema"],
        prs: [{ url: prCsv, merged_sha: sha(0x4e7d8f4) }],
        closed: closed(3 * DAY - 60),
      }),
      "`GET /invoices.csv?month=YYYY-MM`. Rows are sorted by invoice number.\n",
    ],
    [
      task("t2", "Currency formatting", {
        covers: ["ac-2"],
        blocked_by: ["t1"],
        repo: "api",
        impacted_areas: ["invoices-api"],
      }),
      "Use the customer's ISO currency code; two decimals for every currency, per ac-2.\n",
    ],
    [
      task("t3", "Streaming for large exports", {
        covers: ["ac-4"],
        blocked_by: ["t1"],
        repo: "api",
        impacted_areas: ["invoices-api", "infra"],
      }),
      "The first attempt ran into the load balancer's 60 second limit.\n",
    ],
    [
      task("t4", "Export button on the invoices screen", { covers: ["ac-3"], blocked_by: ["t1"], repo: "web", impacted_areas: ["invoices-screen"] }),
      "",
    ],
    [
      task("t5", "Finance role gate", { covers: ["ac-3"], blocked_by: ["t4"], repo: "web", impacted_areas: ["invoices-screen", "auth"] }),
      "",
    ],
    [
      task("t6", "Spike: XLSX export", { repo: "api", impacted_areas: ["invoices-api"], closed: { at: stamp(2 * DAY), by: ANA, outcome: "dropped" } }),
      "Dropped: finance accepts CSV.\n",
    ],
  ]);

  await addStory(stories.blocked, "The export should not depend on someone remembering to run it.", KEVIN, 14 * DAY, [
    [task("t1", "Scheduler job", { covers: ["ac-1"], repo: "api", impacted_areas: ["reporting", "infra"] }), ""],
    [task("t2", "Schedule settings screen", { covers: ["ac-2"], blocked_by: ["t1"], repo: "web", impacted_areas: ["invoices-screen"] }), ""],
  ]);
  await addStory(stories.chainEnd, "Finance would like the file in their inbox.", KEVIN, 13 * DAY, [
    [task("t1", "Send the export by email", { covers: ["ac-1"], repo: "api", impacted_areas: ["reporting"] }), ""],
  ]);
  await addStory(stories.draft, "Compliance asked who exports invoice data. Still being shaped.", ANA, 12 * DAY, []);
  await addStory(stories.ready, "Invoice numbers have a fixed format today.", ANA, 11 * DAY, [
    [task("t1", "Number format setting", { covers: ["ac-1", "ac-2"], repo: "api", impacted_areas: ["invoices-api", "database-schema"] }), ""],
  ]);
  await addStory(stories.review, "The printed invoice runs onto a second page too often.", ANA, 9 * DAY, [
    [
      task("t1", "Compact the PDF layout", {
        covers: ["ac-1"],
        repo: "web",
        impacted_areas: ["invoices-screen"],
        prs: [{ url: prReview, merged_sha: null }],
      }),
      "",
    ],
    [
      task("t2", "Print the logo in the header", {
        covers: ["ac-2"],
        repo: "web",
        impacted_areas: ["invoices-screen"],
        prs: [{ url: prPdf, merged_sha: sha(0x8d21b60) }],
        closed: closed(5 * DAY, LEE),
      }),
      "",
    ],
  ]);
  await addStory(stories.cancelled, "XML was requested once and then dropped.", KEVIN, 8 * DAY, [
    [task("t1", "XML serializer", { covers: ["ac-1"], repo: "api", impacted_areas: ["invoices-api"] }), ""],
  ]);
  await addStory(stories.draftNoAcs, "Finance cancels invoices by hand today. Still being shaped.", ANA, 7 * DAY, []);

  await write(`pf(${STORIES.done}): file sessions and evidence`, KEVIN, 6 * DAY, (dir) => {
    writeSession(
      dir,
      sb(stories.done),
      session(sidDone, STORIES.done, "t1", KEVIN, 19 * DAY, 95, {
        model: "claude-sonnet-5-5",
        models: [model("claude-sonnet-5-5", 88, 301000, 41000, 2800000, 220000, 12000)],
        skills: [],
        tools: { bash: 29, edit: 14, read: 41 },
        code: { repo: "api", branch: "s-1a01/t1", base: "1b2c3d4", commits: ["3f9a1c2"], prs: [prDone] },
      }),
    );
    writeEvidence(
      dir,
      sb(stories.done),
      evidence("ac-1-1a2b", STORIES.done, "ac-1", {
        statement: "Sign up then log in returns a session cookie",
        repo: "api",
        commit: "3f9a1c2",
        produced_by: { type: "agent", session: sidDone, who: KEVIN },
        command: "bun test accounts",
        exit_code: 0,
        created_at: stamp(19 * DAY - 90),
      }),
    );
    writeEvidence(
      dir,
      sb(stories.done),
      evidence("ac-1-2c3d", STORIES.done, "ac-1", {
        kind: "ci_run",
        statement: "Passed after merge: bun test accounts",
        repo: "api",
        commit: "3f9a1c2",
        stage: "post_merge",
        produced_by: { type: "ci", session: null, who: "ci@acme.com" },
        command: "bun test accounts",
        exit_code: 0,
        confirms: "ac-1-1a2b",
        created_at: stamp(17 * DAY),
      }),
    );
    writeEvidence(
      dir,
      sb(stories.done),
      evidence("ac-2-3e4f", STORIES.done, "ac-2", {
        kind: "manual_check",
        statement: "Tried a wrong password in staging; the message names the problem",
        stage: "post_merge",
        produced_by: { type: "human", session: null, who: ANA },
        created_at: stamp(11 * DAY),
      }),
    );
  });

  await write(`pf(${STORIES.in_progress}): file sessions and evidence`, ANA, 1 * DAY, (dir) => {
    const s = sb(stories.progress);
    writeSession(
      dir,
      s,
      session(sidCsv, STORIES.in_progress, "t1", KEVIN, 3 * DAY + 130, 100, {
        model: "claude-sonnet-5-5",
        models: [
          model("claude-sonnet-5-5", 126, 412000, 58000, 3900000, 310000, 21000),
          model("claude-opus-5-5", 3, 9000, 2100, 0, 0, 800),
        ],
        plan: `${sidCsv}.plan.md`,
        skills: ["shopify"],
        tools: { bash: 41, edit: 17, read: 63 },
        subagents: 2,
        code: { repo: "api", branch: "s-2b02/t1", base: "9f1c2ab", commits: ["4e7d8f4", "a0b1c2d"], prs: [prCsv] },
        friction: { human_turns: 9, interruptions: 2, tool_errors: 7, permission_denials: 1, compactions: 1, fail_loops: 2 },
        session_notes: "Fixture data lacked multi-currency invoices; built them by hand. The migration tool needed two tries.",
        transcript: { id: "00263458-a18a-4f23-86ee-ae276e32dc31", sha256: "a".repeat(64), bytes: 1843200 },
      }),
    );
    writePlan(
      dir,
      s,
      sidCsv,
      "# Plan: CSV endpoint\n\n1. Add `GET /invoices.csv` behind the finance role.\n2. Stream rows from the `invoices` table, one month at a time.\n3. Cover a month with 214 fixture invoices.\n",
    );
    writeSession(
      dir,
      s,
      session(sidHandoff, STORIES.in_progress, "t3", ANA, 1 * DAY + 200, 140, {
        model: "claude-opus-5-5",
        models: [model("claude-opus-5-5", 74, 260000, 39000, 2100000, 180000, 30000)],
        outcome: "handed_off",
        tools: { bash: 33, edit: 9, read: 28 },
        code: { repo: "api", branch: "s-2b02/t3", base: "4e7d8f4", commits: ["c3d4e5f"], prs: [] },
        friction: { human_turns: 4, interruptions: 1, tool_errors: 12, permission_denials: 0, compactions: 0, fail_loops: 3 },
        session_notes: "The load balancer cuts requests at 60 seconds, so streaming alone is not enough. Needs a change in infra.",
        missing_report_acs: [],
      }),
    );
    writeEvidence(
      dir,
      s,
      evidence("ac-1-4a5b", STORIES.in_progress, "ac-1", {
        statement: "GET /invoices.csv?month=2026-11 returns all 214 fixture invoices",
        repo: "api",
        commit: "4e7d8f4",
        produced_by: { type: "agent", session: sidCsv, who: KEVIN },
        command: "bun test invoices.csv",
        exit_code: 0,
        created_at: stamp(3 * DAY + 40),
      }),
    );
    writeEvidence(
      dir,
      s,
      evidence("ac-1-5c6d", STORIES.in_progress, "ac-1", {
        kind: "ci_run",
        statement: "CI passed on the merged commit",
        repo: "api",
        commit: "4e7d8f4",
        stage: "post_merge",
        produced_by: { type: "ci", session: null, who: "ci@acme.com" },
        artifact: "https://ci.example.com/acme/api/runs/1042",
        confirms: "ac-1-4a5b",
        created_at: stamp(3 * DAY),
      }),
    );
    writeEvidence(
      dir,
      s,
      evidence("ac-4-6e7f", STORIES.in_progress, "ac-4", {
        statement: "A 12,000 invoice month streams in 41 seconds locally",
        repo: "api",
        commit: "c3d4e5f",
        produced_by: { type: "agent", session: sidHandoff, who: ANA },
        command: "bun run bench:csv",
        exit_code: 0,
        created_at: stamp(1 * DAY + 70),
      }),
    );
  });

  await write(`pf(${STORIES.in_review}): file sessions and evidence`, LEE, 5 * HOUR, (dir) => {
    const s = sb(stories.review);
    writeSession(
      dir,
      s,
      session(sidPdf, STORIES.in_review, "t2", LEE, 6 * DAY + 60, 50, {
        model: "claude-haiku-5",
        models: [model("claude-haiku-5", 61, 150000, 19000, 900000, 80000, 0)],
        code: { repo: "web", branch: "s-7a07/t2", base: "55aa77b", commits: ["8d21b60"], prs: [prPdf] },
      }),
    );
    writeSession(
      dir,
      s,
      session(sidReview, STORIES.in_review, "t1", ANA, 7 * HOUR + 90, 80, {
        model: "claude-sonnet-5-5",
        models: [model("claude-sonnet-5-5", 97, 330000, 47000, 3100000, 260000, 15000)],
        tools: { bash: 24, edit: 21, read: 35 },
        code: { repo: "web", branch: "s-7a07/t1", base: "8d21b60", commits: ["ee01f2a"], prs: [prReview] },
        friction: { human_turns: 3, interruptions: 0, tool_errors: 2, permission_denials: 0, compactions: 0, fail_loops: 0 },
      }),
    );
    writeEvidence(
      dir,
      s,
      evidence("ac-1-7a8b", STORIES.in_review, "ac-1", {
        statement: "A 30 line invoice renders on one A4 page",
        repo: "web",
        commit: "ee01f2a",
        produced_by: { type: "agent", session: sidReview, who: ANA },
        command: "bun test pdf-layout",
        exit_code: 0,
        created_at: stamp(7 * HOUR),
      }),
    );
  });

  const live = await withEnv({ PF_NOW: iso(ago(35)), PF_HOST: "kevin-mbp" }, () =>
    startAssignment(factory.dir, {
      story: STORIES.in_progress,
      task: "t2",
      driver: KEVIN,
      worktree: "/Users/kevin/work/api",
      lifetimeMinutes: 120,
      model: "claude-sonnet-5-5",
      acceptedOverlaps: [{ area: "invoices-api", with: TASKS.inactive, by: KEVIN }],
    }),
  );
  const inactive = await withEnv({ PF_NOW: iso(ago(5 * HOUR)), PF_HOST: "ana-desktop" }, () =>
    startAssignment(factory.dir, {
      story: STORIES.in_progress,
      task: "t3",
      driver: ANA,
      worktree: "/home/ana/work/api",
      lifetimeMinutes: 120,
      model: "claude-opus-5-5",
    }),
  );
  if (live.payload.task !== "t2" || inactive.payload.task !== "t3") throw new Error("unexpected assignment payloads");

  const prStates = join(root, "pr-states.json");
  await writeFile(
    prStates,
    `${JSON.stringify({ [prReview]: { state: "open", merged_sha: null } }, null, 2)}\n`,
  );
  return { remote, prStates, stories: STORIES, tasks: TASKS };
}

if (import.meta.main) {
  const dir = process.argv[2];
  if (!dir) {
    console.error("usage: bun scripts/sample-factory.ts <dir>");
    process.exit(2);
  }
  const info = await createSampleFactory(dir);
  console.log(JSON.stringify(info));
}
