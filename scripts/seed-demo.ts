// Owner: account 4. Usage: SEED_PASSWORD='a long passphrase' npm run seed:demo
// Adds the seed users (admin, analyst, viewer) and three demo models with a stored analysis each,
// so a fresh install has something to look at. Safe to run again: nothing is duplicated.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ArchitectureModelSchema } from "@policytwin/shared";
import { appendAudit } from "../packages/server/src/audit";
import { loadAnalysisConfig, loadVersion, runAnalysis, storeRun } from "../packages/server/src/analysis";
import { openDb, type Db } from "../packages/server/src/db";
import { loadEnv } from "../packages/server/src/env";
import { runMigrations } from "../packages/server/src/migrate";
import { createModel } from "../packages/server/src/models";
import { seedUsers } from "../tests/helpers/seed";

export const DEMO_MODELS: ReadonlyArray<{ name: string; file: string }> = [
  { name: "Demo: web shop (sound design)", file: "good-architecture.json" },
  { name: "Demo: customer portal (unencrypted data)", file: "adverse-unencrypted-pii.json" },
  { name: "Demo: partner feed (exposed datastore)", file: "adverse-exposed-datastore.json" },
];

export async function seedDemo(db: Db, password: string, fixtures = resolve(import.meta.dirname, "../fixtures")) {
  const users = await seedUsers(db, password);
  const { rows } = await db.query<{ id: string }>("SELECT id FROM users WHERE username = 'seed-analyst'");
  const ownerId = rows[0]?.id;
  if (!ownerId) throw new Error("The seed analyst is missing.");
  const created: string[] = [];
  for (const demo of DEMO_MODELS) {
    const exists = await db.query("SELECT 1 FROM models WHERE name = $1 AND owner_id = $2", [demo.name, ownerId]);
    if (exists.rowCount) continue;
    const body = ArchitectureModelSchema.parse(JSON.parse(readFileSync(resolve(fixtures, demo.file), "utf8")));
    const model = await createModel(db, ownerId, demo.name, body);
    const version = await loadVersion(db, model.id);
    if (!version) throw new Error("A new model has no first version.");
    await storeRun(db, version.id, ownerId, runAnalysis(version.body, await loadAnalysisConfig(db)));
    created.push(demo.name);
  }
  await appendAudit(db, { actorId: null, action: "admin_action", target: "seed", outcome: "success", details: { action: "seed_demo", users: users.created.length, models: created.length } });
  return { users, models: created };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  loadEnv();
  const password = process.env.SEED_PASSWORD;
  if (!password) {
    console.error("Set SEED_PASSWORD to a passphrase of at least 12 characters. There is no default.");
    process.exit(1);
  }
  const db = openDb();
  try {
    await runMigrations(db);
    const r = await seedDemo(db, password);
    console.log(`Users created: ${r.users.created.join(", ") || "none"}. Models created: ${r.models.length}.`);
  } catch (err) {
    console.error(err instanceof Error && err.name === "UserError" ? "That password does not meet the policy." : (err as Error).message);
    process.exitCode = 1;
  } finally {
    await db.end();
  }
}
