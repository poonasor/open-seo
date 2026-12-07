/**
 * A partial stand-in for a platform type in a test (Env, WorkflowStep,
 * R2Bucket, a Workflow binding): only the members the code under test
 * touches. This skips type checking on purpose, so it lives here, where the
 * guardrails check keeps it out of production code (scripts/guardrails.mjs,
 * rule test-only-import). Prefer a real value or a typed factory when one
 * exists.
 */
export function testDouble<T>(partial: object): T {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test doubles fill only what the test exercises
  return partial as unknown as T;
}
