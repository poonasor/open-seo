import Papa from "papaparse";

export type CsvValue = string | number | boolean | null | undefined;

export type ExportValue = string | number | boolean;

export function buildCsv(headers: string[], rows: CsvValue[][]): string {
  const normalizedRows = rows.map((row) =>
    row.map((value) => normalizeExportValue(value ?? "")),
  );

  return Papa.unparse(
    {
      fields: headers,
      data: normalizedRows,
    },
    {
      quotes: true,
      newline: "\n",
    },
  );
}

export function normalizeExportValue(value: CsvValue): ExportValue {
  const normalized =
    typeof value === "number" ? roundExportNumber(value) : value;
  return sanitizeCsvValue(normalized ?? "");
}

function roundExportNumber(value: number): number {
  if (!Number.isFinite(value)) return value;
  // Integral values (including very large ones) need no rounding.
  if (Number.isInteger(value)) return value;

  // Round using the shortest decimal representation so that values such as
  // 10.075 are treated as the ties they appear to be. Ties go toward +Infinity.
  const negative = value < 0;
  const text = String(Math.abs(value));
  // Exponent notation for non-integers only occurs for tiny magnitudes.
  if (text.includes("e")) return 0;

  const [intPart, fracPart = ""] = text.split(".");
  const frac = fracPart.padEnd(3, "0");
  let scaled = BigInt(intPart + frac.slice(0, 2));
  const third = Number(frac[2]);
  const restNonZero = /[1-9]/.test(frac.slice(3));
  const roundUp = negative
    ? third > 5 || (third === 5 && restNonZero)
    : third >= 5;
  if (roundUp) scaled += 1n;

  const digits = scaled.toString().padStart(3, "0");
  const result = Number(
    `${negative ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}`,
  );
  return result === 0 ? 0 : result;
}

// Prevent CSV/TSV injection (formula injection) by prefixing dangerous
// characters with a single quote. See OWASP guidance:
// https://owasp.org/www-community/attacks/CSV_Injection
function sanitizeCsvValue(
  value: string | number | boolean,
): string | number | boolean {
  if (typeof value !== "string" || value.length === 0) {
    return value;
  }

  if (["=", "+", "-", "@", "\t", "\r", "\n"].includes(value[0])) {
    return `'${value}`;
  }

  return value;
}
