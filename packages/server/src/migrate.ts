import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import type { Db } from "./db";

/** Owner: account 1. Ordered, checksummed SQL migrations applied inside transactions. */

export interface Migration {
  version: number;
  name: string;
  sql: string;
  checksum: string;
}

const MIGRATION_LOCK = 727275; // advisory lock key so two processes never migrate at once
const FILE_PATTERN = /^(\d{3})_([a-z0-9_]+)\.sql$/;

export const DEFAULT_MIGRATIONS_DIR = fileURLToPath(new URL("../migrations", import.meta.url));

/** Reads `NNN_name.sql` files. Versions must start at 1 and be contiguous with no duplicates. */
export function loadMigrations(dir: string = DEFAULT_MIGRATIONS_DIR): Migration[] {
  const migrations = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .map((file) => {
      const m = FILE_PATTERN.exec(file);
      if (!m) throw new Error(`Invalid migration file name: ${file}`);
      const sql = readFileSync(join(dir, file), "utf8");
      return {
        version: Number(m[1]),
        name: m[2] as string,
        sql,
        checksum: createHash("sha256").update(sql).digest("hex"),
      };
    })
    .sort((a, b) => a.version - b.version);

  migrations.forEach((m, i) => {
    if (m.version !== i + 1) {
      throw new Error(`Migration versions must be contiguous from 1; found ${m.version} at position ${i + 1}`);
    }
  });
  return migrations;
}

export interface MigrationResult {
  applied: number[];
  alreadyApplied: number;
}

/**
 * Applies pending migrations in order. Each runs in its own transaction, so a failure leaves the
 * database at the last good version. Throws if an applied migration was edited afterwards.
 */
export async function runMigrations(
  db: Db,
  migrations: Migration[] = loadMigrations(),
): Promise<MigrationResult> {
  const client = await db.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version    INTEGER PRIMARY KEY,
        name       TEXT NOT NULL,
        checksum   TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);

    const { rows } = await client.query<{ version: number; checksum: string }>(
      "SELECT version, checksum FROM schema_migrations ORDER BY version",
    );
    const done = new Map(rows.map((r) => [r.version, r.checksum]));

    for (const [version, checksum] of done) {
      const known = migrations.find((m) => m.version === version);
      if (!known) throw new Error(`Database has migration ${version} that is not in the codebase.`);
      if (known.checksum !== checksum) {
        throw new Error(`Migration ${version} (${known.name}) was modified after being applied.`);
      }
    }

    const applied: number[] = [];
    for (const m of migrations.filter((x) => !done.has(x.version))) {
      try {
        await client.query("BEGIN");
        await client.query(m.sql);
        await client.query(
          "INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)",
          [m.version, m.name, m.checksum],
        );
        await client.query("COMMIT");
        applied.push(m.version);
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw new Error(`Migration ${m.version} (${m.name}) failed: ${(err as Error).message}`);
      }
    }
    return { applied, alreadyApplied: done.size };
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK]).catch(() => undefined);
    client.release();
  }
}
