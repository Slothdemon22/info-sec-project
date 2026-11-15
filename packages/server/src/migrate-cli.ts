import { loadEnv } from "./env";
import { openDb } from "./db";
import { runMigrations } from "./migrate";

loadEnv();
const db = openDb();
try {
  const { applied, alreadyApplied } = await runMigrations(db);
  console.log(
    applied.length === 0
      ? `Database is up to date (${alreadyApplied} migrations applied).`
      : `Applied migrations: ${applied.join(", ")} (${alreadyApplied} were already applied).`,
  );
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await db.end();
}
