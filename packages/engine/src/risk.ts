import type { RiskScore, RiskThresholds, Severity, Threat } from "@policytwin/shared";

export const DEFAULT_THRESHOLDS: RiskThresholds = { medium: 6, high: 12, critical: 20 };

export function severityFor(score: number, t: RiskThresholds): Severity {
  if (score >= t.critical) return "critical";
  if (score >= t.high) return "high";
  if (score >= t.medium) return "medium";
  return "low";
}

/** FR-4: likelihood x impact. Thresholds are stored with each result for reproducibility. */
export function scoreThreats(
  threats: Threat[],
  thresholds: RiskThresholds = DEFAULT_THRESHOLDS,
): RiskScore[] {
  return threats.map((t) => {
    const score = t.likelihood * t.impact;
    return { threatId: t.id, score, severity: severityFor(score, thresholds), thresholds };
  });
}
