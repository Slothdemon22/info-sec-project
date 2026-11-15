import { z } from "zod";

export const STRIDE = [
  "Spoofing",
  "Tampering",
  "Repudiation",
  "InformationDisclosure",
  "DenialOfService",
  "ElevatedPrivilege",
] as const;
export type StrideCategory = (typeof STRIDE)[number];

/** Every decision records the rule, its version and the reason so results are reproducible. */
export interface Evidence {
  ruleId: string;
  ruleVersion: string;
  reason: string;
  subjectId: string;
}

export interface Threat {
  id: string;
  category: StrideCategory;
  subjectId: string;
  title: string;
  likelihood: 1 | 2 | 3 | 4 | 5;
  impact: 1 | 2 | 3 | 4 | 5;
  evidence: Evidence;
}

export type Severity = "low" | "medium" | "high" | "critical";

export interface RiskScore {
  threatId: string;
  score: number;
  severity: Severity;
  thresholds: RiskThresholds;
}

/** Scores run from 1 to 25 (likelihood x impact), and each level must be above the one before. */
export const RiskThresholdsSchema = z
  .strictObject({
    medium: z.number().int().min(1).max(25),
    high: z.number().int().min(1).max(25),
    critical: z.number().int().min(1).max(25),
  })
  .refine((t) => t.medium < t.high && t.high < t.critical, {
    message: "thresholds must increase: medium < high < critical",
  });
export type RiskThresholds = z.infer<typeof RiskThresholdsSchema>;

export interface ValidationIssue {
  code: string;
  message: string;
  subjectId?: string;
  /** "error": the model is structurally broken. "warning": legal but suspicious. */
  severity?: "error" | "warning";
}

export interface ControlConflict {
  controlA: string;
  controlB: string;
  reason: string;
}
