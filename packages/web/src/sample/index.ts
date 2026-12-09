import type {
  AcceptedOverlap,
  ActivityEntry,
  DiscoveryExport,
  Evidence,
  ExportAssignment,
  ExportBundle,
  ExportSession,
  FeatureSummary,
  Metrics,
  ModelUsage,
  Overlap,
  ProjectExport,
  Session,
  StoryExport,
  StoryStatus,
  StorySummary,
  TaskStatus,
  TaskSummary,
  TimelineEntry,
  TokenTotals,
} from "@pf/schema";

const GRACE_MS = 5 * 60 * 1000;

interface AssignDef {
  driver: string;
  host: string;
  model: string | null;
  assignedMinAgo: number;
  /** Minutes from `at` until the assignment expires; negative once expired. */
  expiresInMin: number;
  overlaps?: AcceptedOverlap[];
  tookOverFrom?: string;
}

interface TaskDef {
  id: string;
  title: string;
  covers: string[];
  blockedBy?: string[];
  repo: string;
  areas: string[];
  status: TaskStatus;
  body: string;
  closed?: { outcome: "done" | "dropped"; by: string; minAgo: number };
  assign?: AssignDef;
  prs?: { url: string; state: "open" | "draft" | "merged" | "closed" | "unknown"; merged?: string }[];
}

interface SessionDef {
  id: string;
  task: string;
  driver: string;
  models: ModelUsage[];
  endedMinAgo: number;
  activeMinutes: number;
  outcome: Session["outcome"];
  notes: string | null;
  plan?: string;
  rating?: { value: number; note: string | null };
  overlaps?: AcceptedOverlap[];
  tookOverFrom?: string;
  missing?: string[];
  skills?: string[];
  commits?: string[];
  prs?: string[];
  friction?: Partial<Session["friction"]>;
}

interface EvidenceDef {
  id: string;
  ac: string;
  kind: Evidence["kind"];
  statement: string;
  by: "agent" | "ci" | "human";
  session?: string;
  who?: string;
  stage?: Evidence["stage"];
  commit?: string;
  command?: string;
  exit?: number;
  artifact?: string;
  confirms?: string;
  repo?: string;
  minAgo: number;
}

interface StoryDef {
  id: string;
  feature?: string;
  title: string;
  author: string;
  createdDaysAgo: number;
  priority: number;
  status: StoryStatus;
  dependsOn: string[];
  repos: string[];
  discovery: string[];
  body: string;
  openQuestions: string[];
  readyMinAgo: number | null;
  signoffMinAgo?: number;
  cancelledMinAgo?: number;
  acs: { id: string; text: string; verify: "automated" | "manual" }[];
  tasks: TaskDef[];
  planning?: AssignDef;
  sessions: SessionDef[];
  evidence: EvidenceDef[];
}

const KEVIN = "kevin@acme.com";
const ANA = "ana@acme.com";
const LI = "li@acme.com";
const SONNET = "claude-sonnet-5-5";
const OPUS = "claude-opus-5-5";
const CODEX = "gpt-5.1-codex";

const usage = (model: string, requests: number, input: number, output: number, cache_read: number, cache_write: number, reasoning: number): ModelUsage => ({
  model,
  requests,
  input,
  output,
  cache_read,
  cache_write,
  reasoning,
});

/** `targetInDays` counts from the sample's "now"; negative means the date has passed. */
const FEATURES: { id: string; title: string; targetInDays: number | null }[] = [
  { id: "f-accounts", title: "Customer accounts", targetInDays: null },
  { id: "f-invoice-export", title: "Invoice export", targetInDays: 10 },
  { id: "f-reporting", title: "Finance reporting", targetInDays: 24 },
  { id: "f-invoice-documents", title: "Invoice documents", targetInDays: -3 },
];

const DISCOVERY = [
  {
    id: "d-2026-11-20-accounts-workshop",
    title: "Accounts workshop",
    date: "2026-11-20",
    kind: "workshop" as const,
    author: KEVIN,
    stakeholders: [
      { name: "Ana Ruiz", role: "Finance lead" },
      { name: "Marc Dubois", role: "Support" },
    ],
    body: "## Findings\n\nFinance users share one login today.\n\n## Decisions\n\n- Every user gets a personal account.\n\n## Open questions\n\n- Do contractors get accounts?\n",
  },
  {
    id: "d-2026-12-01-billing-interview",
    title: "Billing interview",
    date: "2026-12-01",
    kind: "interview" as const,
    author: KEVIN,
    stakeholders: [{ name: "Ana Ruiz", role: "Finance lead" }],
    body: "## Findings\n\nMonth-end close takes two days because invoices are copied by hand.\n\n## Decisions\n\n- CSV first, PDF later.\n\n## Open questions\n\n- Which currencies are in use?\n",
  },
  {
    id: "d-2026-12-04-currency-research",
    title: "Currency handling research",
    date: "2026-12-04",
    kind: "research" as const,
    author: LI,
    stakeholders: [],
    body: "## Findings\n\nThree currencies cover 97 percent of invoices.\n",
  },
];

const STORIES: StoryDef[] = [
  {
    id: "s-7a07",
    feature: "f-accounts",
    title: "Customer accounts and login",
    author: KEVIN,
    createdDaysAgo: 20,
    priority: 1,
    status: "done",
    dependsOn: [],
    repos: ["api", "web"],
    discovery: ["d-2026-11-20-accounts-workshop"],
    body: "## Context\n\nFinance users share one login. Each user needs a personal account.\n\n## Out of scope\n\nSingle sign-on.\n",
    openQuestions: [],
    readyMinAgo: 60 * 24 * 18,
    signoffMinAgo: 60 * 24 * 2,
    acs: [
      { id: "ac-1", text: "A user can sign in with email and password", verify: "automated" },
      { id: "ac-2", text: "A signed-in user sees only their own invoices", verify: "automated" },
    ],
    tasks: [
      {
        id: "t1",
        title: "Account model and login endpoint",
        covers: ["ac-1"],
        repo: "api",
        areas: ["auth", "database-schema"],
        status: "done",
        body: "Handoff: sessions are stored server side; see `auth/session.ts`.",
        closed: { outcome: "done", by: KEVIN, minAgo: 60 * 24 * 10 },
        prs: [{ url: "https://github.com/acme/api/pull/31", state: "merged", merged: "a1b2c3d" }],
      },
      {
        id: "t2",
        title: "Login screen",
        covers: ["ac-1", "ac-2"],
        blockedBy: ["t1"],
        repo: "web",
        areas: ["auth", "invoices-screen"],
        status: "done",
        body: "Handoff: error copy is in `strings.ts`.",
        closed: { outcome: "done", by: ANA, minAgo: 60 * 24 * 6 },
        prs: [{ url: "https://github.com/acme/web/pull/12", state: "merged", merged: "e4f5a6b" }],
      },
    ],
    sessions: [
      {
        id: "2026-11-28-3f9a1c20",
        task: "t1",
        driver: KEVIN,
        models: [usage(SONNET, 118, 402000, 51000, 3600000, 290000, 18000), usage(OPUS, 3, 9000, 2100, 0, 0, 800)],
        endedMinAgo: 60 * 24 * 10 + 20,
        activeMinutes: 71,
        outcome: "completed",
        notes: "The test database fixture was missing users with expired passwords; built it by hand.",
        plan: "## Plan\n\n1. Add the `accounts` table.\n2. Hash passwords with argon2.\n3. Add `POST /login`.\n",
        rating: { value: 4, note: "Good tests, slow start." },
        commits: ["a1b2c3d"],
        prs: ["https://github.com/acme/api/pull/31"],
        friction: { human_turns: 6, tool_errors: 4, compactions: 1 },
      },
      {
        id: "2026-12-03-b71e90d4",
        task: "t2",
        driver: ANA,
        models: [],
        endedMinAgo: 60 * 24 * 6 + 10,
        activeMinutes: 95,
        outcome: "completed",
        notes: "Done by hand; no agent transcript.",
        commits: ["e4f5a6b"],
        prs: ["https://github.com/acme/web/pull/12"],
        friction: {},
      },
    ],
    evidence: [
      { id: "ac-1-0a11", ac: "ac-1", kind: "test", statement: "POST /login with valid credentials returns 200 and a session cookie", by: "agent", session: "2026-11-28-3f9a1c20", commit: "a1b2c3d", command: "bun test auth", exit: 0, repo: "api", minAgo: 60 * 24 * 10 + 25 },
      { id: "ac-1-0a12", ac: "ac-1", kind: "ci_run", statement: "CI run on main passes the login suite", by: "ci", stage: "post_merge", commit: "a1b2c3d", repo: "api", artifact: "https://github.com/acme/api/actions/runs/9001", minAgo: 60 * 24 * 9, confirms: "ac-1-0a11" },
      { id: "ac-2-0b21", ac: "ac-2", kind: "manual_check", statement: "Signed in as two users; each sees only their invoices", by: "human", who: ANA, stage: "post_merge", commit: "e4f5a6b", repo: "web", minAgo: 60 * 24 * 5 },
    ],
  },
  {
    id: "s-9c09",
    feature: "f-accounts",
    title: "Audit log for invoice edits",
    author: ANA,
    createdDaysAgo: 25,
    priority: 3,
    status: "done",
    dependsOn: [],
    repos: ["api"],
    discovery: [],
    body: "## Context\n\nFinance wants to know who changed an invoice.\n",
    openQuestions: [],
    readyMinAgo: 60 * 24 * 22,
    signoffMinAgo: 60 * 24 * 12,
    acs: [{ id: "ac-1", text: "Every invoice edit is recorded with user and time", verify: "automated" }],
    tasks: [
      {
        id: "t1",
        title: "Audit table and hooks",
        covers: ["ac-1"],
        repo: "api",
        areas: ["database-schema"],
        status: "done",
        body: "",
        closed: { outcome: "done", by: ANA, minAgo: 60 * 24 * 14 },
        prs: [{ url: "https://github.com/acme/api/pull/22", state: "merged", merged: "c0ffee1" }],
      },
    ],
    sessions: [],
    evidence: [
      { id: "ac-1-0c31", ac: "ac-1", kind: "ci_run", statement: "CI passes the audit suite", by: "ci", stage: "post_merge", commit: "c0ffee1", repo: "api", minAgo: 60 * 24 * 13 },
    ],
  },
  {
    id: "s-5e05",
    feature: "f-invoice-export",
    title: "Invoice data model",
    author: KEVIN,
    createdDaysAgo: 9,
    priority: 0,
    status: "in_progress",
    dependsOn: ["s-7a07"],
    repos: ["api"],
    discovery: ["d-2026-12-01-billing-interview", "d-2026-12-04-currency-research"],
    body: "## Context\n\nInvoices, line items and their currency need a model the CSV export, the PDF layout and reminders can share.\n\n## Out of scope\n\n- Tax rules per country.\n",
    openQuestions: ["Do credit notes share the invoice table?"],
    readyMinAgo: 60 * 24 * 7,
    acs: [
      { id: "ac-1", text: "Invoices store a customer, a currency and line items", verify: "automated" },
      { id: "ac-2", text: "Amounts are stored as integer minor units", verify: "automated" },
      { id: "ac-3", text: "Importing 10,000 invoices takes under 30 seconds", verify: "manual" },
    ],
    tasks: [
      {
        id: "t1",
        title: "Schema migration",
        covers: ["ac-1", "ac-2"],
        repo: "api",
        areas: ["database-schema"],
        status: "done",
        body: "Handoff: the migration is reversible. Run `bun db:migrate` before the repository tests.",
        closed: { outcome: "done", by: KEVIN, minAgo: 60 * 30 },
        prs: [{ url: "https://github.com/acme/api/pull/41", state: "merged", merged: "4e7d8f4" }],
      },
      {
        id: "t2",
        title: "Invoice repository",
        covers: ["ac-1", "ac-2"],
        blockedBy: ["t1"],
        repo: "api",
        areas: ["invoices-api", "database-schema"],
        status: "assigned",
        body: "Handoff from t1: use the `Money` helper from `lib/money.ts`; never round in SQL.",
        assign: {
          driver: KEVIN,
          host: "kevins-mbp",
          model: SONNET,
          assignedMinAgo: 47,
          expiresInMin: 73,
          overlaps: [{ area: "database-schema", with: "s-6f06/t3", by: KEVIN }],
        },
        prs: [{ url: "https://github.com/acme/api/pull/44", state: "draft" }],
      },
      {
        id: "t3",
        title: "Money rounding rules",
        covers: ["ac-2"],
        blockedBy: ["t2"],
        repo: "api",
        areas: ["invoices-api"],
        status: "blocked",
        body: "",
      },
      {
        id: "t4",
        title: "Legacy CSV import",
        covers: [],
        repo: "api",
        areas: ["infra"],
        status: "dropped",
        body: "Dropped: covered by the cancelled legacy import story.",
        closed: { outcome: "dropped", by: KEVIN, minAgo: 60 * 24 * 3 },
      },
      {
        id: "t5",
        title: "Import performance check",
        covers: ["ac-3"],
        blockedBy: ["t3"],
        repo: "api",
        areas: ["database-schema", "infra"],
        status: "blocked",
        body: "",
      },
    ],
    sessions: [
      {
        id: "2026-12-07-5d2c88a1",
        task: "t1",
        driver: KEVIN,
        models: [usage(SONNET, 126, 412000, 58000, 3900000, 310000, 21000), usage(OPUS, 3, 9000, 2100, 0, 0, 800)],
        endedMinAgo: 60 * 30 + 15,
        activeMinutes: 52,
        outcome: "completed",
        notes: "Fixture data lacked multi-currency invoices; built them by hand.",
        plan: "## Plan\n\n1. Write the migration for `invoices` and `invoice_lines`.\n2. Add fixtures.\n3. Verify the rollback.\n",
        rating: { value: 5, note: null },
        skills: ["shopify"],
        commits: ["4e7d8f4"],
        prs: ["https://github.com/acme/api/pull/41"],
        friction: { human_turns: 9, interruptions: 2, tool_errors: 7, permission_denials: 1, compactions: 1, fail_loops: 2 },
      },
    ],
    evidence: [
      { id: "ac-1-9c2e", ac: "ac-1", kind: "test", statement: "Migration creates invoices and invoice_lines with the expected columns", by: "agent", session: "2026-12-07-5d2c88a1", commit: "4e7d8f4", command: "bun test db/migrations", exit: 0, repo: "api", minAgo: 60 * 30 + 20 },
      { id: "ac-1-9c2f", ac: "ac-1", kind: "ci_run", statement: "CI run for pull request 41 passes", by: "ci", commit: "4e7d8f4", repo: "api", artifact: "https://github.com/acme/api/actions/runs/9120", minAgo: 60 * 30 + 5, confirms: "ac-1-9c2e" },
      { id: "ac-2-9d01", ac: "ac-2", kind: "screenshot", statement: "Amount columns are integer minor units in the schema dump", by: "agent", session: "2026-12-07-5d2c88a1", commit: "4e7d8f4", repo: "api", artifact: "evidence/files/ac-2-9d01.png", minAgo: 60 * 30 + 18 },
    ],
  },
  {
    id: "s-6f06",
    title: "Email reminders for overdue invoices",
    author: ANA,
    createdDaysAgo: 8,
    priority: 2,
    status: "in_progress",
    dependsOn: [],
    repos: ["api", "web"],
    discovery: ["d-2026-12-01-billing-interview"],
    body: "## Context\n\nFinance chases overdue invoices by hand.\n\n## Out of scope\n\nSMS reminders.\n",
    openQuestions: [],
    readyMinAgo: 60 * 24 * 6,
    acs: [
      { id: "ac-1", text: "A reminder email is sent 3 days after the due date", verify: "automated" },
      { id: "ac-2", text: "The reminder text can be edited per customer", verify: "manual" },
    ],
    tasks: [
      {
        id: "t1",
        title: "Reminder scheduler",
        covers: ["ac-1"],
        repo: "api",
        areas: ["email", "invoices-api"],
        status: "done",
        body: "",
        closed: { outcome: "done", by: ANA, minAgo: 60 * 24 * 2 },
        prs: [{ url: "https://github.com/acme/api/pull/38", state: "merged", merged: "7b7b7b7" }],
      },
      {
        id: "t2",
        title: "Reminder settings screen",
        covers: ["ac-2"],
        blockedBy: ["t1"],
        repo: "web",
        areas: ["invoices-screen"],
        status: "in_review",
        body: "Handoff: waiting on design review of the form layout.",
        prs: [
          { url: "https://github.com/acme/web/pull/19", state: "open" },
          { url: "https://github.com/acme/web/pull/20", state: "draft" },
        ],
      },
      {
        id: "t3",
        title: "Bounce handling",
        covers: ["ac-1"],
        blockedBy: ["t1"],
        repo: "api",
        areas: ["email", "database-schema"],
        status: "inactive",
        body: "Handoff: the bounce webhook payload is in `docs/bounces.md`.",
        assign: { driver: ANA, host: "ana-air", model: CODEX, assignedMinAgo: 60 * 5, expiresInMin: -180 },
      },
      {
        id: "t4",
        title: "Reminder email template",
        covers: ["ac-1"],
        repo: "api",
        areas: ["email"],
        status: "open",
        body: "",
      },
    ],
    sessions: [
      {
        id: "2026-12-07-91ab7c3e",
        task: "t1",
        driver: ANA,
        models: [usage(CODEX, 84, 260000, 41000, 1900000, 0, 12000)],
        endedMinAgo: 60 * 24 * 2 + 30,
        activeMinutes: 64,
        outcome: "completed",
        notes: "The mail sandbox rejected every message until the sender domain was configured.",
        plan: "## Plan\n\nA cron job scans overdue invoices and queues messages.\n",
        commits: ["7b7b7b7"],
        prs: ["https://github.com/acme/api/pull/38"],
        friction: { human_turns: 3, tool_errors: 11, fail_loops: 3 },
      },
      {
        id: "2026-12-08-c4d5e6f7",
        task: "t3",
        driver: ANA,
        models: [usage(CODEX, 31, 98000, 12000, 640000, 0, 3000)],
        endedMinAgo: 60 * 8,
        activeMinutes: 22,
        outcome: "abandoned",
        notes: "Stopped when the laptop went to sleep; webhook parsing is half done.",
        friction: { interruptions: 1 },
      },
      {
        id: "2026-12-08-1a2b3c4d",
        task: "t2",
        driver: LI,
        models: [usage(SONNET, 52, 150000, 22000, 1100000, 80000, 6000), usage(OPUS, 6, 21000, 4000, 0, 0, 1500)],
        endedMinAgo: 60 * 6,
        activeMinutes: 48,
        outcome: "completed",
        notes: null,
        rating: { value: 3, note: "Needed two corrections on the form layout." },
        overlaps: [{ area: "invoices-screen", with: "s-3c03/t1", by: LI }],
        prs: ["https://github.com/acme/web/pull/19", "https://github.com/acme/web/pull/20"],
        missing: ["ac-2"],
        friction: { human_turns: 5, tool_errors: 2 },
      },
    ],
    evidence: [
      { id: "ac-1-1e01", ac: "ac-1", kind: "test", statement: "Reminder is queued exactly 3 days after the due date", by: "agent", session: "2026-12-07-91ab7c3e", commit: "7b7b7b7", command: "bun test reminders", exit: 0, repo: "api", minAgo: 60 * 24 * 2 + 35 },
    ],
  },
  {
    id: "s-8d08",
    feature: "f-reporting",
    title: "Customer statement page",
    author: KEVIN,
    createdDaysAgo: 12,
    priority: 2,
    status: "in_review",
    dependsOn: ["s-7a07"],
    repos: ["web"],
    discovery: [],
    body: "## Context\n\nCustomers ask for a printable statement of all invoices.\n",
    openQuestions: [],
    readyMinAgo: 60 * 24 * 9,
    acs: [
      { id: "ac-1", text: "The statement lists all invoices of the selected quarter", verify: "automated" },
      { id: "ac-2", text: "The statement prints on one A4 page per 30 invoices", verify: "manual" },
    ],
    tasks: [
      {
        id: "t1",
        title: "Statement page",
        covers: ["ac-1"],
        repo: "web",
        areas: ["invoices-screen"],
        status: "in_review",
        body: "Handoff: the print stylesheet is in `statement.print.css`.",
        prs: [{ url: "https://github.com/acme/web/pull/17", state: "open" }],
      },
      {
        id: "t2",
        title: "Print stylesheet",
        covers: ["ac-2"],
        repo: "web",
        areas: ["invoices-screen"],
        status: "done",
        body: "",
        closed: { outcome: "done", by: KEVIN, minAgo: 60 * 20 },
        prs: [{ url: "https://github.com/acme/web/pull/16", state: "merged", merged: "99aa00b" }],
      },
    ],
    sessions: [
      {
        id: "2026-12-08-aa11bb22",
        task: "t1",
        driver: KEVIN,
        models: [usage(SONNET, 77, 240000, 36000, 2100000, 150000, 9000)],
        endedMinAgo: 60 * 3,
        activeMinutes: 58,
        outcome: "completed",
        notes: "The date picker library has no quarter mode; wrote a small one.",
        plan: "## Plan\n\nBuild the page from the existing invoice query.\n",
        prs: ["https://github.com/acme/web/pull/17"],
        friction: { human_turns: 4, tool_errors: 3 },
      },
    ],
    evidence: [
      { id: "ac-1-2f01", ac: "ac-1", kind: "test", statement: "Statement for 2026-Q3 lists the 214 fixture invoices", by: "agent", session: "2026-12-08-aa11bb22", commit: "55cc66d", command: "bun test statement", exit: 0, repo: "web", minAgo: 60 * 3 + 5 },
      { id: "ac-2-2f02", ac: "ac-2", kind: "recording", statement: "Print preview shows one page for 30 invoices", by: "human", who: KEVIN, commit: "99aa00b", repo: "web", artifact: "evidence/files/ac-2-2f02.webm", minAgo: 60 * 19 },
    ],
  },
  {
    id: "s-4d04",
    feature: "f-invoice-export",
    title: "Export invoices as CSV",
    author: KEVIN,
    createdDaysAgo: 7,
    priority: 2,
    status: "blocked",
    dependsOn: ["s-5e05"],
    repos: ["api", "web"],
    discovery: ["d-2026-12-01-billing-interview"],
    body: "## Context\n\nA finance user needs all invoices of a month as CSV for the accountants.\n\n## Out of scope\n\nExcel files.\n",
    openQuestions: ["Which delimiter do the accountants expect?", "Should credit notes appear in the file?"],
    readyMinAgo: 60 * 24 * 4,
    acs: [
      { id: "ac-1", text: "A finance user can download all invoices of a month as CSV", verify: "automated" },
      { id: "ac-2", text: "Amounts use the customer's currency and two decimals", verify: "automated" },
    ],
    tasks: [
      {
        id: "t1",
        title: "CSV endpoint",
        covers: ["ac-1", "ac-2"],
        repo: "api",
        areas: ["invoices-api"],
        status: "blocked",
        body: "",
      },
      {
        id: "t2",
        title: "Download button",
        covers: ["ac-1"],
        blockedBy: ["t1"],
        repo: "web",
        areas: ["invoices-screen"],
        status: "blocked",
        body: "",
      },
    ],
    sessions: [],
    evidence: [],
  },
  {
    id: "s-fa0f",
    feature: "f-reporting",
    title: "Finance dashboard",
    author: ANA,
    createdDaysAgo: 5,
    priority: 3,
    status: "blocked",
    dependsOn: ["s-4d04", "s-8d08"],
    repos: ["web"],
    discovery: [],
    body: "## Context\n\nOne screen with open, overdue and paid totals.\n",
    openQuestions: [],
    readyMinAgo: 60 * 24 * 2,
    acs: [{ id: "ac-1", text: "The dashboard shows totals per status and currency", verify: "manual" }],
    tasks: [
      { id: "t1", title: "Totals tiles", covers: ["ac-1"], repo: "web", areas: ["reporting", "invoices-screen"], status: "blocked", body: "" },
    ],
    sessions: [],
    evidence: [],
  },
  {
    id: "s-3c03",
    feature: "f-invoice-documents",
    title: "Invoice PDF layout",
    author: LI,
    createdDaysAgo: 4,
    priority: 1,
    status: "ready",
    dependsOn: [],
    repos: ["web", "api"],
    discovery: ["d-2026-12-01-billing-interview"],
    body: "## Context\n\nInvoices sent to customers need a branded PDF.\n\n## Out of scope\n\nLocalised templates.\n",
    openQuestions: [],
    readyMinAgo: 60 * 24,
    acs: [
      { id: "ac-1", text: "The PDF shows the company logo, address and line items", verify: "manual" },
      { id: "ac-2", text: "The PDF opens in common viewers without warnings", verify: "manual" },
    ],
    planning: { driver: LI, host: "li-desktop", model: SONNET, assignedMinAgo: 6, expiresInMin: 14 },
    tasks: [
      {
        id: "t1",
        title: "PDF renderer",
        covers: ["ac-1"],
        repo: "api",
        areas: ["invoices-api", "invoices-screen"],
        status: "open",
        body: "",
      },
      {
        id: "t2",
        title: "Preview in the invoice screen",
        covers: ["ac-1", "ac-2"],
        blockedBy: ["t1"],
        repo: "web",
        areas: ["invoices-screen"],
        status: "blocked",
        body: "",
      },
    ],
    sessions: [],
    evidence: [],
  },
  {
    id: "s-d001",
    feature: "f-invoice-documents",
    title: "Multi-currency invoices",
    author: LI,
    createdDaysAgo: 2,
    priority: 2,
    status: "draft",
    dependsOn: [],
    repos: ["api"],
    discovery: ["d-2026-12-04-currency-research"],
    body: "## Context\n\nThree currencies cover almost all invoices. Exchange rates are not decided.\n",
    openQuestions: ["Which exchange rate source do we use?"],
    readyMinAgo: null,
    acs: [],
    tasks: [],
    sessions: [],
    evidence: [],
  },
  {
    id: "s-ca0a",
    title: "Legacy invoice import",
    author: KEVIN,
    createdDaysAgo: 18,
    priority: 4,
    status: "cancelled",
    dependsOn: [],
    repos: ["api"],
    discovery: [],
    body: "## Context\n\nCancelled: the old system is retired.\n",
    openQuestions: [],
    readyMinAgo: 60 * 24 * 15,
    cancelledMinAgo: 60 * 24 * 3,
    acs: [{ id: "ac-1", text: "Legacy invoices appear in the new system", verify: "manual" }],
    tasks: [],
    sessions: [],
    evidence: [],
  },
];

const ACTIVITY: { minAgo: number; author: string; subject: string }[] = [
  { minAgo: 6, author: LI, subject: "pf(s-3c03/_plan): start planning" },
  { minAgo: 47, author: KEVIN, subject: "pf(s-5e05/t2): start task" },
  { minAgo: 60 * 3, author: KEVIN, subject: "pf(s-8d08/t1): finish task, outcome completed" },
  { minAgo: 60 * 3 + 5, author: KEVIN, subject: "pf(s-8d08/t1): add evidence ac-1-2f01" },
  { minAgo: 60 * 6, author: LI, subject: "pf(s-6f06/t2): finish task, outcome completed" },
  { minAgo: 60 * 8, author: ANA, subject: "pf(s-6f06/t3): finish task, outcome abandoned" },
  { minAgo: 60 * 19, author: KEVIN, subject: "pf(s-8d08/t2): add evidence ac-2-2f02" },
  { minAgo: 60 * 20, author: KEVIN, subject: "pf(s-8d08/t2): close task as done" },
  { minAgo: 60 * 30, author: KEVIN, subject: "pf(s-5e05/t1): close task as done" },
  { minAgo: 60 * 30 + 15, author: KEVIN, subject: "pf(s-5e05/t1): finish task, outcome completed" },
  { minAgo: 60 * 24 * 2, author: KEVIN, subject: "pf(s-7a07): sign off story" },
  { minAgo: 60 * 24 * 3, author: KEVIN, subject: "pf(s-ca0a): cancel story" },
];

function overlapKey(s: string, t: string): string {
  return `${s}/${t}`;
}

export function buildSample(at: Date): ExportBundle {
  const t0 = at.getTime();
  const iso = (minAgo: number): string => new Date(t0 - minAgo * 60000).toISOString().replace(/\.\d+Z$/, "Z");
  const day = (daysAgo: number): string => iso(daysAgo * 24 * 60).slice(0, 10);
  const features: FeatureSummary[] = FEATURES.map((f) => ({ id: f.id, title: f.title, target_date: f.targetInDays === null ? null : day(-f.targetInDays) })).sort(
    (a, b) => (a.target_date ?? "9999").localeCompare(b.target_date ?? "9999") || a.title.localeCompare(b.title),
  );
  const generated_at = iso(0);

  const assignmentOf = (story: string, task: string, def: AssignDef): ExportAssignment => {
    const expires = t0 + def.expiresInMin * 60000;
    return {
      story,
      task,
      planning: task === "_plan",
      driver: def.driver,
      host: def.host,
      model: def.model,
      assigned_at: iso(def.assignedMinAgo),
      expires_at: new Date(expires).toISOString().replace(/\.\d+Z$/, "Z"),
      inactive: t0 > expires + GRACE_MS,
      took_over_from: def.tookOverFrom ?? null,
      accepted_overlaps: def.overlaps ?? [],
    };
  };

  const busy: { story: string; task: string; areas: string[]; driver: string }[] = [];
  for (const s of STORIES) {
    for (const t of s.tasks) {
      if (t.status === "assigned" || t.status === "inactive") busy.push({ story: s.id, task: t.id, areas: t.areas, driver: t.assign?.driver ?? "" });
    }
  }
  const overlapsOf = (story: string, task: TaskDef): Overlap[] => {
    const out: Overlap[] = [];
    if (task.closed) return out;
    for (const b of busy) {
      if (overlapKey(b.story, b.task) === overlapKey(story, task.id)) continue;
      for (const area of task.areas) if (b.areas.includes(area)) out.push({ area, with: overlapKey(b.story, b.task), driver: b.driver });
    }
    return out;
  };

  const assignments: ExportAssignment[] = [];
  const stories: StorySummary[] = [];
  const exports: Record<string, StoryExport> = {};
  const tokensByModel = new Map<string, ModelUsage>();
  const tokensByStory: { story: string; total: number }[] = [];
  const tokensByDriver = new Map<string, number>();
  const sessionsByOutcome: Record<string, number> = {};
  const sessionMetrics: Metrics["sessions"] = [];
  const unverified: string[] = [];
  const readyToDone: Metrics["ready_to_done_seconds"] = [];

  for (const s of STORIES) {
    const evidence: Evidence[] = s.evidence.map((e) => ({
      schema: 1,
      id: e.id,
      story: s.id,
      ac: e.ac,
      kind: e.kind,
      statement: e.statement,
      repo: e.repo ?? null,
      commit: e.commit ?? null,
      stage: e.stage ?? "pre_merge",
      produced_by: { type: e.by, session: e.session ?? null, who: e.who ?? null },
      command: e.command ?? null,
      exit_code: e.exit ?? null,
      output_sha256: e.command ? "0".repeat(64) : null,
      artifact: e.artifact ?? null,
      confirms: e.confirms ?? null,
      created_at: iso(e.minAgo),
    }));

    const acState = (ac: string): "none" | "reported" | "verified" => {
      const items = evidence.filter((e) => e.ac === ac);
      if (items.some((e) => e.produced_by.type === "ci" || e.produced_by.type === "human")) return "verified";
      return items.some((e) => e.produced_by.type === "agent") ? "reported" : "none";
    };
    const acs = s.acs.map((criterion) => ({ criterion, state: acState(criterion.id), evidence: evidence.filter((e) => e.ac === criterion.id) }));
    const ac_states = { none: 0, reported: 0, verified: 0 };
    for (const a of acs) ac_states[a.state] += 1;
    if (ac_states.reported > 0) unverified.push(s.id);

    const sessions: ExportSession[] = s.sessions.map((d) => {
      const rec: Session = {
        schema: 1,
        id: d.id,
        story: s.id,
        task: d.task,
        driver: d.driver,
        model: d.models.length === 0 ? null : [...d.models].sort((a, b) => b.requests - a.requests)[0]?.model ?? null,
        assignment: {
          assigned_at: iso(d.endedMinAgo + d.activeMinutes + 4),
          finished_at: iso(d.endedMinAgo),
          took_over_from: d.tookOverFrom ?? null,
          accepted_overlaps: d.overlaps ?? [],
        },
        started_at: d.models.length === 0 ? null : iso(d.endedMinAgo + d.activeMinutes + 2),
        ended_at: d.models.length === 0 ? null : iso(d.endedMinAgo + 1),
        active_seconds: d.activeMinutes * 60,
        outcome: d.outcome,
        models: d.models,
        plan: d.plan ? `${d.id}.plan.md` : null,
        skills: d.skills ?? [],
        tools: d.models.length === 0 ? {} : { bash: 41, edit: 17, read: 63 },
        subagents: d.models.length > 1 ? 2 : 0,
        code: {
          repo: s.tasks.find((t) => t.id === d.task)?.repo ?? null,
          branch: `${s.id}/${d.task}`,
          base: "9f1c2ab",
          commits: d.commits ?? [],
          prs: d.prs ?? [],
        },
        friction: { human_turns: 0, interruptions: 0, tool_errors: 0, permission_denials: 0, compactions: 0, fail_loops: 0, ...d.friction },
        session_notes: d.notes,
        missing_report_acs: d.missing ?? [],
        transcript: d.models.length === 0 ? null : { id: `${d.id.slice(-8)}-a18a-4f23-86ee-ae276e32dc31`, sha256: "a".repeat(64), bytes: 1843200 },
      };
      sessionsByOutcome[d.outcome] = (sessionsByOutcome[d.outcome] ?? 0) + 1;
      sessionMetrics.push({
        session: d.id,
        story: s.id,
        task: d.task,
        driver: d.driver,
        model: rec.model,
        outcome: d.outcome,
        ended_at: rec.ended_at,
        active_seconds: rec.active_seconds,
        tokens: d.models.reduce((n, m) => n + m.input + m.output + m.cache_read + m.cache_write + m.reasoning, 0),
        friction: rec.friction,
      });
      return {
        record: rec,
        plan_text: d.plan ?? null,
        human_rating: d.rating?.value ?? null,
        human_note: d.rating?.note ?? null,
      };
    });

    const tokens: TokenTotals = { input: 0, output: 0, cache_read: 0, cache_write: 0, reasoning: 0, total: 0 };
    const friction = { human_turns: 0, interruptions: 0, tool_errors: 0, permission_denials: 0, compactions: 0, fail_loops: 0 };
    let active_seconds = 0;
    for (const x of sessions) {
      active_seconds += x.record.active_seconds;
      for (const k of Object.keys(friction) as (keyof typeof friction)[]) friction[k] += x.record.friction[k];
      for (const m of x.record.models) {
        tokens.input += m.input;
        tokens.output += m.output;
        tokens.cache_read += m.cache_read;
        tokens.cache_write += m.cache_write;
        tokens.reasoning += m.reasoning;
        const total = m.input + m.output + m.cache_read + m.cache_write + m.reasoning;
        tokens.total += total;
        tokensByDriver.set(x.record.driver, (tokensByDriver.get(x.record.driver) ?? 0) + total);
        const agg = tokensByModel.get(m.model) ?? usage(m.model, 0, 0, 0, 0, 0, 0);
        agg.requests += m.requests;
        agg.input += m.input;
        agg.output += m.output;
        agg.cache_read += m.cache_read;
        agg.cache_write += m.cache_write;
        agg.reasoning += m.reasoning;
        tokensByModel.set(m.model, agg);
      }
    }
    if (tokens.total > 0) tokensByStory.push({ story: s.id, total: tokens.total });
    if (s.signoffMinAgo !== undefined && s.readyMinAgo !== null) readyToDone.push({ story: s.id, seconds: (s.readyMinAgo - s.signoffMinAgo) * 60 });

    const storyStatus = s.status;
    const storyLive = storyStatus === "ready" || storyStatus === "in_progress" || storyStatus === "in_review";
    const taskSummaries: TaskSummary[] = s.tasks.map((t) => {
      const assignment = t.assign ? assignmentOf(s.id, t.id, t.assign) : null;
      if (assignment) assignments.push(assignment);
      return {
        id: t.id,
        title: t.title,
        status: t.status,
        covers: t.covers,
        blocked_by: t.blockedBy ?? [],
        repo: t.repo,
        impacted_areas: t.areas,
        ready_to_start: t.status === "open" && storyLive,
        overlaps: overlapsOf(s.id, t),
        assignment,
        prs: (t.prs ?? []).map((p) => ({ url: p.url, state: p.state, merged_sha: p.merged ?? null })),
      };
    });
    if (s.planning) assignments.push(assignmentOf(s.id, "_plan", s.planning));

    const blockedBy = s.dependsOn.filter((d) => STORIES.find((x) => x.id === d)?.status !== "done");
    const lastTimes = [...s.evidence.map((e) => e.minAgo), ...s.sessions.map((x) => x.endedMinAgo), ...s.tasks.flatMap((t) => (t.assign ? [t.assign.assignedMinAgo] : []))];
    const last_activity = lastTimes.length === 0 ? null : iso(Math.min(...lastTimes));

    const dor = [
      { label: "At least one acceptance criterion", passed: s.acs.length > 0 },
      { label: "Every acceptance criterion has a verify mode", passed: s.acs.every((a) => a.verify) },
    ];
    stories.push({
      id: s.id,
      title: s.title,
      feature: s.feature ?? null,
      priority: s.priority,
      status: storyStatus,
      depends_on: s.dependsOn,
      blocked_by_stories: blockedBy,
      repos: s.repos,
      ac_states,
      open_questions: s.openQuestions.length,
      definition_of_ready: dor,
      tokens,
      session_count: sessions.length,
      active_seconds,
      friction,
      done_at: s.signoffMinAgo === undefined ? null : iso(s.signoffMinAgo),
      last_activity,
      tasks: taskSummaries,
    });

    const allClosed = s.tasks.length > 0 && s.tasks.every((t) => t.closed);
    const allMerged = s.tasks.every((t) => (t.prs ?? []).every((p) => p.merged));
    const dod = [
      { label: "Every task is closed", passed: allClosed },
      { label: "Every pull request is merged", passed: allMerged && s.tasks.length > 0 },
      {
        label: "Every acceptance criterion is verified after merge",
        passed: s.acs.length > 0 && s.acs.every((a) => evidence.some((e) => e.ac === a.id && e.stage === "post_merge" && e.produced_by.type !== "agent")),
      },
      { label: "Signed off by a driver", passed: s.signoffMinAgo !== undefined },
    ];

    const timeline: { min: number; kind: string; text: string }[] = [];
    if (s.readyMinAgo !== null) timeline.push({ min: s.readyMinAgo, kind: "ready", text: `Marked ready by ${s.author}` });
    for (const t of s.tasks) {
      if (t.assign) timeline.push({ min: t.assign.assignedMinAgo, kind: "assignment", text: `${t.assign.driver} started ${t.id}` });
      if (t.closed) timeline.push({ min: t.closed.minAgo, kind: "task", text: `${t.id} closed as ${t.closed.outcome} by ${t.closed.by}` });
    }
    for (const x of s.sessions) timeline.push({ min: x.endedMinAgo, kind: "session", text: `Session ${x.id} on ${x.task} ended: ${x.outcome}` });
    for (const e of s.evidence) timeline.push({ min: e.minAgo, kind: "evidence", text: `Evidence ${e.id} for ${e.ac} from ${e.by}` });
    if (s.signoffMinAgo !== undefined) timeline.push({ min: s.signoffMinAgo, kind: "signoff", text: "Signed off by kevin@acme.com" });
    if (s.cancelledMinAgo !== undefined) timeline.push({ min: s.cancelledMinAgo, kind: "cancelled", text: "Cancelled by kevin@acme.com" });
    const timelineOut: TimelineEntry[] = timeline.sort((a, b) => b.min - a.min).map((e) => ({ at: iso(e.min), kind: e.kind, text: e.text }));

    const story: StoryExport = {
      schema_version: 1,
      generated_at,
      id: s.id,
      title: s.title,
      feature: s.feature ?? null,
      author: s.author,
      created: day(s.createdDaysAgo),
      priority: s.priority,
      status: storyStatus,
      depends_on: s.dependsOn,
      blocked_by_stories: blockedBy,
      repos: s.repos,
      discovery: s.discovery.map((id) => {
        const d = DISCOVERY.find((x) => x.id === id);
        if (!d) throw new Error(`unknown discovery record ${id}`);
        return { id: d.id, title: d.title, date: d.date, kind: d.kind };
      }),
      body: s.body,
      open_questions: s.openQuestions,
      ready: s.readyMinAgo === null ? null : { by: s.author, at: iso(s.readyMinAgo) },
      signoff: s.signoffMinAgo === undefined ? null : { by: KEVIN, at: iso(s.signoffMinAgo) },
      cancelled: s.cancelledMinAgo === undefined ? null : { by: KEVIN, at: iso(s.cancelledMinAgo) },
      definition_of_ready: dor,
      definition_of_done: dod,
      acceptance: acs,
      tasks: s.tasks.map((t, i) => ({
        summary: taskSummaries[i] as TaskSummary,
        body: t.body,
        closed: t.closed ? { at: iso(t.closed.minAgo), by: t.closed.by, outcome: t.closed.outcome } : null,
      })),
      sessions,
      timeline: timelineOut,
    };
    exports[s.id] = story;
  }

  const activity: ActivityEntry[] = ACTIVITY.map((a, i) => ({ at: iso(a.minAgo), author: a.author, subject: a.subject, commit: `${(0xabc000 + i * 7919).toString(16).padStart(7, "0")}` }));
  const inactiveCount = assignments.filter((a) => a.inactive).length;

  const project: ProjectExport = {
    schema_version: 1,
    generated_at,
    factory_commit: "d3adbeef0123456789abcdef0123456789abcdef",
    project: {
      name: "Acme billing",
      repos: ["api", "web", "infra"],
      areas: [
        { name: "infra", description: "Terraform and deployment" },
        { name: "database-schema", paths: ["db/migrations/**"] },
        { name: "invoices-api" },
        { name: "invoices-screen" },
        { name: "auth" },
        { name: "email" },
      ],
    },
    features,
    stories,
    assignments,
    activity,
    metrics: {
      tokens_by_model: [...tokensByModel.values()],
      tokens_by_story: tokensByStory,
      tokens_by_driver: [...tokensByDriver].map(([driver, total]) => ({ driver, total })),
      ready_to_done_seconds: readyToDone,
      sessions_by_outcome: sessionsByOutcome,
      sessions: sessionMetrics,
      stories_with_unverified_acs: unverified,
      inactive_assignments: inactiveCount,
    },
    problems: [{ path: "stories/s-6f06-email-reminders/tasks/t3.md", message: 'Unknown impacted area "emails"', severity: "warning" }],
  };

  const discovery: DiscoveryExport = {
    schema_version: 1,
    generated_at,
    records: DISCOVERY.map((d) => ({ ...d, stories: STORIES.filter((s) => s.discovery.includes(d.id)).map((s) => s.id) })),
  };

  return { project, stories: exports, discovery };
}
