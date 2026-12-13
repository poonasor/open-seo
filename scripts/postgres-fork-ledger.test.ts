import {
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  FIXTURE_TENANTS,
  PRE_SYNC_FORK_TAG,
  UPGRADE_ONLY_COLUMNS,
  migrationsHiddenByCursor,
  preSyncInserts,
  readPgJournal,
  splitPreSyncLedger,
  writeBaselineLedger,
} from "./postgres-fork-ledger";

describe("postgres pre-sync fork ledger", () => {
  it("ends the baseline at the pre-sync tag and starts the upgrade at currency", () => {
    const journal = readPgJournal();
    const { baseline, upgrade } = splitPreSyncLedger(journal.entries);

    expect(baseline.at(-1)?.tag).toBe(PRE_SYNC_FORK_TAG);
    expect(baseline).toHaveLength(58);
    expect(upgrade.slice(0, 4).map((entry) => entry.tag)).toEqual([
      "0058_user_currency",
      "0059_seo_wrapped_seen",
      "0060_weekly_report",
      "0061_rare_bloodscream",
    ]);
    expect(migrationsHiddenByCursor(baseline, upgrade)).toEqual([]);
  });

  it("still flags a later migration whose timestamp sits behind the cursor", () => {
    const applied = [
      {
        idx: 57,
        version: "7",
        when: 100,
        tag: PRE_SYNC_FORK_TAG,
        breakpoints: true,
      },
    ];
    const pending = [
      {
        idx: 58,
        version: "7",
        when: 200,
        tag: "0058_user_currency",
        breakpoints: true,
      },
      {
        idx: 62,
        version: "7",
        when: 50,
        tag: "0062_too_early",
        breakpoints: true,
      },
    ];

    expect(migrationsHiddenByCursor(applied, pending)).toEqual([
      "0062_too_early",
    ]);
  });

  it("rejects a journal tag that is not a single migration filename", () => {
    const source = mkdtempSync(join(tmpdir(), "pg-journal-"));
    const destination = mkdtempSync(join(tmpdir(), "pg-ledger-out-"));
    try {
      mkdirSync(join(source, "meta"), { recursive: true });
      writeFileSync(
        join(source, "meta/_journal.json"),
        JSON.stringify({
          version: "7",
          dialect: "postgresql",
          entries: [
            {
              idx: 0,
              version: "7",
              when: 1,
              tag: "../outside",
              breakpoints: true,
            },
          ],
        }),
      );

      expect(() => writeBaselineLedger(destination, source)).toThrow(
        /migration directory/,
      );
      expect(readdirSync(destination)).toEqual([]);
    } finally {
      rmSync(source, { recursive: true, force: true });
      rmSync(destination, { recursive: true, force: true });
    }
  });

  it("writes a baseline folder whose journal stops at the pre-sync tag", () => {
    const destination = mkdtempSync(join(tmpdir(), "pg-ledger-"));
    try {
      const baseline = writeBaselineLedger(destination);
      const written = readPgJournal(destination);

      expect(written.entries.map((entry) => entry.tag)).toEqual(
        baseline.map((entry) => entry.tag),
      );
      expect(written.entries.at(-1)?.tag).toBe(PRE_SYNC_FORK_TAG);
      expect(
        readFileSync(join(destination, `${PRE_SYNC_FORK_TAG}.sql`), "utf8"),
      ).toContain("skills_outdated");
      expect(() =>
        readFileSync(join(destination, "0058_user_currency.sql"), "utf8"),
      ).toThrow();
    } finally {
      rmSync(destination, { recursive: true, force: true });
    }
  });

  it("keeps fixture inserts on columns that exist before the upgrade", () => {
    const statements = FIXTURE_TENANTS.flatMap(preSyncInserts);

    expect(statements.length).toBe(FIXTURE_TENANTS.length * 7);
    for (const statement of statements) {
      for (const column of UPGRADE_ONLY_COLUMNS) {
        expect(statement.text).not.toContain(column);
      }
    }
    expect(new Set(statements.map((statement) => statement.text))).toEqual(
      new Set(
        preSyncInserts(FIXTURE_TENANTS[0]).map((statement) => statement.text),
      ),
    );
  });

  it("names the upgrade objects the rehearsal has to keep and enforce", () => {
    const folder = "drizzle/pg";
    const currency = readFileSync(
      join(folder, "0058_user_currency.sql"),
      "utf8",
    );
    const wrapped = readFileSync(
      join(folder, "0059_seo_wrapped_seen.sql"),
      "utf8",
    );
    const weekly = readFileSync(join(folder, "0060_weekly_report.sql"), "utf8");
    const platform = readFileSync(
      join(folder, "0061_rare_bloodscream.sql"),
      "utf8",
    );

    expect(currency).toContain('ADD COLUMN "currency"');
    expect(wrapped).toContain('ADD COLUMN "seo_wrapped_seen_at"');
    expect(weekly).toContain('CREATE TABLE "weekly_report_sends"');
    expect(weekly).toContain("weekly_report_sends_user_id_user_id_fk");
    expect(weekly).toContain('ADD COLUMN "last_project_id"');
    expect(platform).toContain('ADD COLUMN "platform"');
    expect(platform).toContain('ADD COLUMN "platform_handle"');
  });
});
