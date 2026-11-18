import { appendAudit } from "./audit";
import type { Db } from "./db";
import { countUsers, createUser, UserError } from "./users";

export type BootstrapResult = "created" | "exists" | "not_configured" | "invalid";

/**
 * Owner: account 1. Creates the first administrator from BOOTSTRAP_ADMIN_USERNAME and
 * BOOTSTRAP_ADMIN_PASSWORD, but only while the users table is empty. The password must pass the
 * normal policy, there is no built-in default, and it is never logged.
 */
export async function ensureBootstrapAdmin(
  db: Db,
  env: Record<string, string | undefined> = process.env,
): Promise<BootstrapResult> {
  if ((await countUsers(db)) > 0) return "exists";
  const username = env.BOOTSTRAP_ADMIN_USERNAME?.trim();
  const password = env.BOOTSTRAP_ADMIN_PASSWORD;
  if (!username || !password) return "not_configured";

  try {
    const user = await createUser(db, { username, password, role: "admin" });
    await appendAudit(db, {
      actorId: null,
      action: "user_change",
      target: `user:${user.id}`,
      outcome: "success",
      details: { action: "bootstrap_admin" },
    });
    return "created";
  } catch (err) {
    if (err instanceof UserError) return "invalid";
    throw err;
  }
}
