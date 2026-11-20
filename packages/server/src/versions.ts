import { randomUUID } from "node:crypto";
import type { ArchitectureModel } from "@policytwin/shared";
import { withTransaction, type Db } from "./db";

/** Owner: account 1. Version history. Versions are numbered 1, 2, 3, ... per model. */

export interface VersionInfo {
  version: number;
  status: string;
  createdBy: string;
  createdAt: string;
  components: number;
  flows: number;
  analyses: number;
}

interface InfoRow {
  version: number;
  status: string;
  created_by: string;
  created_at: Date;
  components: number;
  flows: number;
  analyses: number;
}

const toInfo = (r: InfoRow): VersionInfo => ({
  version: r.version,
  status: r.status,
  createdBy: r.created_by,
  createdAt: r.created_at.toISOString(),
  components: r.components,
  flows: r.flows,
  analyses: r.analyses,
});

const INFO_SQL = `
  SELECT v.version, v.status, u.username AS created_by, v.created_at,
         COALESCE(jsonb_array_length(v.body -> 'components'), 0)::int AS components,
         COALESCE(jsonb_array_length(v.body -> 'flows'), 0)::int AS flows,
         (SELECT count(*)::int FROM analysis_runs r WHERE r.model_version_id = v.id) AS analyses
  FROM model_versions v JOIN users u ON u.id = v.created_by`;

export async function listVersions(db: Db, modelId: string): Promise<VersionInfo[]> {
  const { rows } = await db.query<InfoRow>(`${INFO_SQL} WHERE v.model_id = $1 ORDER BY v.version DESC`, [modelId]);
  return rows.map(toInfo);
}

export async function getVersionInfo(db: Db, modelId: string, version: number): Promise<VersionInfo | null> {
  const { rows } = await db.query<InfoRow>(`${INFO_SQL} WHERE v.model_id = $1 AND v.version = $2`, [modelId, version]);
  return rows[0] ? toInfo(rows[0]) : null;
}

export type NewVersion =
  | { result: "created"; version: number }
  | { result: "not_ready" } // the latest version is still being edited or is waiting for review
  | { result: "conflict" } // someone else created a version at the same moment
  | { result: "not_found" };

/**
 * Starts the next draft version, copying the latest body (or using `body` if given). It is only
 * allowed once the latest version has been reviewed (approved or rejected), so a version that is
 * being edited or reviewed is never forked.
 */
export async function createVersion(db: Db, modelId: string, userId: string, body?: ArchitectureModel): Promise<NewVersion> {
  try {
    return await withTransaction<NewVersion>(db, async (tx) => {
      const latest = await tx.query<{ version: number; status: string; body: unknown }>(
        "SELECT version, status, body FROM model_versions WHERE model_id = $1 ORDER BY version DESC LIMIT 1 FOR UPDATE",
        [modelId],
      );
      const row = latest.rows[0];
      if (!row) return { result: "not_found" };
      if (row.status !== "approved" && row.status !== "rejected") return { result: "not_ready" };

      const next = row.version + 1;
      await tx.query(
        "INSERT INTO model_versions (id, model_id, version, body, status, created_by) VALUES ($1, $2, $3, $4, 'draft', $5)",
        [randomUUID(), modelId, next, JSON.stringify(body ?? row.body), userId],
      );
      await tx.query("UPDATE models SET updated_at = now() WHERE id = $1", [modelId]);
      return { result: "created", version: next };
    });
  } catch (err) {
    // Two requests raced for the same number: the unique (model, version) constraint stops the second.
    if ((err as { code?: string }).code === "23505") return { result: "conflict" };
    throw err;
  }
}
