import request from "supertest";
import type { Express } from "express";
import type { Role } from "@policytwin/shared";
import { createApp, type AppOptions } from "../src/app";
import { createUser } from "../src/users";
import type { TestDb } from "./helpers";

export const PASSWORD = "violet-harbor-lantern-42";

/** An app with high login limits (tests log in a lot) and its own Redis key prefix. */
export function makeApp(t: TestDb, options: AppOptions = {}): Express {
  return createApp(t.db, t.redis, {
    cookieSecure: false,
    redisPrefix: `${t.prefix}-${Math.random().toString(36).slice(2, 8)}-`,
    loginIpLimit: 100_000,
    loginUserLimit: 1000,
    apiIpLimit: 1_000_000,
    ...options,
  });
}

export interface Client {
  username: string;
  cookie: string;
  csrf: string;
  get(path: string): request.Test;
  post(path: string, body?: unknown): request.Test;
  put(path: string, body?: unknown): request.Test;
  patch(path: string, body?: unknown): request.Test;
  del(path: string): request.Test;
}

/** Creates a user with the given role, signs in, and returns a client that sends the session
 *  cookie and CSRF token automatically. */
export async function makeClient(app: Express, t: TestDb, username: string, role: Role): Promise<Client> {
  await createUser(t.db, { username, password: PASSWORD, role });
  return signInClient(app, username);
}

export async function signInClient(app: Express, username: string, password = PASSWORD): Promise<Client> {
  const res = await request(app).post("/api/auth/login").send({ username, password });
  const raw = res.headers["set-cookie"];
  const cookie = (Array.isArray(raw) ? raw[0] : "")?.split(";")[0] ?? "";
  const csrf = String(res.body.csrfToken);
  const withAuth = (r: request.Test) => r.set("Cookie", cookie).set("X-CSRF-Token", csrf);
  return {
    username,
    cookie,
    csrf,
    get: (path) => withAuth(request(app).get(path)),
    post: (path, body) => withAuth(request(app).post(path)).send(body as object | undefined),
    put: (path, body) => withAuth(request(app).put(path)).send(body as object | undefined),
    patch: (path, body) => withAuth(request(app).patch(path)).send(body as object | undefined),
    del: (path) => withAuth(request(app).delete(path)),
  };
}

export async function lastAuditId(t: TestDb): Promise<number> {
  const { rows } = await t.db.query<{ id: number | null }>("SELECT max(id) AS id FROM audit_events");
  return rows[0]?.id ?? 0;
}

export async function auditSince(t: TestDb, since: number) {
  const { rows } = await t.db.query<{ actor_id: string | null; action: string; target: string | null; outcome: string; details: string }>(
    "SELECT actor_id, action, target, outcome, details FROM audit_events WHERE id > $1 ORDER BY id",
    [since],
  );
  return rows;
}
