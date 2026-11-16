// Owner: account 4. Usage: SEED_PASSWORD='a long passphrase' npm run seed:users
// Creates one admin, one analyst and one viewer in the development database.
import { loadEnv } from "../packages/server/src/env";
import { openDb } from "../packages/server/src/db";
import { runMigrations } from "../packages/server/src/migrate";
import { seedUsers } from "../tests/helpers/seed";

loadEnv();
const password = process.env.SEED_PASSWORD;
if (!password) {
  console.error("Set SEED_PASSWORD to a passphrase of at least 12 characters. There is no default.");
  process.exit(1);
}
const db = openDb();
try {
  await runMigrations(db);
  const { created, skipped } = await seedUsers(db, password);
  console.log(`Created: ${created.join(", ") || "none"}. Already there: ${skipped.join(", ") || "none"}.`);
} catch (err) {
  console.error(err instanceof Error && err.name === "UserError" ? "That password does not meet the policy." : (err as Error).message);
  process.exitCode = 1;
} finally {
  await db.end();
}
