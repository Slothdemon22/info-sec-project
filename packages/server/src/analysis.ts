import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { z } from "zod";
import {
  DEFAULT_THRESHOLDS, RULESET_VERSION, findConflicts, generateThreats, scoreThreats, validateModel,
} from "@policytwin/engine";
import {
  ArchitectureModelSchema, RiskThresholdsSchema, type ArchitectureModel, type ControlConflict, type RiskThresholds,
  type Severity, type Threat, type ValidationIssue,
} from "@policytwin/shared";
import { hashOf } from "./canonical";
import type { Db } from "./db";

/** Owner: account 1. Runs the security engine and stores every run with what it used. */

export const DisabledRulesSchema = z.array(z.string().regex(/^[A-Za-z0-9-]{3,40}$/)).max(100);

export interface AnalysisConfig {
  thresholds: RiskThresholds;
  disabledRules: string[];
}

export interface ScoreEntry {
  threatId: string;
  score: number;
  severity: Severity;
}

export interface ComponentConflict extends ControlConflict {
  componentId: string;
}

export interface AnalysisSummary {
  threats: number;
  issues: number;
  conflicts: number;
  maxScore: number;
  bySeverity: Record<Severity, number>;
  byCategory: Record<string, number>;
}

export interface AnalysisResult {
  rulesetVersion: string;
  thresholds: RiskThresholds;
  disabledRules: string[];
  inputHash: string;
  issues: ValidationIssue[];
  threats: Threat[];
  scores: ScoreEntry[];
  conflicts: ComponentConflict[];
  summary: AnalysisSummary;
  durationMs: number;
}

/** Reads thresholds and disabled rules from the config table, falling back to safe defaults. */
export async function loadAnalysisConfig(db: Db): Promise<AnalysisConfig> {
  const { rows } = await db.query<{ key: string; value: unknown }>(
    "SELECT key, value FROM config WHERE key IN ('risk.thresholds', 'rules.disabled')",
  );
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  const thresholds = RiskThresholdsSchema.safeParse(byKey.get("risk.thresholds"));
  const disabled = DisabledRulesSchema.safeParse(byKey.get("rules.disabled"));
  return {
    thresholds: thresholds.success ? thresholds.data : DEFAULT_THRESHOLDS,
    disabledRules: disabled.success ? [...disabled.data].sort() : [],
  };
}

/** Pure: the same model and configuration always give the same result (apart from timing). */
export function runAnalysis(model: ArchitectureModel, config: AnalysisConfig): AnalysisResult {
  const started = performance.now();
  const disabled = new Set(config.disabledRules);

  const issues = validateModel(model);
  const threats = generateThreats(model).filter((t) => !disabled.has(t.evidence.ruleId));
  const scores: ScoreEntry[] = scoreThreats(threats, config.thresholds).map(({ threatId, score, severity }) => ({
    threatId, score, severity,
  }));
  const conflicts: ComponentConflict[] = model.components.flatMap((c) =>
    findConflicts(c.controls).map((x) => ({ componentId: c.id, ...x })),
  );

  const bySeverity: Record<Severity, number> = { low: 0, medium: 0, high: 0, critical: 0 };
  for (const s of scores) bySeverity[s.severity] += 1;
  const byCategory: Record<string, number> = {};
  for (const t of threats) byCategory[t.category] = (byCategory[t.category] ?? 0) + 1;

  return {
    rulesetVersion: RULESET_VERSION,
    thresholds: config.thresholds,
    disabledRules: config.disabledRules,
    inputHash: hashOf(model),
    issues,
    threats,
    scores,
    conflicts,
    summary: {
      threats: threats.length,
      issues: issues.length,
      conflicts: conflicts.length,
      maxScore: scores.reduce((m, s) => Math.max(m, s.score), 0),
      bySeverity,
      byCategory,
    },
    durationMs: Math.max(0, Math.ceil(performance.now() - started)),
  };
}

export interface VersionRow {
  id: string;
  modelId: string;
  modelName: string;
  version: number;
  status: string;
  body: ArchitectureModel;
}

/** Loads one version of a model (the latest when `version` is omitted). */
export async function loadVersion(db: Db, modelId: string, version?: number): Promise<VersionRow | null> {
  const { rows } = await db.query<{ id: string; model_id: string; name: string; version: number; status: string; body: unknown }>(
    `SELECT v.id, v.model_id, m.name, v.version, v.status, v.body
     FROM model_versions v JOIN models m ON m.id = v.model_id
     WHERE v.model_id = $1 AND ($2::int IS NULL OR v.version = $2)
     ORDER BY v.version DESC LIMIT 1`,
    [modelId, version ?? null],
  );
  const row = rows[0];
  if (!row) return null;
  const body = ArchitectureModelSchema.safeParse(row.body);
  if (!body.success) return null;
  return { id: row.id, modelId: row.model_id, modelName: row.name, version: row.version, status: row.status, body: body.data };
}

export async function storeRun(db: Db, versionId: string, userId: string, result: AnalysisResult): Promise<string> {
  const id = randomUUID();
  await db.query(
    `INSERT INTO analysis_runs
       (id, model_version_id, run_by, ruleset_version, thresholds, disabled_rules, input_hash,
        issues, threats, scores, conflicts, summary, duration_ms)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      id, versionId, userId, result.rulesetVersion, JSON.stringify(result.thresholds),
      JSON.stringify(result.disabledRules), result.inputHash, JSON.stringify(result.issues),
      JSON.stringify(result.threats), JSON.stringify(result.scores), JSON.stringify(result.conflicts),
      JSON.stringify(result.summary), result.durationMs,
    ],
  );
  return id;
}

export interface StoredRun extends AnalysisResult {
  id: string;
  modelId: string;
  modelName: string;
  version: number;
  versionId: string;
  runBy: string;
  createdAt: string;
}

interface RunRow {
  id: string;
  model_version_id: string;
  model_id: string;
  model_name: string;
  version: number;
  run_by: string;
  created_at: Date;
  ruleset_version: string;
  thresholds: RiskThresholds;
  disabled_rules: string[];
  input_hash: string;
  issues: ValidationIssue[];
  threats: Threat[];
  scores: ScoreEntry[];
  conflicts: ComponentConflict[];
  summary: AnalysisSummary;
  duration_ms: number;
}

const RUN_SQL = `
  SELECT r.*, v.model_id, v.version, m.name AS model_name, u.username AS run_by
  FROM analysis_runs r
  JOIN model_versions v ON v.id = r.model_version_id
  JOIN models m ON m.id = v.model_id
  JOIN users u ON u.id = r.run_by`;

function toRun(r: RunRow): StoredRun {
  return {
    id: r.id, modelId: r.model_id, modelName: r.model_name, version: r.version, versionId: r.model_version_id,
    runBy: r.run_by, createdAt: r.created_at.toISOString(), rulesetVersion: r.ruleset_version,
    thresholds: r.thresholds, disabledRules: r.disabled_rules, inputHash: r.input_hash, issues: r.issues,
    threats: r.threats, scores: r.scores, conflicts: r.conflicts, summary: r.summary, durationMs: r.duration_ms,
  };
}

export async function getRun(db: Db, id: string): Promise<StoredRun | null> {
  const { rows } = await db.query<RunRow>(`${RUN_SQL} WHERE r.id = $1`, [id]);
  return rows[0] ? toRun(rows[0]) : null;
}

export async function listRuns(db: Db, modelId: string, version: number | undefined, limit: number, offset: number): Promise<StoredRun[]> {
  const { rows } = await db.query<RunRow>(
    `${RUN_SQL} WHERE v.model_id = $1 AND ($2::int IS NULL OR v.version = $2)
     ORDER BY r.created_at DESC, r.id LIMIT $3 OFFSET $4`,
    [modelId, version ?? null, limit, offset],
  );
  return rows.map(toRun);
}

export async function latestRun(db: Db, versionId: string): Promise<StoredRun | null> {
  const { rows } = await db.query<RunRow>(
    `${RUN_SQL} WHERE r.model_version_id = $1 ORDER BY r.created_at DESC, r.id LIMIT 1`,
    [versionId],
  );
  return rows[0] ? toRun(rows[0]) : null;
}
