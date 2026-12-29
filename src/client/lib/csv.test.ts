import { describe, expect, it } from "vitest";
import { buildCsv, normalizeExportValue } from "./csv";

describe("normalizeExportValue", () => {
  it("rounds positive halfway decimals up", () => {
    expect(normalizeExportValue(10.075)).toBe(10.08);
    expect(normalizeExportValue(1.005)).toBe(1.01);
    expect(normalizeExportValue(123456789.015)).toBe(123456789.02);
  });

  it("rounds values just above and below the tie correctly", () => {
    expect(normalizeExportValue(10.07499)).toBe(10.07);
    expect(normalizeExportValue(10.07501)).toBe(10.08);
  });

  it("rounds negative ties toward positive infinity", () => {
    expect(normalizeExportValue(-10.075)).toBe(-10.07);
    expect(normalizeExportValue(-1.005)).toBe(-1);
    expect(normalizeExportValue(-10.07501)).toBe(-10.08);
  });

  it("keeps ordinary values and integers as numbers", () => {
    expect(normalizeExportValue(1250.321954)).toBe(1250.32);
    expect(normalizeExportValue(4)).toBe(4);
    expect(normalizeExportValue(0.5)).toBe(0.5);
    expect(typeof normalizeExportValue(10.075)).toBe("number");
  });

  it("does not overflow for large integral values", () => {
    expect(normalizeExportValue(1e21)).toBe(1e21);
    expect(normalizeExportValue(Number.MAX_VALUE)).toBe(Number.MAX_VALUE);
    expect(normalizeExportValue(Number.MAX_SAFE_INTEGER)).toBe(
      Number.MAX_SAFE_INTEGER,
    );
  });

  it("preserves non-numeric and non-finite inputs", () => {
    expect(normalizeExportValue("10.075")).toBe("10.075");
    expect(normalizeExportValue(true)).toBe(true);
    expect(normalizeExportValue(null)).toBe("");
    expect(normalizeExportValue(undefined)).toBe("");
    expect(normalizeExportValue(Number.POSITIVE_INFINITY)).toBe(
      Number.POSITIVE_INFINITY,
    );
    expect(normalizeExportValue(Number.NaN)).toBeNaN();
    expect(normalizeExportValue("=1+1")).toBe("'=1+1");
  });
});

describe("buildCsv", () => {
  it("writes rounded tie values without touching numeric strings", () => {
    const csv = buildCsv(["A", "B", "C"], [[10.075, "10.075", 1.005]]);

    expect(csv).toBe('"A","B","C"\n"10.08","10.075","1.01"');
  });

  it("rounds decimal numbers to at most two places", () => {
    const csv = buildCsv(
      ["Page", "Traffic", "Keywords"],
      [["/tools", 1250.321954, 4]],
    );

    expect(csv).toContain('"1250.32"');
    expect(csv).toContain('"4"');
  });

  it("keeps formula-injection protection for string cells", () => {
    const csv = buildCsv(
      ["Value"],
      [['=HYPERLINK("evil")'], ["+1"], ["@SUM(A1)"], ["\tformula"]],
    );

    expect(csv).toContain('"\'=HYPERLINK(""evil"")"');
    expect(csv).toContain('"\'+1"');
    expect(csv).toContain('"\'@SUM(A1)"');
    expect(csv).toContain('"\'\tformula"');
  });
});
