import { randomUUID } from "node:crypto";
import type { ArchitectureModel } from "@policytwin/shared";
import { withTransaction, type Db } from "./db";

/** Owner: account 1. Model repository. All queries are parameterized; ids are generated here. */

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

interface SummaryRow {
  id: string;
  name: string;
  owner: string;
  owner_id: string;
  version: number;
  status: string;
  created_at: Date;
  updated_at: Date;
}

const SUMMARY_SQL = `
  SELECT m.id, m.name, u.username AS owner, m.owner_id, m.created_at, m.updated_at, v.version, v.status
  FROM models m
  JOIN users u ON u.id = m.owner_id
  JOIN LATERAL (
    SELECT version, status FROM model_versions WHERE model_id = m.id ORDER BY version DESC LIMIT 1
  ) v ON TRUE`;

function toSummary(r: SummaryRow): ModelSummary {
  return {
    id: r.id,
    name: r.name,
    owner: r.owner,
    ownerId: r.owner_id,
    latestVersion: r.version,
    latestStatus: r.status,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
}

export const emptyModel = (name: string): ArchitectureModel => ({ name, components: [], boundaries: [], flows: [] });

/** Ids must be unique within components, boundaries and flows. Returns readable problems. */
export function duplicateIds(model: ArchitectureModel): string[] {
  const problems: string[] = [];
  const check = (kind: string, items: { id: string }[]) => {
    const seen = new Set<string>();
    for (const { id } of items) {
      if (seen.has(id)) problems.push(`${kind}: duplicate id "${id}"`);
      seen.add(id);
    }
  };
  check("components", model.components);
  check("boundaries", model.boundaries);
  check("flows", model.flows);
  return problems.slice(0, 20);
}

export async function createModel(
  db: Db,
  ownerId: string,
  name: string,
  body: ArchitectureModel,
): Promise<ModelSummary> {
  const id = randomUUID();
  await withTransaction(db, async (tx) => {
    await tx.query("INSERT INTO models (id, owner_id, name) VALUES ($1, $2, $3)", [id, ownerId, name]);
    await tx.query(
      "INSERT INTO model_versions (id, model_id, version, body, status, created_by) VALUES ($1, $2, 1, $3, 'draft', $4)",
      [randomUUID(), id, JSON.stringify({ ...body, name }), ownerId],
    );
  });
  return (await getModelSummary(db, id)) as ModelSummary;
}

export async function listModels(db: Db, limit: number, offset: number): Promise<ModelSummary[]> {
  const { rows } = await db.query<SummaryRow>(
    `${SUMMARY_SQL} ORDER BY m.updated_at DESC, m.name LIMIT $1 OFFSET $2`,
    [limit, offset],
  );
  return rows.map(toSummary);
}

export async function getModelSummary(db: Db, id: string): Promise<ModelSummary | null> {
  const { rows } = await db.query<SummaryRow>(`${SUMMARY_SQL} WHERE m.id = $1`, [id]);
  return rows[0] ? toSummary(rows[0]) : null;
}

export async function getModel(db: Db, id: string): Promise<ModelDetail | null> {
  const summary = await getModelSummary(db, id);
  if (!summary) return null;
  const { rows } = await db.query<{ body: ArchitectureModel }>(
    "SELECT body FROM model_versions WHERE model_id = $1 AND version = $2",
    [id, summary.latestVersion],
  );
  return rows[0] ? { ...summary, body: rows[0].body } : null;
}

export async function renameModel(db: Db, id: string, name: string): Promise<void> {
  await db.query("UPDATE models SET name = $2, updated_at = now() WHERE id = $1", [id, name]);
}

export type DraftUpdate = "updated" | "not_draft" | "not_found";

/** Replaces the body of the latest version, but only while it is still a draft. */
export async function updateDraftBody(db: Db, id: string, body: ArchitectureModel): Promise<DraftUpdate> {
  return withTransaction<DraftUpdate>(db, async (tx) => {
    const latest = await tx.query<{ id: string; status: string }>(
      "SELECT id, status FROM model_versions WHERE model_id = $1 ORDER BY version DESC LIMIT 1 FOR UPDATE",
      [id],
    );
    const row = latest.rows[0];
    if (!row) return "not_found";
    if (row.status !== "draft") return "not_draft";
    await tx.query("UPDATE model_versions SET body = $2 WHERE id = $1", [row.id, JSON.stringify(body)]);
    await tx.query("UPDATE models SET updated_at = now() WHERE id = $1", [id]);
    return "updated";
  });
}

export async function deleteModel(db: Db, id: string): Promise<boolean> {
  const res = await db.query("DELETE FROM models WHERE id = $1", [id]);
  return (res.rowCount ?? 0) > 0;
}
