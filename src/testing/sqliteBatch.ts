import type { ResultSet } from "@libsql/client";
import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";
import type { runBatch } from "@/db/runBatch";

/** The executor production code builds batch statements from. */
export type BatchExecutor = Parameters<Parameters<typeof runBatch>[0]>[0];

/**
 * A libsql Drizzle db (or transaction) as the executor `runBatch` hands its
 * `build` callback, so repository statements run as real SQL in tests. libsql
 * exposes the same SQLite query-builder surface as the D1 client; this is the
 * one place that says so.
 */
export function asBatchExecutor(
  db: BaseSQLiteDatabase<"async", ResultSet>,
): BatchExecutor {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- libsql and D1 share Drizzle's SQLite query-builder surface
  return db as unknown as BatchExecutor;
}

/** A `runBatch` stand-in that runs the statements in order against `db`. */
export function sqliteRunBatch(
  db: BaseSQLiteDatabase<"async", ResultSet>,
): typeof runBatch {
  return async (build) => {
    const results: unknown[] = [];
    for (const statement of build(asBatchExecutor(db)))
      results.push(await statement);
    return results;
  };
}
