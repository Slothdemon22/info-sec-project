import { RiskThresholdsSchema, type RiskScore, type RiskThresholds, type Severity, type Threat } from "@policytwin/shared";

/** Likelihood and impact run from 1 to 5, so a score runs from 1 to 25. */
export const MIN_SCORE = 1;
export const MAX_SCORE = 25;

export const DEFAULT_THRESHOLDS: RiskThresholds = { medium: 6, high: 12, critical: 20 };

export type ThresholdsResult = { ok: true; thresholds: RiskThresholds } | { ok: false; errors: string[] };

/**
 * Checks a threshold configuration of unknown origin (a config row, a request body, a file).
 * Valid means: exactly the keys medium, high and critical, whole numbers from 1 to 25, and
 * medium < high < critical. Error messages name the field and the rule, never the value.
 */
export function parseThresholds(raw: unknown): ThresholdsResult {
  const parsed = RiskThresholdsSchema.safeParse(raw);
  if (parsed.success) return { ok: true, thresholds: parsed.data };
  return { ok: false, errors: parsed.error.issues.slice(0, 10).map((i) => `${i.path.join(".") || "thresholds"}: ${i.message}`) };
}

/** Uses `raw` when it is valid and the defaults otherwise. `source` says which one was used. */
export function resolveThresholds(raw: unknown): { thresholds: RiskThresholds; source: "config" | "default" } {
  const result = parseThresholds(raw);
  return result.ok ? { thresholds: result.thresholds, source: "config" } : { thresholds: DEFAULT_THRESHOLDS, source: "default" };
}

export function severityFor(score: number, t: RiskThresholds): Severity {
  if (score >= t.critical) return "critical";
  if (score >= t.high) return "high";
  if (score >= t.medium) return "medium";
  return "low";
}

/** 1 to 5 each. Anything else is a bug in the caller, so it fails loudly. */
export function riskScore(likelihood: number, impact: number): number {
  for (const [name, value] of [["likelihood", likelihood], ["impact", impact]] as const) {
    if (!Number.isInteger(value) || value < 1 || value > 5) throw new RangeError(`${name} must be a whole number from 1 to 5`);
  }
  return likelihood * impact;
}

/** The score ranges each severity covers under the given thresholds, for legends and documentation. */
export function severityBands(t: RiskThresholds): Array<{ severity: Severity; min: number; max: number }> {
  return [
    { severity: "low", min: MIN_SCORE, max: t.medium - 1 },
    { severity: "medium", min: t.medium, max: t.high - 1 },
    { severity: "high", min: t.high, max: t.critical - 1 },
    { severity: "critical", min: t.critical, max: MAX_SCORE },
  ];
}

/** matrix[likelihood - 1][impact - 1] is the severity of that cell (the 5x5 risk matrix). */
export function severityMatrix(t: RiskThresholds): Severity[][] {
  return Array.from({ length: 5 }, (_, l) => Array.from({ length: 5 }, (_, i) => severityFor((l + 1) * (i + 1), t)));
}

/**
 * FR-4: likelihood x impact. Thresholds are stored with each result for reproducibility.
 * Invalid thresholds throw, because silently using them would misclassify every threat.
 */
export function scoreThreats(threats: Threat[], thresholds: RiskThresholds = DEFAULT_THRESHOLDS): RiskScore[] {
  const checked = parseThresholds(thresholds);
  if (!checked.ok) throw new RangeError(`Invalid risk thresholds: ${checked.errors.join("; ")}`);
  return threats.map((t) => {
    const score = riskScore(t.likelihood, t.impact);
    return { threatId: t.id, score, severity: severityFor(score, checked.thresholds), thresholds: checked.thresholds };
  });
}
