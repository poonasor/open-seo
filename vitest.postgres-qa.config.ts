import { defineConfig } from "vitest/config";

// Disposable-Postgres rehearsal. Not part of `pnpm test:ci`: that suite has
// no database. The `pg-qa` job in .github/workflows/fork-ci.yml
// starts qa-postgres and runs `pnpm test:pg-qa`.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: "node",
    include: ["qa/postgres/**/*.test.ts"],
    fileParallelism: false,
    maxWorkers: 2,
    testTimeout: 180_000,
    hookTimeout: 180_000,
  },
});
