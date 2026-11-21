import { hashOf } from "./canonical";
import { withTransaction, type Db } from "./db";

/** Owner: account 1. Config table access. Values are JSON; every real change is audited by the caller. */

export interface ConfigMeta {
  updatedBy: string | null;
  updatedAt: string;
}

export async function readConfigMeta(db: Db): Promise<Record<string, ConfigMeta>> {
  const { rows } = await db.query<{ key: string; updated_at: Date; updated_by: string | null }>(
    `SELECT c.key, c.updated_at, u.username AS updated_by
     FROM config c LEFT JOIN users u ON u.id = c.updated_by`,
  );
  return Object.fromEntries(rows.map((r) => [r.key, { updatedBy: r.updated_by, updatedAt: r.updated_at.toISOString() }]));
}

export interface ConfigUpdate {
  changed: boolean;
  from: unknown;
}

/**
 * Sets `key` to `value`. The current value is locked first, so concurrent updates are applied one
 * after the other and each one reports the value it actually replaced. Writing an identical value
 * changes nothing.
 */
export async function updateConfig(db: Db, key: string, value: unknown, userId: string): Promise<ConfigUpdate> {
  return withTransaction<ConfigUpdate>(db, async (tx) => {
    const current = await tx.query<{ value: unknown }>("SELECT value FROM config WHERE key = $1 FOR UPDATE", [key]);
    const row = current.rows[0];
    if (row && hashOf(row.value) === hashOf(value)) return { changed: false, from: row.value };
    await tx.query(
      `INSERT INTO config (key, value, updated_by, updated_at) VALUES ($1, $2::jsonb, $3, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [key, JSON.stringify(value), userId],
    );
    return { changed: true, from: row?.value ?? null };
  });
}
