import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// The fork's Postgres journal before upstream v0.1.35 was merged (c1f20f60).
// That sync appended 0058–0061 and left every earlier entry and SQL file as
// they were. A database that already applied this tag is the pre-sync ledger.
export const PRE_SYNC_FORK_TAG = "0057_report_skills_outdated";

// Columns introduced by the upgrade. Fixture inserts on the pre-sync ledger
// must not mention them: those columns do not exist until 0058–0061 run.
export const UPGRADE_ONLY_COLUMNS = [
  "currency",
  "last_project_id",
  "seo_wrapped_seen_at",
  "platform",
  "platform_handle",
] as const;

export type JournalEntry = {
  idx: number;
  version: string;
  when: number;
  tag: string;
  breakpoints: boolean;
};

export type PgJournal = {
  version: string;
  dialect: string;
  entries: JournalEntry[];
};

export type FixtureTenant = {
  userId: string;
  name: string;
  email: string;
  orgId: string;
  orgName: string;
  slug: string;
  memberId: string;
  projectId: string;
  projectName: string;
  domain: string;
  sessionId: string;
  sessionToken: string;
  gscId: string;
  siteUrl: string;
  addedProjectName: string;
  addedDomain: string;
};

// Synthetic rows only. example.com is documentation space and is never fetched.
export const FIXTURE_TENANTS: readonly FixtureTenant[] = [
  {
    userId: "user_qa_a",
    name: "Tenant A",
    email: "tenant-a@fixture-qa.example.com",
    orgId: "org_qa_a",
    orgName: "Fixture Org A",
    slug: "fixture-org-a",
    memberId: "member_qa_a",
    projectId: "project_qa_a",
    projectName: "Fixture A",
    domain: "fixture-a.example.com",
    sessionId: "session_qa_a",
    sessionToken: "qa-session-tenant-a",
    gscId: "gsc_qa_a",
    siteUrl: "https://fixture-a.example.com/",
    addedProjectName: "Added A",
    addedDomain: "added-a.example.com",
  },
  {
    userId: "user_qa_b",
    name: "Tenant B",
    email: "tenant-b@fixture-qa.example.com",
    orgId: "org_qa_b",
    orgName: "Fixture Org B",
    slug: "fixture-org-b",
    memberId: "member_qa_b",
    projectId: "project_qa_b",
    projectName: "Fixture B",
    domain: "fixture-b.example.com",
    sessionId: "session_qa_b",
    sessionToken: "qa-session-tenant-b",
    gscId: "gsc_qa_b",
    siteUrl: "https://fixture-b.example.com/",
    addedProjectName: "Added B",
    addedDomain: "added-b.example.com",
  },
];

type SqlStatement = { text: string; values: (string | number | boolean)[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

// Drizzle tags are a single filename, like `0057_report_skills_outdated`.
// Path separators and `..` are rejected so a tampered journal cannot make
// `cpSync` read or overwrite `.sql` files outside the migration directory.
const MIGRATION_TAG = /^[0-9]{4}_[a-z0-9_]+$/;

function isSafeMigrationTag(tag: unknown): tag is string {
  return (
    typeof tag === "string" &&
    MIGRATION_TAG.test(tag) &&
    !tag.includes("..") &&
    !tag.includes("/") &&
    !tag.includes("\\")
  );
}

function migrationFilename(tag: string): string {
  if (!isSafeMigrationTag(tag)) {
    throw new Error(
      `Postgres migration tag must be one filename inside the migration directory: ${JSON.stringify(tag)}`,
    );
  }
  return tag;
}

function isJournalEntry(value: unknown): value is JournalEntry {
  if (!isRecord(value)) return false;
  return (
    typeof value.idx === "number" &&
    typeof value.version === "string" &&
    typeof value.when === "number" &&
    isSafeMigrationTag(value.tag) &&
    typeof value.breakpoints === "boolean"
  );
}

function isPgJournal(value: unknown): value is PgJournal {
  if (!isRecord(value) || !Array.isArray(value.entries)) return false;
  if (typeof value.version !== "string" || typeof value.dialect !== "string") {
    return false;
  }
  return value.entries.every(isJournalEntry);
}

export function readPgJournal(folder = "drizzle/pg"): PgJournal {
  const parsed: unknown = JSON.parse(
    readFileSync(join(folder, "meta/_journal.json"), "utf8"),
  );
  if (isRecord(parsed) && Array.isArray(parsed.entries)) {
    for (const entry of parsed.entries) {
      if (isRecord(entry) && typeof entry.tag === "string") {
        migrationFilename(entry.tag);
      }
    }
  }
  if (!isPgJournal(parsed)) {
    throw new Error(`Postgres journal in ${folder} is not a drizzle journal`);
  }
  return parsed;
}

export function splitPreSyncLedger(
  entries: readonly JournalEntry[],
  tag = PRE_SYNC_FORK_TAG,
) {
  const cut = entries.findIndex((entry) => entry.tag === tag);
  if (cut < 0) {
    throw new Error(`Pre-sync Postgres tag ${tag} is not in the journal`);
  }
  return {
    baseline: entries.slice(0, cut + 1),
    upgrade: entries.slice(cut + 1),
  };
}

// Drizzle's migrator remembers only the greatest applied `when`, captured
// once before the loop. On a database that already has the baseline, an
// upgrade whose `when` is not greater than that cursor is skipped.
export function migrationsHiddenByCursor(
  applied: readonly JournalEntry[],
  pending: readonly JournalEntry[],
): string[] {
  const cursor = applied.reduce((max, entry) => Math.max(max, entry.when), 0);
  return pending
    .filter((entry) => entry.when <= cursor)
    .map((entry) => entry.tag);
}

export function writeBaselineLedger(
  destination: string,
  source = "drizzle/pg",
) {
  const journal = readPgJournal(source);
  const { baseline } = splitPreSyncLedger(journal.entries);
  mkdirSync(join(destination, "meta"), { recursive: true });
  for (const entry of baseline) {
    const tag = migrationFilename(entry.tag);
    cpSync(join(source, `${tag}.sql`), join(destination, `${tag}.sql`));
  }
  const sliced: PgJournal = {
    version: journal.version,
    dialect: journal.dialect,
    entries: [...baseline],
  };
  writeFileSync(
    join(destination, "meta/_journal.json"),
    `${JSON.stringify(sliced, null, 2)}\n`,
  );
  return baseline;
}

// Inserts that must succeed on the pre-sync schema (through 0057) and still
// be present after 0058–0061. Timestamps are database `now()`, not app clocks.
export function preSyncInserts(tenant: FixtureTenant): SqlStatement[] {
  return [
    {
      text: `insert into "user" (id, name, email, email_verified, updated_at) values ($1, $2, $3, true, now())`,
      values: [tenant.userId, tenant.name, tenant.email],
    },
    {
      text: `insert into organization (id, name, slug, created_at) values ($1, $2, $3, now())`,
      values: [tenant.orgId, tenant.orgName, tenant.slug],
    },
    {
      text: `insert into member (id, organization_id, user_id, role, created_at) values ($1, $2, $3, 'owner', now())`,
      values: [tenant.memberId, tenant.orgId, tenant.userId],
    },
    {
      text: `insert into session (id, expires_at, token, updated_at, user_id, active_organization_id) values ($1, now() + interval '7 days', $2, now(), $3, $4)`,
      values: [
        tenant.sessionId,
        tenant.sessionToken,
        tenant.userId,
        tenant.orgId,
      ],
    },
    {
      text: `insert into projects (id, organization_id, name, domain) values ($1, $2, $3, $4)`,
      values: [
        tenant.projectId,
        tenant.orgId,
        tenant.projectName,
        tenant.domain,
      ],
    },
    {
      text: `insert into user_onboarding_answers (user_id, organization_id, interested_features) values ($1, $2, $3)`,
      values: [tenant.userId, tenant.orgId, '["sites"]'],
    },
    {
      text: `insert into gsc_connections (id, project_id, organization_id, site_url, connected_by_user_id) values ($1, $2, $3, $4, $5)`,
      values: [
        tenant.gscId,
        tenant.projectId,
        tenant.orgId,
        tenant.siteUrl,
        tenant.userId,
      ],
    },
  ];
}
