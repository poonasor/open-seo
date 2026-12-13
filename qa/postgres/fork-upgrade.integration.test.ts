import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeSignature } from "better-auth/crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { withPgClient } from "@/db";
import { resolveHostedContext } from "@/middleware/ensure-user/hosted";
import {
  createProject,
  listProjects,
} from "@/server/features/projects/services/projects";
import {
  FIXTURE_TENANTS,
  type FixtureTenant,
  preSyncInserts,
  readPgJournal,
  splitPreSyncLedger,
  writeBaselineLedger,
} from "../../scripts/postgres-fork-ledger";

const qa = vi.hoisted(() => ({
  secret: "open-seo-qa-fixture-secret-32chr",
  baseUrl: "http://127.0.0.1:3999",
  connectionString: "",
}));

vi.mock("cloudflare:workers", () => ({
  env: {
    DATABASE_PROVIDER: "postgres",
    AUTH_MODE: "password",
    BETTER_AUTH_SECRET: qa.secret,
    BETTER_AUTH_URL: qa.baseUrl,
    HYPERDRIVE: {
      get connectionString() {
        return qa.connectionString;
      },
    },
  },
  waitUntil: (promise: Promise<unknown>) => {
    void promise;
  },
}));

// usesBetterAuthServer prefers process.env over the Workers binding.
process.env.AUTH_MODE = "password";
// withPgClient does not end its socket (Workers tear it down). A positive
// idle timeout lets this node process exit when the suite finishes.
process.env.POSTGRES_IDLE_TIMEOUT = "1";

type Sql = ReturnType<typeof postgres>;

const ledger = splitPreSyncLedger(readPgJournal().entries);

let sql: Sql | undefined;
let adminSql: Sql | undefined;
let disposableDb: string | undefined;
let ledgerDir: string | undefined;
let beforeUpgrade: Awaited<ReturnType<typeof stableRows>> | undefined;

function qaServerUrl(): string {
  const url = process.env.POSTGRES_QA_DATABASE_URL?.trim() ?? "";
  if (!url) {
    throw new Error(
      "POSTGRES_QA_DATABASE_URL is required. It must name the disposable QA server. POSTGRES_DATABASE_URL is not used.",
    );
  }
  return url;
}

function disposableDatabaseName(): string {
  const name = `oseo_qa_${process.pid}_${Date.now().toString(36)}`;
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(name)) {
    throw new Error("Refusing to create a database with an unsafe name");
  }
  return name;
}

function quotedIdent(name: string): string {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(name)) {
    throw new Error(
      "Refusing to touch a database whose name is not a single identifier",
    );
  }
  return `"${name}"`;
}

function urlForDatabase(serverUrl: string, database: string): string {
  const url = new URL(serverUrl);
  const adminName = url.pathname.replace(/^\//, "");
  if (database === adminName) {
    throw new Error(
      "Disposable database name collided with the QA server database",
    );
  }
  url.pathname = `/${database}`;
  return url.href;
}

function postgresCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return undefined;
  }
  return typeof error.code === "string" ? error.code : undefined;
}

async function openPostgres(url: string): Promise<Sql> {
  const deadline = Date.now() + 60_000;
  let lastError: unknown;
  while (Date.now() < deadline) {
    const client = postgres(url, { max: 1, connect_timeout: 5 });
    try {
      await client`select 1 as ok`;
      return client;
    } catch (error) {
      lastError = error;
      try {
        await client.end({ timeout: 1 });
      } catch (closeError) {
        console.warn("closing a failed postgres client failed", closeError);
      }
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
  }
  if (lastError instanceof Error) throw lastError;
  throw new Error("Disposable Postgres did not become ready");
}

async function migrationCount(client: Sql) {
  const [row] = await client<{ n: number }[]>`
    select count(*)::int as n from drizzle.__drizzle_migrations
  `;
  return row?.n ?? 0;
}

async function stableRows(client: Sql) {
  const users = await client`
    select id, name, email from "user" order by id
  `;
  const projects = await client`
    select id, organization_id, name, domain from projects order by id
  `;
  const onboarding = await client`
    select user_id, organization_id, interested_features
    from user_onboarding_answers
    order by user_id
  `;
  const connections = await client`
    select id, project_id, organization_id, site_url
    from gsc_connections
    order by id
  `;
  return { users, projects, onboarding, connections };
}

async function sessionHeaders(tenant: FixtureTenant) {
  const signed = `${tenant.sessionToken}.${await makeSignature(tenant.sessionToken, qa.secret)}`;
  const headers = new Headers();
  headers.set(
    "cookie",
    `better-auth.session_token=${encodeURIComponent(signed)}`,
  );
  return headers;
}

beforeAll(async () => {
  const serverUrl = qaServerUrl();
  adminSql = await openPostgres(serverUrl);
  const candidateDb = disposableDatabaseName();
  const appUrl = urlForDatabase(serverUrl, candidateDb);
  await adminSql.unsafe(`create database ${quotedIdent(candidateDb)}`);
  disposableDb = candidateDb;
  qa.connectionString = appUrl;
  sql = await openPostgres(appUrl);

  ledgerDir = mkdtempSync(join(tmpdir(), "pg-baseline-"));
  writeBaselineLedger(ledgerDir);
  const db = drizzle(sql);
  await migrate(db, { migrationsFolder: ledgerDir });
  if ((await migrationCount(sql)) !== ledger.baseline.length) {
    throw new Error("Baseline migrate did not record every pre-sync migration");
  }

  for (const tenant of FIXTURE_TENANTS) {
    for (const statement of preSyncInserts(tenant)) {
      await sql.unsafe(statement.text, statement.values);
    }
  }
  beforeUpgrade = await stableRows(sql);
  await migrate(db, { migrationsFolder: "drizzle/pg" });
}, 180_000);

afterAll(async () => {
  const app = sql;
  const admin = adminSql;
  const created = disposableDb;
  const dir = ledgerDir;
  sql = undefined;
  adminSql = undefined;
  disposableDb = undefined;
  ledgerDir = undefined;
  try {
    if (app) await app.end();
  } finally {
    try {
      if (admin && created) {
        await admin.unsafe(
          `drop database if exists ${quotedIdent(created)} with (force)`,
        );
      }
    } finally {
      try {
        if (admin) await admin.end();
      } finally {
        if (dir) rmSync(dir, { recursive: true, force: true });
      }
    }
  }
});

describe("postgres fork upgrade", () => {
  it("keeps fixture rows, enforces the new foreign key, and no-ops a rerun", async () => {
    if (!sql || !beforeUpgrade) {
      throw new Error("Postgres rehearsal did not start");
    }
    const client = sql;

    expect(await stableRows(client)).toEqual(beforeUpgrade);
    expect(await migrationCount(client)).toBe(
      ledger.baseline.length + ledger.upgrade.length,
    );

    const [added] = await client<
      {
        user_filled: number;
        onboarding_filled: number;
        gsc_filled: number;
      }[]
    >`
      select
        (select count(*)::int from "user" where currency is not null or last_project_id is not null) as user_filled,
        (select count(*)::int from user_onboarding_answers where seo_wrapped_seen_at is not null) as onboarding_filled,
        (select count(*)::int from gsc_connections where platform is not null or platform_handle is not null) as gsc_filled
    `;
    expect(added?.user_filled).toBe(0);
    expect(added?.onboarding_filled).toBe(0);
    expect(added?.gsc_filled).toBe(0);

    let orphanCode: string | undefined;
    try {
      await client`
        insert into weekly_report_sends (user_id, week_start, status, updated_at)
        values ('missing-user', '2026-01-05', 'sent', '2026-01-06T00:00:00.000Z')
      `;
    } catch (error) {
      orphanCode = postgresCode(error);
    }
    expect(orphanCode).toBe("23503");

    await client`
      insert into weekly_report_sends (user_id, week_start, status, updated_at)
      values (${FIXTURE_TENANTS[0].userId}, '2026-01-05', 'sent', '2026-01-06T00:00:00.000Z')
    `;

    const applied = await migrationCount(client);
    const retained = await stableRows(client);
    const weeklyBefore = await client`
      select user_id, week_start, project_id, status, updated_at
      from weekly_report_sends
      where user_id = ${FIXTURE_TENANTS[0].userId}
        and week_start = '2026-01-05'
      order by user_id, week_start
    `;
    expect(weeklyBefore).toHaveLength(1);
    await migrate(drizzle(client), { migrationsFolder: "drizzle/pg" });
    expect(await migrationCount(client)).toBe(applied);
    expect(await stableRows(client)).toEqual(retained);
    const weeklyAfter = await client`
      select user_id, week_start, project_id, status, updated_at
      from weekly_report_sends
      where user_id = ${FIXTURE_TENANTS[0].userId}
        and week_start = '2026-01-05'
      order by user_id, week_start
    `;
    expect(weeklyAfter).toEqual(weeklyBefore);
  });

  it("shows each signed-in tenant only the projects in their own organization", async () => {
    for (const tenant of FIXTURE_TENANTS) {
      await withPgClient(async () => {
        const context = await resolveHostedContext(
          await sessionHeaders(tenant),
        );
        expect(context).toMatchObject({
          userId: tenant.userId,
          userEmail: tenant.email,
          organizationId: tenant.orgId,
          role: "owner",
        });

        const existing = await listProjects(context);
        expect(existing.map((project) => project.name)).toEqual([
          tenant.projectName,
        ]);
        expect(existing.map((project) => project.domain)).toEqual([
          tenant.domain,
        ]);

        const created = await createProject(context.organizationId, {
          name: tenant.addedProjectName,
          domain: tenant.addedDomain,
        });
        const visible = await listProjects(context);
        expect(new Set(visible.map((project) => project.id))).toEqual(
          new Set([tenant.projectId, created.id]),
        );
        expect(new Set(visible.map((project) => project.domain))).toEqual(
          new Set([tenant.addedDomain, tenant.domain]),
        );
      });
    }
  });
});
