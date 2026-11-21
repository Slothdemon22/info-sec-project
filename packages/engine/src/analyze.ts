import type { ArchitectureModel, RiskScore, RiskThresholds, Threat, ValidationIssue } from "@policytwin/shared";
import { findAllConflicts, type ModelConflict } from "./controls";
import { computeResidual, summarizeResidual, type ResidualRisk, type ResidualSummary } from "./residual";
import { DEFAULT_THRESHOLDS, scoreThreats, severityFor } from "./risk";
import { RULESET_VERSION, generateThreats } from "./stride";
import { validateModel } from "./validate";

/** The whole pipeline in one pure call: validate, find threats, score, check controls, work out residual risk. */

export interface AnalyzeOptions {
  thresholds?: RiskThresholds;
  /** Rule ids to leave out of the result, for example rules an administrator switched off. */
  disabledRules?: readonly string[];
}

export interface Analysis {
  rulesetVersion: string;
  thresholds: RiskThresholds;
  issues: ValidationIssue[];
  threats: Threat[];
  scores: RiskScore[];
  conflicts: ModelConflict[];
  residual: ResidualRisk[];
  residualSummary: ResidualSummary;
  /** Highest score among the threats, 0 when there are none. */
  maxScore: number;
}

export function analyzeModel(model: ArchitectureModel, options: AnalyzeOptions = {}): Analysis {
  const thresholds = options.thresholds ?? DEFAULT_THRESHOLDS;
  const disabled = new Set(options.disabledRules ?? []);
  const threats = generateThreats(model).filter((t) => !disabled.has(t.evidence.ruleId));
  const scores = scoreThreats(threats, thresholds);
  const residual = computeResidual(model, threats, thresholds);
  return {
    rulesetVersion: RULESET_VERSION,
    thresholds,
    issues: validateModel(model),
    threats,
    scores,
    conflicts: findAllConflicts(model),
    residual,
    residualSummary: summarizeResidual(residual),
    maxScore: scores.reduce((m, s) => Math.max(m, s.score), 0),
  };
}

/** The worst severity found, or null when there are no threats. */
export function worstSeverity(analysis: Analysis): ReturnType<typeof severityFor> | null {
  return analysis.scores.length === 0 ? null : severityFor(analysis.maxScore, analysis.thresholds);
}
