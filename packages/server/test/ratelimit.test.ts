import request from "supertest";
import type { Express } from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp, type AppOptions } from "../src/app";
import { createUser } from "../src/users";
import { makeTestDb, type TestDb } from "./helpers";

const PASSWORD = "violet-harbor-lantern-42";
let t: TestDb;
let counter = 0;

beforeAll(async () => {
  t = await makeTestDb();
});
afterAll(async () => {
  await t.close();
});

/** A fresh app with its own Redis key prefix, so each test starts with empty counters. */
function freshApp(options: AppOptions = {}): Express {
  counter += 1;
  return createApp(t.db, t.redis, {
    cookieSecure: false,
    redisPrefix: `${t.prefix}-rl${counter}-`,
    loginIpLimit: 10_000,
    loginUserLimit: 3,
    loginWindowSeconds: 900,
    ...options,
  });
}

/** Highest audit event id so far, so a test can look only at events it caused. */
async function lastAuditId(): Promise<number> {
  const { rows } = await t.db.query<{ id: number | null }>("SELECT max(id) AS id FROM audit_events");
  return rows[0]?.id ?? 0;
}

const attempt = (app: Express, username: string, password: string) =>
  request(app).post("/api/auth/login").send({ username, password });

describe("per-username lockout", () => {
  it("locks after the allowed failures, even for the correct password", async () => {
    const app = freshApp();
    await createUser(t.db, { username: "locky", password: PASSWORD, role: "viewer" });
    for (let i = 0; i < 3; i++) expect((await attempt(app, "locky", "wrong-password-1")).status).toBe(401);

    const locked = await attempt(app, "locky", PASSWORD);
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe("RATE_LIMITED");
    expect(Number(locked.headers["retry-after"])).toBeGreaterThan(0);
    expect(locked.headers["set-cookie"]).toBeUndefined();
  });

  it("behaves identically for usernames that do not exist", async () => {
    const app = freshApp();
    for (let i = 0; i < 3; i++) expect((await attempt(app, "no-such-user", "wrong-password-1")).status).toBe(401);
    const locked = await attempt(app, "no-such-user", PASSWORD);
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe("RATE_LIMITED");
  });

  it("ignores letter case in the username", async () => {
    const app = freshApp();
    for (const name of ["Case", "CASE", "case"]) await attempt(app, name, "wrong-password-1");
    expect((await attempt(app, "cAsE", "wrong-password-1")).status).toBe(429);
  });

  it("does not affect other usernames", async () => {
    const app = freshApp();
    await createUser(t.db, { username: "other", password: PASSWORD, role: "viewer" });
    for (let i = 0; i < 3; i++) await attempt(app, "someone-else", "wrong-password-1");
    expect((await attempt(app, "other", PASSWORD)).status).toBe(200);
  });

  it("clears the failure count after a successful login", async () => {
    const app = freshApp();
    await createUser(t.db, { username: "reset", password: PASSWORD, role: "viewer" });
    await attempt(app, "reset", "wrong-password-1");
    await attempt(app, "reset", "wrong-password-1");
    expect((await attempt(app, "reset", PASSWORD)).status).toBe(200);
    // Two more failures would have locked the account if the earlier two still counted.
    await attempt(app, "reset", "wrong-password-1");
    await attempt(app, "reset", "wrong-password-1");
    expect((await attempt(app, "reset", PASSWORD)).status).toBe(200);
  });

  it("unlocks when the window ends", async () => {
    const app = freshApp({ loginWindowSeconds: 1, loginUserLimit: 2 });
    await createUser(t.db, { username: "shortlock", password: PASSWORD, role: "viewer" });
    await attempt(app, "shortlock", "wrong-password-1");
    await attempt(app, "shortlock", "wrong-password-1");
    expect((await attempt(app, "shortlock", PASSWORD)).status).toBe(429);
    await new Promise((r) => setTimeout(r, 1500));
    expect((await attempt(app, "shortlock", PASSWORD)).status).toBe(200);
  });

  it("records the lockout once instead of flooding the audit log", async () => {
    const app = freshApp();
    await createUser(t.db, { username: "audited", password: PASSWORD, role: "viewer" });
    const before = await lastAuditId();
    for (let i = 0; i < 6; i++) await attempt(app, "audited", "wrong-password-1");
    const { rows } = await t.db.query<{ details: string }>(
      "SELECT details FROM audit_events WHERE id > $1 AND details LIKE '%locked_out%'",
      [before],
    );
    expect(rows).toHaveLength(1);
  });
});

describe("per-IP limit", () => {
  it("blocks a client that makes too many attempts, whatever the username", async () => {
    const app = freshApp({ loginIpLimit: 3, loginUserLimit: 100 });
    for (const name of ["a1", "a2", "a3"]) expect((await attempt(app, name, "wrong-password-1")).status).toBe(401);
    const blocked = await attempt(app, "a4", "wrong-password-1");
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("RATE_LIMITED");
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("counts successful logins too", async () => {
    const app = freshApp({ loginIpLimit: 2, loginUserLimit: 100 });
    await createUser(t.db, { username: "iplimit", password: PASSWORD, role: "viewer" });
    expect((await attempt(app, "iplimit", PASSWORD)).status).toBe(200);
    expect((await attempt(app, "iplimit", PASSWORD)).status).toBe(200);
    expect((await attempt(app, "iplimit", PASSWORD)).status).toBe(429);
  });

  it("logs the first IP block once", async () => {
    const app = freshApp({ loginIpLimit: 1, loginUserLimit: 100 });
    const before = await lastAuditId();
    for (let i = 0; i < 5; i++) await attempt(app, "x", "wrong-password-1");
    const { rows } = await t.db.query<{ details: string }>(
      "SELECT details FROM audit_events WHERE id > $1 AND details LIKE '%ip_rate_limited%'",
      [before],
    );
    expect(rows).toHaveLength(1);
  });
});
