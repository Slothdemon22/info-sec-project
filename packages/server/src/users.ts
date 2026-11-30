import { randomUUID } from "node:crypto";
import { z } from "zod";
import { ROLES, checkPassword, type PasswordIssue, type Role } from "@policytwin/shared";
import type { Db } from "./db";
import { EmailSchema } from "./mail";
import { hashPassword } from "./passwords";

/** Owner: account 1. User repository. Every query is parameterized; ids are generated here. */

export interface PublicUser {
  id: string;
  username: string;
  role: Role;
  disabled: boolean;
  createdAt: string;
  /** Optional, for notifications. Only shown to the person and to administrators. */
  email: string | null;
  notifyEmail: boolean;
  /** Asked for by the person, and not yet approved by an administrator. Cannot sign in. */
  pending: boolean;
}

export interface UserWithHash extends PublicUser {
  passwordHash: string;
}

export type UserErrorCode = "INVALID_USERNAME" | "INVALID_ROLE" | "WEAK_PASSWORD" | "USERNAME_TAKEN" | "INVALID_EMAIL" | "EMAIL_TAKEN";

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
  email: string | null;
  notify_email: boolean;
  pending: boolean;
}

const COLUMNS = "id, username, password_hash, role, disabled, created_at, email, notify_email, pending";

function toPublic(r: Row): PublicUser {
  return {
    id: r.id,
    username: r.username,
    role: r.role,
    disabled: r.disabled,
    createdAt: r.created_at.toISOString(),
    email: r.email,
    notifyEmail: r.notify_email,
    pending: r.pending,
  };
}

export interface NewUser {
  username: string;
  password: string;
  role: Role;
  email?: string | null;
  /** Start closed, to be approved by an administrator. */
  pending?: boolean;
}

export async function createUser(db: Db, input: NewUser): Promise<PublicUser> {
  const username = UsernameSchema.safeParse(input.username);
  if (!username.success) throw new UserError("INVALID_USERNAME");
  const role = z.enum(ROLES).safeParse(input.role);
  if (!role.success) throw new UserError("INVALID_ROLE");
  const issues = checkPassword(input.password, { username: username.data });
  if (issues.length > 0) throw new UserError("WEAK_PASSWORD", issues);

  let email: string | null = null;
  if (input.email !== undefined && input.email !== null && input.email !== "") {
    const parsed = EmailSchema.safeParse(input.email);
    if (!parsed.success) throw new UserError("INVALID_EMAIL");
    email = parsed.data;
  }

  const passwordHash = await hashPassword(input.password);
  try {
    const { rows } = await db.query<Row>(
      `INSERT INTO users (id, username, password_hash, role, email, pending) VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${COLUMNS}`,
      [randomUUID(), username.data, passwordHash, role.data, email, input.pending === true],
    );
    return toPublic(rows[0] as Row);
  } catch (err) {
    if ((err as { code?: string }).code === "23505") {
      throw new UserError((err as { constraint?: string }).constraint === "users_email_unique" ? "EMAIL_TAKEN" : "USERNAME_TAKEN");
    }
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

/**
 * Sets or clears a person's email address and whether they want notifications. Returns the updated
 * person, or null if there is no such person. An address already used by someone else is refused.
 */
export async function setUserEmail(db: Db, id: string, change: { email?: string | null; notifyEmail?: boolean }): Promise<PublicUser | null> {
  const current = await findUserById(db, id);
  if (!current) return null;
  let email = current.email;
  if (change.email !== undefined) {
    if (change.email === null || change.email === "") email = null;
    else {
      const parsed = EmailSchema.safeParse(change.email);
      if (!parsed.success) throw new UserError("INVALID_EMAIL");
      email = parsed.data;
    }
  }
  try {
    const { rows } = await db.query<Row>(
      `UPDATE users SET email = $2, notify_email = $3, updated_at = now() WHERE id = $1 RETURNING ${COLUMNS}`,
      [id, email, change.notifyEmail ?? current.notifyEmail],
    );
    return rows[0] ? toPublic(rows[0]) : null;
  } catch (err) {
    if ((err as { code?: string }).code === "23505") throw new UserError("EMAIL_TAKEN");
    throw err;
  }
}

/** People who can be emailed: active, with an address, and with notifications on. */
export interface Recipient { id: string; username: string; email: string }

export async function recipientsByIds(db: Db, ids: string[]): Promise<Recipient[]> {
  if (ids.length === 0) return [];
  const { rows } = await db.query<Recipient>(
    "SELECT id, username, email FROM users WHERE id = ANY($1::text[]) AND NOT disabled AND notify_email AND email IS NOT NULL ORDER BY id",
    [ids],
  );
  return rows;
}

export async function activeAdminRecipients(db: Db): Promise<Recipient[]> {
  const { rows } = await db.query<Recipient>(
    "SELECT id, username, email FROM users WHERE role = 'admin' AND NOT disabled AND notify_email AND email IS NOT NULL ORDER BY id",
  );
  return rows;
}

/** Opens a pending account. Returns the person, or null if there is no such pending account. */
export async function approveUser(db: Db, id: string): Promise<PublicUser | null> {
  const { rows } = await db.query<Row>(
    `UPDATE users SET pending = FALSE, updated_at = now() WHERE id = $1 AND pending RETURNING ${COLUMNS}`,
    [id],
  );
  return rows[0] ? toPublic(rows[0]) : null;
}
