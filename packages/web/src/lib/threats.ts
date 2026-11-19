import type { Severity, StrideCategory, Threat } from "@policytwin/shared";
import type { AnalysisRun } from "../api/types";

/** Joining and filtering the threats of an analysis run for display. Pure. */

export interface ThreatRow {
  threat: Threat;
  score: number;
  severity: Severity;
}

export interface ThreatFilter {
  text: string;
  severity: "" | Severity;
  category: "" | StrideCategory;
}
export const NO_THREAT_FILTER: ThreatFilter = { text: "", severity: "", category: "" };

const ORDER: Record<Severity, number> = { critical: 3, high: 2, medium: 1, low: 0 };

/** One row per threat with its score, most serious first. Ties keep a stable order by id. */
export function threatRows(run: Pick<AnalysisRun, "threats" | "scores">): ThreatRow[] {
  const scores = new Map(run.scores.map((s) => [s.threatId, s]));
  return run.threats
    .map((threat) => {
      const s = scores.get(threat.id);
      const score = s?.score ?? threat.likelihood * threat.impact;
      return { threat, score, severity: s?.severity ?? "low" };
    })
    .sort((a, b) => ORDER[b.severity] - ORDER[a.severity] || b.score - a.score || a.threat.id.localeCompare(b.threat.id));
}

export function filterThreats(rows: ThreatRow[], f: ThreatFilter): ThreatRow[] {
  const needle = f.text.trim().toLowerCase();
  return rows.filter(({ threat, severity }) => {
    if (f.severity && severity !== f.severity) return false;
    if (f.category && threat.category !== f.category) return false;
    if (needle === "") return true;
    return [threat.title, threat.subjectId, threat.evidence.ruleId, threat.category].some((t) => t.toLowerCase().includes(needle));
  });
}

/** "InformationDisclosure" becomes "Information disclosure". */
export const categoryLabel = (c: string): string => c.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (x) => x.toUpperCase()).replace(/ ([A-Z])/g, (m) => m.toLowerCase());
