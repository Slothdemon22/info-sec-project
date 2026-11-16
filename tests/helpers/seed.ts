import { ROLES, type Role } from "@policytwin/shared";
import type { Db } from "../../packages/server/src/db";
import { createUser, UserError } from "../../packages/server/src/users";

/** Owner: account 4. One user per role, for development and for tests that need all three. */
export const SEED_USERS: ReadonlyArray<{ username: string; role: Role }> = [
  { username: "seed-admin", role: "admin" },
  { username: "seed-analyst", role: "analyst" },
  { username: "seed-viewer", role: "viewer" },
];

export interface SeedResult {
  created: string[];
  skipped: string[];
}

/**
 * Creates the seed users that do not exist yet. Safe to run again. The password must pass the
 * normal policy: there is no built-in default, so nothing weak can be seeded by accident.
 */
export async function seedUsers(db: Db, password: string): Promise<SeedResult> {
  const result: SeedResult = { created: [], skipped: [] };
  for (const u of SEED_USERS) {
    if (!ROLES.includes(u.role)) throw new Error(`Unknown role ${u.role}`);
    try {
      await createUser(db, { username: u.username, password, role: u.role });
      result.created.push(u.username);
    } catch (err) {
      if (err instanceof UserError && err.code === "USERNAME_TAKEN") result.skipped.push(u.username);
      else throw err;
    }
  }
  return result;
}
