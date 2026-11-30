import type { ThreatRow } from "./threats";
import { categoryLabel } from "./threats";

/**
 * Making a CSV file that opens safely in a spreadsheet. Two things matter: quoting, so a comma or
 * a line break in a value cannot shift the columns, and formula injection, so a value that starts
 * with = + - or @ (which a spreadsheet would run as a formula) is made harmless.
 */

const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value: string | number | boolean | null | undefined): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (typeof value === "string" && FORMULA_START.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(header: string[], rows: Array<Array<string | number | boolean | null | undefined>>): string {
  return `${[header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

export const THREAT_CSV_HEADER = ["Severity", "Score", "Likelihood", "Impact", "Category", "Element", "Threat", "Rule", "Rule version", "Reason"];

export function threatsCsv(rows: ThreatRow[]): string {
  return toCsv(
    THREAT_CSV_HEADER,
    rows.map(({ threat, score, severity }) => [
      severity, score, threat.likelihood, threat.impact, categoryLabel(threat.category), threat.subjectId, threat.title,
      threat.evidence.ruleId, threat.evidence.ruleVersion, threat.evidence.reason,
    ]),
  );
}

/** A file name made only of safe characters, from a model name and a version. */
export function exportFilename(modelName: string, kind: string, version: number, extension: string): string {
  const slug = modelName.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 40) || "model";
  return `${slug}-${kind}-v${version}.${extension}`;
}
