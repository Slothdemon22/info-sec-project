import pg from "pg";
import { runMigrations } from "./migrate";

export type Db = pg.Pool;

/** Owner: account 1 (data). All queries must be parameterized ($1, $2, ...). */
export function openDb(url = process.env.DATABASE_URL, options: pg.PoolConfig = {}): Db {
  if (!url) throw new Error("DATABASE_URL is not set (copy .env.example to .env).");
  return new pg.Pool({ connectionString: url, max: 10, ...options });
}

/** Brings the schema up to date. See `migrations/` for the SQL and `migrate.ts` for the runner. */
export async function migrate(db: Db): Promise<void> {
  await runMigrations(db);
}
