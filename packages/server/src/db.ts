import pg from "pg";
import { runMigrations } from "./migrate";

export type Db = pg.Pool;

/** Owner: account 1 (data). All queries must be parameterized ($1, $2, ...). */
export function openDb(url = process.env.DATABASE_URL, options: pg.PoolConfig = {}): Db {
  if (!url) throw new Error("DATABASE_URL is not set (copy .env.example to .env).");
  return new pg.Pool({ connectionString: url, max: 10, ...options });
}

/** Anything that can run a query: the pool itself or a client checked out for a transaction. */
export interface Queryable {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, values?: unknown[]): Promise<pg.QueryResult<R>>;
}

/** Runs `fn` in a transaction, committing on success and rolling back if it throws. */
export async function withTransaction<T>(db: Db, fn: (tx: Queryable) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Brings the schema up to date. See `migrations/` for the SQL and `migrate.ts` for the runner. */
export async function migrate(db: Db): Promise<void> {
  await runMigrations(db);
}
