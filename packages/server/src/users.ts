import { randomUUID } from "node:crypto";
import { z } from "zod";
import { ROLES, checkPassword, type PasswordIssue, type Role } from "@policytwin/shared";
import type { Db } from "./db";
import { hashPassword } from "./passwords";

/** Owner: account 1. User repository. Every query is parameterized; ids are generated here. */

export interface PublicUser {
  id: string;
  username: string;
  role: Role;
  disabled: boolean;
  createdAt: string;
}

export interface UserWithHash extends PublicUser {
  passwordHash: string;
}

export type UserErrorCode = "INVALID_USERNAME" | "INVALID_ROLE" | "WEAK_PASSWORD" | "USERNAME_TAKEN";

export class UserError extends Error {
  constructor(
    public readonly code: UserErrorCode,
    public readonly issues: PasswordIssue[] = [],
  ) {
    super(code);
  }
}

export const UsernameSchema = z
  .string()
  .trim()
  .min(3)
  .max(64)
  .regex(/^[A-Za-z0-9_.-]+$/);

interface Row {
  id: string;
  username: string;
  password_hash: string;
  role: Role;
  disabled: boolean;
  created_at: Date;
}

const COLUMNS = "id, username, password_hash, role, disabled, created_at";

function toPublic(r: Row): PublicUser {
  return {
    id: r.id,
    username: r.username,
    role: r.role,
    disabled: r.disabled,
    createdAt: r.created_at.toISOString(),
  };
}

export interface NewUser {
  username: string;
  password: string;
  role: Role;
}

export async function createUser(db: Db, input: NewUser): Promise<PublicUser> {
  const username = UsernameSchema.safeParse(input.username);
  if (!username.success) throw new UserError("INVALID_USERNAME");
  const role = z.enum(ROLES).safeParse(input.role);
  if (!role.success) throw new UserError("INVALID_ROLE");
  const issues = checkPassword(input.password, { username: username.data });
  if (issues.length > 0) throw new UserError("WEAK_PASSWORD", issues);

  const passwordHash = await hashPassword(input.password);
  try {
    const { rows } = await db.query<Row>(
      `INSERT INTO users (id, username, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING ${COLUMNS}`,
      [randomUUID(), username.data, passwordHash, role.data],
    );
    return toPublic(rows[0] as Row);
  } catch (err) {
    if ((err as { code?: string }).code === "23505") throw new UserError("USERNAME_TAKEN");
    throw err;
  }
}

/** Case-insensitive lookup. Includes the hash, so only use it for authentication. */
export async function findUserForLogin(db: Db, username: string): Promise<UserWithHash | null> {
  const { rows } = await db.query<Row>(
    `SELECT ${COLUMNS} FROM users WHERE lower(username) = lower($1)`,
    [username],
  );
  const row = rows[0];
  return row ? { ...toPublic(row), passwordHash: row.password_hash } : null;
}

export async function findUserById(db: Db, id: string): Promise<PublicUser | null> {
  const { rows } = await db.query<Row>(`SELECT ${COLUMNS} FROM users WHERE id = $1`, [id]);
  return rows[0] ? toPublic(rows[0]) : null;
}

export async function listUsers(db: Db): Promise<PublicUser[]> {
  const { rows } = await db.query<Row>(`SELECT ${COLUMNS} FROM users ORDER BY created_at, username`);
  return rows.map(toPublic);
}

export async function countUsers(db: Db): Promise<number> {
  const { rows } = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM users");
  return rows[0]?.n ?? 0;
}

export async function setUserDisabled(db: Db, id: string, disabled: boolean): Promise<boolean> {
  const res = await db.query("UPDATE users SET disabled = $2, updated_at = now() WHERE id = $1", [id, disabled]);
  return (res.rowCount ?? 0) > 0;
}

export async function updatePasswordHash(db: Db, id: string, passwordHash: string): Promise<void> {
  await db.query("UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1", [id, passwordHash]);
}
