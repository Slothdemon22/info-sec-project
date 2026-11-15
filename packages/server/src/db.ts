import pg from "pg";

export type Db = pg.Pool;

/** Owner: account 1 (data). All queries must be parameterized ($1, $2, ...). */
export function openDb(url = process.env.DATABASE_URL, options: pg.PoolConfig = {}): Db {
  if (!url) throw new Error("DATABASE_URL is not set (copy .env.example to .env).");
  return new pg.Pool({ connectionString: url, max: 10, ...options });
}

export async function migrate(db: Db): Promise<void> {
  await db.query(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin','analyst','viewer')),
      failed_logins INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS models (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id),
      name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS model_versions (
      id TEXT PRIMARY KEY,
      model_id TEXT NOT NULL REFERENCES models(id),
      version INTEGER NOT NULL,
      body JSONB NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      created_at TEXT NOT NULL,
      UNIQUE (model_id, version)
    );
    CREATE TABLE IF NOT EXISTS audit_events (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      timestamp TEXT NOT NULL,
      actor_id TEXT,
      action TEXT NOT NULL,
      target TEXT,
      outcome TEXT NOT NULL,
      details TEXT NOT NULL,
      prev_hash TEXT NOT NULL,
      hash TEXT NOT NULL
    );
    CREATE OR REPLACE FUNCTION audit_immutable() RETURNS trigger AS $$
    BEGIN RAISE EXCEPTION 'audit log is append-only'; END;
    $$ LANGUAGE plpgsql;
    DROP TRIGGER IF EXISTS audit_no_mod ON audit_events;
    CREATE TRIGGER audit_no_mod BEFORE UPDATE OR DELETE ON audit_events
      FOR EACH ROW EXECUTE FUNCTION audit_immutable();
    DROP TRIGGER IF EXISTS audit_no_truncate ON audit_events;
    CREATE TRIGGER audit_no_truncate BEFORE TRUNCATE ON audit_events
      FOR EACH STATEMENT EXECUTE FUNCTION audit_immutable();
  `);
}
