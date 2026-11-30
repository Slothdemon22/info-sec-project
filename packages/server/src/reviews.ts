import { randomUUID } from "node:crypto";
import { withTransaction, type Db } from "./db";

/**
 * Owner: account 1. Review workflow state machine:
 *   draft --submit--> submitted --approve--> approved
 *                              \--reject---> rejected
 * A version only moves forward, and each step happens inside one transaction that locks the rows
 * it changes, so two requests can never both win.
 */

export type ReviewStatus = "submitted" | "approved" | "rejected";

export type SubmitOutcome =
  | { result: "submitted"; reviewId: string }
  | { result: "not_draft" }
  | { result: "not_found" };

export async function submitReview(db: Db, versionId: string, userId: string): Promise<SubmitOutcome> {
  try {
    return await withTransaction<SubmitOutcome>(db, async (tx) => {
      const found = await tx.query<{ status: string }>("SELECT status FROM model_versions WHERE id = $1 FOR UPDATE", [versionId]);
      const row = found.rows[0];
      if (!row) return { result: "not_found" };
      if (row.status !== "draft") return { result: "not_draft" };

      const reviewId = randomUUID();
      await tx.query("INSERT INTO reviews (id, model_version_id, submitted_by) VALUES ($1, $2, $3)", [reviewId, versionId, userId]);
      await tx.query("UPDATE model_versions SET status = 'submitted' WHERE id = $1", [versionId]);
      return { result: "submitted", reviewId };
    });
  } catch (err) {
    // The unique index allows only one open review per version.
    if ((err as { code?: string }).code === "23505") return { result: "not_draft" };
    throw err;
  }
}

export type DecisionOutcome =
  | { result: "decided"; status: Exclude<ReviewStatus, "submitted">; versionId: string; version: number; modelId: string; submittedBy: string }
  | { result: "not_found" }
  | { result: "not_open" }
  | { result: "self_review" };

export async function decideReview(
  db: Db,
  reviewId: string,
  deciderId: string,
  decision: "approve" | "reject",
  comment: string | null,
): Promise<DecisionOutcome> {
  return withTransaction<DecisionOutcome>(db, async (tx) => {
    const found = await tx.query<{ status: string; submitted_by: string; model_version_id: string; version: number; model_id: string }>(
      `SELECT r.status, r.submitted_by, r.model_version_id, v.version, v.model_id
       FROM reviews r JOIN model_versions v ON v.id = r.model_version_id
       WHERE r.id = $1 FOR UPDATE OF r`,
      [reviewId],
    );
    const row = found.rows[0];
    if (!row) return { result: "not_found" };
    if (row.status !== "submitted") return { result: "not_open" };
    // Four eyes: whoever submitted a version can never be the one who approves or rejects it.
    if (row.submitted_by === deciderId) return { result: "self_review" };

    const status = decision === "approve" ? "approved" : "rejected";
    await tx.query(
      "UPDATE reviews SET status = $2, decided_by = $3, decided_at = now(), comment = $4 WHERE id = $1",
      [reviewId, status, deciderId, comment],
    );
    await tx.query("UPDATE model_versions SET status = $2 WHERE id = $1", [row.model_version_id, status]);
    return { result: "decided", status, versionId: row.model_version_id, version: row.version, modelId: row.model_id, submittedBy: row.submitted_by };
  });
}

export interface ReviewInfo {
  id: string;
  status: ReviewStatus;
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

interface ReviewRow {
  id: string;
  status: ReviewStatus;
  model_id: string;
  model_name: string;
  version: number;
  submitted_by: string;
  submitted_at: Date;
  decided_by: string | null;
  decided_at: Date | null;
  comment: string | null;
  model_version_id: string;
}

const REVIEW_SQL = `
  SELECT r.id, r.status, r.submitted_at, r.decided_at, r.comment, r.model_version_id,
         v.version, v.model_id, m.name AS model_name, su.username AS submitted_by, du.username AS decided_by
  FROM reviews r
  JOIN model_versions v ON v.id = r.model_version_id
  JOIN models m ON m.id = v.model_id
  JOIN users su ON su.id = r.submitted_by
  LEFT JOIN users du ON du.id = r.decided_by`;

const toInfo = (r: ReviewRow): ReviewInfo => ({
  id: r.id,
  status: r.status,
  modelId: r.model_id,
  modelName: r.model_name,
  version: r.version,
  submittedBy: r.submitted_by,
  submittedAt: r.submitted_at.toISOString(),
  decidedBy: r.decided_by,
  decidedAt: r.decided_at ? r.decided_at.toISOString() : null,
  comment: r.comment,
  versionId: r.model_version_id,
});

export async function listReviews(db: Db, status: ReviewStatus | undefined, limit: number, offset: number): Promise<ReviewInfo[]> {
  const { rows } = await db.query<ReviewRow>(
    `${REVIEW_SQL} WHERE ($1::text IS NULL OR r.status = $1) ORDER BY r.submitted_at DESC, r.id LIMIT $2 OFFSET $3`,
    [status ?? null, limit, offset],
  );
  return rows.map(toInfo);
}

export async function latestReviewForVersion(db: Db, versionId: string): Promise<ReviewInfo | null> {
  const { rows } = await db.query<ReviewRow>(
    `${REVIEW_SQL} WHERE r.model_version_id = $1 ORDER BY r.submitted_at DESC, r.id LIMIT 1`,
    [versionId],
  );
  return rows[0] ? toInfo(rows[0]) : null;
}

export async function getReview(db: Db, id: string): Promise<ReviewInfo | null> {
  const { rows } = await db.query<ReviewRow>(`${REVIEW_SQL} WHERE r.id = $1`, [id]);
  return rows[0] ? toInfo(rows[0]) : null;
}
