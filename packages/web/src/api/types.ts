import type {
  ArchitectureModel, AuditAction, Permission, RiskThresholds, Role, Severity, Threat, ValidationIssue,
} from "@policytwin/shared";
import type { ModelDiff } from "@policytwin/engine";

/** Owner: account 3. Shapes of the server's answers, as documented in docs/API.md. */

export interface Session {
  username: string;
  role: Role;
  /** The person's own address, if they gave one, and whether they want notifications. */
  email?: string | null;
  notifyEmail?: boolean;
  csrfToken: string;
}

/** `pending` when an administrator must approve; `active` when an access code opened the account and signed the person in. */
export type RegisterResponse = { status: "pending" } | (Session & { status: "active" });

export interface PermissionsResponse {
  role: Role;
  permissions: Permission[];
}

export interface ModelSummary {
  id: string;
  name: string;
  owner: string;
  ownerId: string;
  latestVersion: number;
  latestStatus: string;
  createdAt: string;
  updatedAt: string;
}

export interface ModelDetail extends ModelSummary {
  body: ArchitectureModel;
}

export interface ImportResponse {
  model: ModelSummary;
  warnings: ValidationIssue[];
}

export interface VersionInfo {
  version: number;
  status: string;
  createdBy: string;
  createdAt: string;
  components: number;
  flows: number;
  analyses: number;
}

export interface VersionDetail extends VersionInfo {
  body: ArchitectureModel;
}

export interface ScoreEntry {
  threatId: string;
  score: number;
  severity: Severity;
}

export interface AnalysisSummary {
  threats: number;
  issues: number;
  conflicts: number;
  maxScore: number;
  bySeverity: Record<Severity, number>;
  byCategory: Record<string, number>;
}

export interface AnalysisRunSummary {
  id: string;
  modelId: string;
  version: number;
  runBy: string;
  createdAt: string;
  rulesetVersion: string;
  thresholds: RiskThresholds;
  disabledRules: string[];
  inputHash: string;
  summary: AnalysisSummary;
  durationMs: number;
}

export interface AnalysisRun extends AnalysisRunSummary {
  modelName: string;
  versionId: string;
  issues: ValidationIssue[];
  threats: Threat[];
  scores: ScoreEntry[];
  conflicts: Array<{ componentId: string; controlA: string; controlB: string; reason: string }>;
}

export interface ReviewInfo {
  id: string;
  status: "submitted" | "approved" | "rejected";
  modelId: string;
  modelName: string;
  version: number;
  submittedBy: string;
  submittedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  comment: string | null;
  versionId: string;
}

export interface ReviewDetail extends ReviewInfo {
  analysis: { id: string; createdAt: string; inputHash: string; rulesetVersion: string; summary: AnalysisSummary } | null;
}

export interface ConfigResponse {
  thresholds: RiskThresholds;
  disabledRules: string[];
  updated: {
    thresholds: { updatedBy: string | null; updatedAt: string } | null;
    disabledRules: { updatedBy: string | null; updatedAt: string } | null;
  };
}

export interface PublicUser {
  id: string;
  username: string;
  role: Role;
  disabled: boolean;
  createdAt: string;
  email?: string | null;
  notifyEmail?: boolean;
  /** Asked for by the person and not yet approved. */
  pending?: boolean;
}

export interface AuditEventView {
  id: number;
  timestamp: string;
  actor: string | null;
  action: AuditAction;
  target: string | null;
  outcome: "success" | "denied" | "failure";
  details: Record<string, unknown>;
  hash: string;
}

export interface ThreatChange {
  key: string;
  ruleId: string;
  subjectId: string;
  title: string;
  severity: Severity;
  score: number;
}

export interface Comparison {
  from: { version: number; status: string; summary: AnalysisSummary };
  to: { version: number; status: string; summary: AnalysisSummary };
  thresholds: RiskThresholds;
  structure: ModelDiff;
  risk: {
    delta: Record<string, number>;
    added: ThreatChange[];
    removed: ThreatChange[];
    changedSeverity: Array<ThreatChange & { from: Severity; to: Severity }>;
  };
}
