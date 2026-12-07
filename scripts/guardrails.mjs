#!/usr/bin/env node
// Guardrails: mistakes agents kept repeating in this repo, made to fail in CI.
// Each rule comes from review findings (Mira learned rules, PR review comments)
// or from an escape hatch that was copied from file to file. The rule table is
// in AGENTS.md ("Guardrails: what enforces each rule"). The TypeScript files are
// parsed with oxc-parser (TypeScript 7 has no JS compiler API).
//
//   pnpm guardrails                  check src/ and the CI shell scripts
//   node scripts/guardrails.mjs <f>  check only these files
//
// Exception: put this on the offending line or the line above it:
//   // guardrail-allow <rule>: <reason> (until YYYY-MM-DD, approved by <name>)
// (`#` instead of `//` in YAML and shell). An exception with no reason, no
// date, no approver, or a date in the past fails.
//
// Ratchet: scripts/guardrails-baseline.json lists findings that existed when a
// rule was added and still need an owner decision. A file may keep up to its
// baseline count per rule; one more fails. Lower the counts as findings go;
// never raise them to get a change through.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseSync } from "oxc-parser";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE = path.join(ROOT, "scripts", "guardrails-baseline.json");

export const RULES = {
  "swallowed-error":
    "Swallowed error: the failure disappears and the caller reports success. " +
    "Reading a body that may not be JSON: readJsonOrNull(body) from src/server/lib/readJsonOrNull.ts. " +
    "Cleanup or background work that must not fail the caller: bestEffort(marker, work, ids) from " +
    "src/server/lib/bestEffort.ts, which logs it. Otherwise handle the error or let it throw.",
  "unsafe-cast":
    "Type escape hatch. Fix the type at its source: Durable Object bindings are typed in src/env.d.ts " +
    "(use env.SAM_CHAT / env.AUDIT_SCRATCHPAD directly); a libsql test db runs batches through " +
    "src/testing/sqliteBatch.ts; a partial fake of a platform type in a test is testDouble<T>() from " +
    "src/testing/testDouble.ts. Never `as any`, `as unknown as`, or @ts-ignore.",
  "test-only-import":
    "src/testing/ is for tests. Production code may not import it (testDouble skips type checking).",
  "shell-swallow":
    "`|| true` hides a failed command and the step reports success. Handle the expected case " +
    'explicitly (`if ! out=$(cmd); then ...; fi`, `cmd || echo "::warning::cmd failed"`), or let it fail.',
  "lint-disable":
    "Lint suppression without a reason. Write `// oxlint-disable-next-line <rule> -- <why this line is safe>`; " +
    "better, fix the code so the rule passes.",
  "allow-format":
    "Malformed guardrail-allow. Write: // guardrail-allow <rule>: <reason> (until YYYY-MM-DD, approved by <name>)",
};

// The one file a supported pattern lives in, so nothing else has to repeat it
// (rule -> file -> why). Adding a file here needs maintainer review, like any
// guardrail change.
export const SEAMS = {
  "unsafe-cast": {
    "src/db/index.ts":
      "provider-aware db: the pg client is exposed under the d1 client's type",
    "src/db/schema.ts":
      "runtime schema object narrowed to the shared AppSchema type",
    "src/db/runBatch.ts":
      "pg transaction and d1 batch items share one executor type",
    "src/db/pg/retry.ts":
      "postgres.js PendingQuery wrapper keeps the library's type",
    "src/testing/testDouble.ts": "the one cast behind testDouble<T>()",
    "src/testing/sqliteBatch.ts":
      "libsql db used as the d1 batch executor in tests",
  },
  "swallowed-error": {
    "src/server/lib/keepAlive.ts":
      "the waitUntil copy of a promise the caller also awaits and handles",
  },
};

// swallowed-error covers server code, where the review findings came from.
// Browser code ignores storage and clipboard failures on purpose (private
// mode, blocked storage); see the follow-up in AGENTS.md.
const isBrowserCode = (rel) =>
  rel.startsWith("src/client/") || rel.endsWith(".tsx");

const GENERATED = /(^|\/)(routeTree\.gen\.ts|worker-configuration\.d\.ts)$/;
const SHELL_FILES =
  /^(\.github\/workflows\/.+\.ya?ml|\.woodpecker\/.+\.(ya?ml|sh)|(scripts|deploy)\/.+\.sh)$/;
const ALLOW_RE = /guardrail-allow\s+([a-z-]+)\s*:\s*(.*)$/;
const ALLOW_FULL_RE =
  /^(.+?)\s*\(until (\d{4}-\d{2}-\d{2}), approved by ([^)]+)\)\s*$/;
const isTestFile = (rel) =>
  /\.test\.tsx?$/.test(rel) ||
  /test/i.test(path.basename(rel)) ||
  rel.startsWith("src/testing/");

/** Allow comments in a file: line number (1-based) -> { rule, problem }. */
function allowances(text, today) {
  const out = new Map();
  text.split("\n").forEach((line, i) => {
    const m = line.match(ALLOW_RE);
    if (!m) return;
    const full = m[2].match(ALLOW_FULL_RE);
    let problem = null;
    if (!full || !full[1].trim()) problem = "missing reason, date or approver";
    else if (full[2] < today) problem = `expired on ${full[2]}`;
    out.set(i + 1, { rule: m[1], problem });
  });
  return out;
}

/** `() => {}`, `() => null`, `() => undefined`, `() => void x`, `function () {}` */
function isSwallowingFn(node) {
  if (
    !node ||
    !(
      node.type === "ArrowFunctionExpression" ||
      node.type === "FunctionExpression"
    )
  )
    return false;
  const body = node.body;
  if (body.type === "BlockStatement" || body.type === "FunctionBody")
    return body.body.length === 0;
  if (body.type === "Literal" && body.value === null && body.raw === "null")
    return true;
  if (body.type === "Identifier" && body.name === "undefined") return true;
  return body.type === "UnaryExpression" && body.operator === "void";
}

const toRel = (file) =>
  path.relative(ROOT, path.resolve(file)).split(path.sep).join("/");

function makeCollector(rel, text, today) {
  const allow = allowances(text, today);
  const findings = [];
  for (const [line, a] of allow) {
    if (a.problem || !RULES[a.rule]) {
      findings.push({
        file: rel,
        line,
        rule: "allow-format",
        message: `${RULES["allow-format"]} [${a.problem ?? `unknown rule "${a.rule}"`}]`,
      });
    }
  }
  const add = (line, rule, detail) => {
    const a = allow.get(line) ?? allow.get(line - 1);
    if (a && a.rule === rule && !a.problem) return;
    findings.push({
      file: rel,
      line,
      rule,
      message: RULES[rule] + (detail ? ` [${detail}]` : ""),
    });
  };
  return { findings, add };
}

/** Shell lines in workflows and scripts: `|| true` swallows the failure. */
function checkShell(rel, text, today) {
  const { findings, add } = makeCollector(rel, text, today);
  text.split("\n").forEach((line, i) => {
    const code = line.replace(/(^|\s)#.*$/, "");
    if (/\|\|\s*true\b/.test(code))
      add(i + 1, "shell-swallow", line.trim().slice(0, 80));
  });
  return findings;
}

/**
 * Check one file. Returns findings: { file, line, rule, message }.
 * `file` is a path inside the repo (absolute or relative to the repo root).
 */
export function checkSource(
  file,
  text,
  { today = new Date().toISOString().slice(0, 10) } = {},
) {
  const rel = toRel(file);
  if (SHELL_FILES.test(rel)) return checkShell(rel, text, today);

  const { program, errors } = parseSync(rel, text, {
    lang: rel.endsWith(".tsx") ? "tsx" : "ts",
  });
  const { findings, add } = makeCollector(rel, text, today);
  if (errors.length) {
    findings.push({
      file: rel,
      line: 1,
      rule: "parse-error",
      message: errors[0].message,
    });
    return findings;
  }
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++)
    if (text[i] === "\n") lineStarts.push(i + 1);
  const lineOf = (node) => {
    let lo = 0,
      hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= node.start) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  const snippet = (node, n = 60) =>
    text.slice(node.start, node.end).replace(/\s+/g, " ").slice(0, n);
  const isTest = isTestFile(rel);
  const checkSwallow =
    !isTest && !isBrowserCode(rel) && !SEAMS["swallowed-error"][rel];
  const castSeam = Boolean(SEAMS["unsafe-cast"][rel]);

  // Comment-based escape hatches are not AST nodes.
  text.split("\n").forEach((l, i) => {
    const ignore = l.match(/@ts-(ignore|expect-error|nocheck)\b/);
    if (ignore) add(i + 1, "unsafe-cast", `@ts-${ignore[1]}`);
    const disable = l.match(
      /(?:\/\/|\/\*)\s*(?:eslint|oxlint)-disable(?:-next-line|-line)?\b(.*)$/,
    );
    if (disable && !/\s--\s*\S/.test(disable[1]))
      add(i + 1, "lint-disable", disable[1].replace(/\*\/\s*$/, "").trim());
  });

  const checkImport = (node) => {
    if (isTest || !node.source || typeof node.source.value !== "string") return;
    const spec = node.source.value;
    const target = spec.startsWith("@/")
      ? `src/${spec.slice(2)}`
      : spec.startsWith(".")
        ? toRel(path.resolve(ROOT, path.dirname(rel), spec))
        : spec;
    if (target.startsWith("src/testing/"))
      add(lineOf(node), "test-only-import", spec);
  };

  const visit = (node) => {
    if (!node || typeof node.type !== "string") return;
    switch (node.type) {
      // swallowed-error: `catch {}` and `.catch(() => {})` / `.catch(() => null)`
      case "CatchClause":
        if (checkSwallow && node.body.body.length === 0)
          add(lineOf(node), "swallowed-error", "catch {}");
        break;
      case "CallExpression": {
        const callee = node.callee;
        if (
          checkSwallow &&
          callee.type === "MemberExpression" &&
          !callee.computed &&
          callee.property.name === "catch" &&
          isSwallowingFn(node.arguments[0])
        ) {
          add(
            lineOf(callee.property),
            "swallowed-error",
            `.catch(${snippet(node.arguments[0])})`,
          );
        }
        break;
      }
      // unsafe-cast: `as unknown as T`, `as any`
      case "TSAsExpression":
        if (castSeam) break;
        if (
          node.expression.type === "TSAsExpression" &&
          node.expression.typeAnnotation.type === "TSUnknownKeyword"
        ) {
          add(
            lineOf(node),
            "unsafe-cast",
            `as unknown as ${snippet(node.typeAnnotation)}`,
          );
        } else if (node.typeAnnotation.type === "TSAnyKeyword") {
          add(lineOf(node), "unsafe-cast", "as any");
        }
        break;
      // test-only-import: production code importing src/testing
      case "ImportDeclaration":
      case "ExportNamedDeclaration":
      case "ExportAllDeclaration":
        checkImport(node);
        break;
    }
    for (const key in node) {
      if (key === "start" || key === "end" || key === "type") continue;
      const v = node[key];
      if (Array.isArray(v)) for (const c of v) visit(c);
      else if (v && typeof v === "object") visit(v);
    }
  };
  visit(program);
  return findings;
}

function walk(dir, keep, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "dist") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, keep, out);
    else if (keep(toRel(p))) out.push(p);
  }
  return out;
}

function defaultFiles() {
  const isTs = (rel) =>
    /\.tsx?$/.test(rel) &&
    !/\.d\.ts$/.test(rel) &&
    !GENERATED.test(rel) &&
    !rel.startsWith("src/public/") &&
    !rel.startsWith("src/report-widgets/");
  return [
    ...walk(path.join(ROOT, "src"), isTs),
    ...[".github/workflows", ".woodpecker", "scripts", "deploy"].flatMap((d) =>
      walk(path.join(ROOT, d), (rel) => SHELL_FILES.test(rel)),
    ),
  ];
}

/** Split findings into those over the baseline (fail) and those within it. */
export function applyBaseline(all, baseline) {
  const counts = {};
  for (const f of all)
    counts[`${f.file}|${f.rule}`] = (counts[`${f.file}|${f.rule}`] ?? 0) + 1;
  const within = (f) =>
    (counts[`${f.file}|${f.rule}`] ?? 0) <= (baseline[f.file]?.[f.rule] ?? 0);
  const canDrop = [];
  for (const [file, rules] of Object.entries(baseline)) {
    for (const [rule, n] of Object.entries(rules)) {
      const now = counts[`${file}|${rule}`] ?? 0;
      if (now < n) canDrop.push({ file, rule, from: n, to: now });
    }
  }
  return {
    failing: all.filter((f) => !within(f)),
    known: all.filter(within),
    canDrop,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const noBaseline = args.includes("--no-baseline");
  const named = args.filter((a) => !a.startsWith("--"));
  const files = named.length
    ? named.map((f) => path.resolve(f))
    : defaultFiles();
  const all = files.flatMap((f) => checkSource(f, fs.readFileSync(f, "utf8")));
  const baseline = noBaseline
    ? {}
    : JSON.parse(fs.readFileSync(BASELINE, "utf8")).allowed;
  const { failing, known, canDrop } = applyBaseline(all, baseline);
  for (const f of failing)
    console.error(`${f.file}:${f.line}  ${f.rule}  ${f.message}`);
  for (const d of canDrop) {
    console.warn(
      `baseline can drop: ${d.file} ${d.rule} ${d.from} -> ${d.to} (edit scripts/guardrails-baseline.json)`,
    );
  }
  const byRule = (list) =>
    list.reduce((m, f) => ((m[f.rule] = (m[f.rule] ?? 0) + 1), m), {});
  if (known.length)
    console.warn(
      `guardrails: ${known.length} baselined finding(s) ${JSON.stringify(byRule(known))}`,
    );
  if (failing.length) {
    console.error(
      `\nguardrails: ${failing.length} finding(s) ${JSON.stringify(byRule(failing))} in ${files.length} files`,
    );
    process.exit(1);
  }
  console.log(`guardrails: ok (${files.length} files)`);
}
