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

export const RiskThresholdsSchema = z.object({
  medium: z.number().int().min(1).default(6),
  high: z.number().int().min(1).default(12),
  critical: z.number().int().min(1).default(20),
});
export type RiskThresholds = z.infer<typeof RiskThresholdsSchema>;

export interface ValidationIssue {
  code: string;
  message: string;
  subjectId?: string;
}

export interface ControlConflict {
  controlA: string;
  controlB: string;
  reason: string;
}
