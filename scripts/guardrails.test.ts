import { describe, expect, it } from "vitest";
import { applyBaseline, checkSource, defaultFiles } from "./guardrails.mjs";

// Each case is a mistake this repo actually shipped (quoted from main before
// the guardrails PR), then the supported way that replaced it.

const TODAY = "2026-12-07";
const rules = (file: string, text: string) =>
  checkSource(file, text, { today: TODAY }).map((f) => f.rule);

describe("unsafe-cast", () => {
  it("flags the Durable Object cast copied into six files", () => {
    const before = `const samChat =
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the binding is declared as this class in wrangler.jsonc
  env.SAM_CHAT as unknown as DurableObjectNamespace<SamChatAgent>;`;
    expect(
      rules("src/server/features/projects/services/deleteProject.ts", before),
    ).toEqual(["unsafe-cast"]);
    expect(
      rules(
        "src/server/features/projects/services/deleteProject.ts",
        "const samChat = env.SAM_CHAT;",
      ),
    ).toEqual([]);
  });

  it("flags the libsql executor cast in tests; sqliteBatch is the one place for it", () => {
    const before = `const executor = testDb as unknown as Parameters<typeof build>[0];`;
    const file =
      "src/server/features/projects/services/ProjectWebsiteService.test.ts";
    expect(rules(file, before)).toEqual(["unsafe-cast"]);
    expect(
      rules(file, "for (const s of build(asBatchExecutor(testDb))) await s;"),
    ).toEqual([]);
    expect(rules("src/testing/sqliteBatch.ts", before)).toEqual([]);
  });

  it("flags as any and @ts-ignore", () => {
    expect(rules("src/server/x.ts", "const a = b as any;")).toEqual([
      "unsafe-cast",
    ]);
    expect(rules("src/server/x.ts", "// @ts-ignore\nconst a = b;")).toEqual([
      "unsafe-cast",
    ]);
  });
});

describe("swallowed-error", () => {
  it("flags the MCP transport closes that dropped their errors", () => {
    const before = `await Promise.all([
  transport.close().catch(() => {}),
  server.close().catch(() => {}),
]);`;
    expect(rules("src/server/mcp/transport.ts", before)).toEqual([
      "swallowed-error",
      "swallowed-error",
    ]);
    const after = `await Promise.all([
  bestEffort("mcp_transport_close_failed", transport.close()),
  bestEffort("mcp_server_close_failed", server.close()),
]);`;
    expect(rules("src/server/mcp/transport.ts", after)).toEqual([]);
  });

  it("flags .json().catch(() => null); readJsonOrNull replaces it", () => {
    const before = `const parsed = reportSchema.safeParse(await request.json().catch(() => null));`;
    expect(rules("src/server/lib/csp.ts", before)).toEqual(["swallowed-error"]);
    expect(
      rules(
        "src/server/lib/csp.ts",
        "const parsed = reportSchema.safeParse(await readJsonOrNull(request));",
      ),
    ).toEqual([]);
  });

  it("flags an empty catch but not an explicit fallback", () => {
    const before = `function parseSerpFeatures(raw: string) {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
  } catch {
    // ignore
  }
  return [];
}`;
    expect(rules("src/server/lib/x.ts", before)).toEqual(["swallowed-error"]);
    expect(
      rules(
        "src/server/lib/x.ts",
        "function d(p: string) { try { return decodeURI(p); } catch { return p; } }",
      ),
    ).toEqual([]);
  });

  it("skips tests, browser code and the keepAlive seam", () => {
    const text = "work.catch(() => undefined);";
    expect(rules("src/server/lib/x.test.ts", text)).toEqual([]);
    expect(rules("src/client/lib/active-project.ts", text)).toEqual([]);
    expect(rules("src/routes/connect.tsx", text)).toEqual([]);
    expect(rules("src/server/lib/keepAlive.ts", text)).toEqual([]);
  });
});

describe("test-only-import", () => {
  it("keeps src/testing out of production code", () => {
    const imp = 'import { testDouble } from "@/testing/testDouble";';
    expect(rules("src/server/lib/x.ts", imp)).toEqual(["test-only-import"]);
    expect(
      rules(
        "src/server/lib/x.ts",
        'import { asBatchExecutor } from "../../testing/sqliteBatch";',
      ),
    ).toEqual(["test-only-import"]);
    expect(rules("src/server/lib/x.test.ts", imp)).toEqual([]);
    expect(rules("src/server/features/ga4/ga4-test-fixtures.ts", imp)).toEqual(
      [],
    );
  });
});

describe("shell-swallow", () => {
  it("flags the unchecked gh call Mira found in upstream-sync (PR #25)", () => {
    const before = `    gh pr edit "$num" --repo "$REPO" --remove-label "$LABEL" >/dev/null || true`;
    expect(rules(".woodpecker/upstream-sync.sh", before)).toEqual([
      "shell-swallow",
    ]);
    expect(
      rules(".github/workflows/ci.yml", "      run: pnpm test || true"),
    ).toEqual(["shell-swallow"]);
    expect(
      rules(".woodpecker/upstream-sync.sh", "# never write || true here"),
    ).toEqual([]);
  });
});

describe("lint-disable", () => {
  it("requires a reason on the directive line", () => {
    expect(rules("src/server/x.ts", "/* eslint-disable max-lines */")).toEqual([
      "lint-disable",
    ]);
    expect(
      rules(
        "src/server/x.ts",
        "// oxlint-disable-next-line typescript/no-extraneous-class\nexport class A {}",
      ),
    ).toEqual(["lint-disable"]);
    expect(
      rules(
        "src/server/x.ts",
        "/* eslint-disable max-lines -- country data table */",
      ),
    ).toEqual([]);
  });
});

describe("guardrail-allow", () => {
  const cast = "const a = b as unknown as C;";
  it("accepts a reason, a future date and an approver", () => {
    const text = `// guardrail-allow unsafe-cast: generic variance (until 2027-01-31, approved by Ricky)\n${cast}`;
    expect(rules("src/server/x.ts", text)).toEqual([]);
  });

  it("rejects expired, unapproved or unknown-rule exceptions", () => {
    expect(
      rules(
        "src/server/x.ts",
        `// guardrail-allow unsafe-cast: old (until 2026-01-01, approved by Ricky)\n${cast}`,
      ).sort(),
    ).toEqual(["allow-format", "unsafe-cast"]);
    expect(
      rules(
        "src/server/x.ts",
        `// guardrail-allow unsafe-cast: no approver\n${cast}`,
      ).sort(),
    ).toEqual(["allow-format", "unsafe-cast"]);
    expect(
      rules(
        "src/server/x.ts",
        `// guardrail-allow made-up: x (until 2027-01-01, approved by Ricky)\n${cast}`,
      ).sort(),
    ).toEqual(["allow-format", "unsafe-cast"]);
  });
});

describe("baseline", () => {
  const finding = (line: number) => ({
    file: "src/a.ts",
    line,
    rule: "unsafe-cast",
    message: "",
  });
  it("lets a file keep its counted findings and fails one more", () => {
    const baseline = { "src/a.ts": { "unsafe-cast": 1 } };
    expect(applyBaseline([finding(1)], baseline).failing).toHaveLength(0);
    expect(
      applyBaseline([finding(1), finding(2)], baseline).failing,
    ).toHaveLength(2);
    expect(applyBaseline([], baseline).canDrop).toEqual([
      { file: "src/a.ts", rule: "unsafe-cast", from: 1, to: 0 },
    ]);
  });
});
