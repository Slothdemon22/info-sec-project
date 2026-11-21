// Owner: account 4. Recovery when nobody can sign in as an administrator.
// Usage: NEW_PASSWORD='a long passphrase' npm run admin:reset -- <username> [--enable]
// Needs access to the database and Redis, so only someone who runs the server can use it. It
// follows the normal password policy, ends the person's sessions, clears a login lockout and
// writes the change to the audit log.
import { checkPassword } from "@policytwin/shared";
import { appendAudit } from "../packages/server/src/audit";
import { openDb, type Db } from "../packages/server/src/db";
import { loadEnv } from "../packages/server/src/env";
import { hashPassword } from "../packages/server/src/passwords";
import { createSessionStore, openRedis, type Redis } from "../packages/server/src/redis";
import { updatePasswordHash } from "../packages/server/src/users";

export type ResetResult = { ok: true; sessionsEnded: number } | { ok: false; reason: "not_found" | "weak_password" };

export async function resetPassword(db: Db, redis: Redis, username: string, password: string, options: { enable?: boolean; keyPrefix?: string } = {}): Promise<ResetResult> {
  const { rows } = await db.query<{ id: string; username: string }>("SELECT id, username FROM users WHERE lower(username) = lower($1)", [username]);
  const user = rows[0];
  if (!user) return { ok: false, reason: "not_found" };
  if (checkPassword(password, { username: user.username }).length > 0) return { ok: false, reason: "weak_password" };

  await updatePasswordHash(db, user.id, await hashPassword(password));
  if (options.enable) await db.query("UPDATE users SET disabled = false, updated_at = now() WHERE id = $1", [user.id]);
  const sessionsEnded = await createSessionStore(redis).destroyAllForUser(user.id);
  await redis.del(`${options.keyPrefix ?? ""}login:user:${user.username.toLowerCase()}`);
  await appendAudit(db, {
    actorId: null, action: "password_change", target: `user:${user.id}`, outcome: "success",
    details: { action: "offline_reset", enabled: options.enable === true },
  });
  return { ok: true, sessionsEnded };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  loadEnv();
  const username = process.argv[2];
  const password = process.env.NEW_PASSWORD;
  if (!username || !password) {
    console.error("Usage: NEW_PASSWORD='a long passphrase' npm run admin:reset -- <username> [--enable]");
    process.exit(1);
  }
  const db = openDb();
  const redis = await openRedis();
  try {
    const r = await resetPassword(db, redis, username, password, { enable: process.argv.includes("--enable") });
    if (r.ok) console.log(`Password changed. ${r.sessionsEnded} session(s) ended.`);
    else console.error(r.reason === "not_found" ? "No such user." : "That password does not meet the policy (at least 12 characters, not common, not containing the name).");
    process.exitCode = r.ok ? 0 : 1;
  } finally {
    await redis.quit();
    await db.end();
  }
}
