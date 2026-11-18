import request from "supertest";
import type { Express } from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureBootstrapAdmin } from "../src/bootstrap";
import { createUser, listUsers } from "../src/users";
import { verifyAuditChain } from "../src/audit";
import { PASSWORD, auditSince, lastAuditId, makeApp, makeClient, signInClient, type Client } from "./apiHelpers";
import { makeTestDb, type TestDb } from "./helpers";

let t: TestDb;
let app: Express;
let admin: Client;
let analyst: Client;
let viewer: Client;

beforeAll(async () => {
  t = await makeTestDb();
  app = makeApp(t);
  admin = await makeClient(app, t, "root-admin", "admin");
  analyst = await makeClient(app, t, "ann-analyst", "analyst");
  viewer = await makeClient(app, t, "vic-viewer", "viewer");
});
afterAll(async () => {
  await t.close();
});

describe("access control", () => {
  it("only administrators can use the user endpoints", async () => {
    for (const client of [analyst, viewer]) {
      expect((await client.get("/api/users")).status).toBe(403);
      expect((await client.post("/api/users", { username: "x-user", password: PASSWORD, role: "viewer" })).status).toBe(403);
      expect((await client.patch("/api/users/00000000-0000-4000-8000-000000000000", { disabled: true })).status).toBe(403);
    }
    expect((await request(app).get("/api/users")).status).toBe(401);
    expect((await admin.get("/api/users")).status).toBe(200);
  });

  it("requires the CSRF token on writes", async () => {
    const res = await request(app).post("/api/users").set("Cookie", admin.cookie).send({ username: "nocsrf", password: PASSWORD, role: "viewer" });
    expect(res.status).toBe(403);
    expect((await listUsers(t.db)).some((u) => u.username === "nocsrf")).toBe(false);
  });
});

describe("create and list", () => {
  it("creates a user and never returns a hash", async () => {
    const res = await admin.post("/api/users", { username: "newbie", password: PASSWORD, role: "analyst" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ username: "newbie", role: "analyst", disabled: false });
    expect(res.body.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.stringify(res.body)).not.toMatch(/argon2|password/i);

    const list = await admin.get("/api/users");
    expect(list.body.users.length).toBeGreaterThanOrEqual(4);
    expect(JSON.stringify(list.body)).not.toMatch(/argon2|password_hash|passwordHash/i);
  });

  it("ignores a client-supplied id", async () => {
    const res = await admin.post("/api/users", { username: "idtest", password: PASSWORD, role: "viewer", id: "11111111-1111-4111-8111-111111111111" });
    expect(res.status).toBe(201);
    expect(res.body.id).not.toBe("11111111-1111-4111-8111-111111111111");
  });

  it("rejects weak passwords with rule names but no values", async () => {
    const res = await admin.post("/api/users", { username: "weakling", password: "zq9-x7", role: "viewer" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_FAILED");
    expect(res.body.error.details).toContain("password: too_short");
    expect(JSON.stringify(res.body)).not.toContain("zq9-x7");
  });

  it("rejects bad usernames, roles and shapes", async () => {
    const bad = [
      { username: "a", password: PASSWORD, role: "viewer" },
      { username: "has space", password: PASSWORD, role: "viewer" },
      { username: "ok-name", password: PASSWORD, role: "root" },
      { username: "ok-name", password: PASSWORD },
      { username: ["ok-name"], password: PASSWORD, role: "viewer" },
    ];
    for (const body of bad) expect((await admin.post("/api/users", body)).status).toBe(400);
  });

  it("returns 409 for a duplicate username, ignoring case", async () => {
    const res = await admin.post("/api/users", { username: "NEWBIE", password: PASSWORD, role: "viewer" });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("CONFLICT");
  });
});

describe("update", () => {
  it("changes a role and the change applies at once", async () => {
    const created = await admin.post("/api/users", { username: "promotee", password: PASSWORD, role: "viewer" });
    const them = await signInClient(app, "promotee");
    expect((await (await them.get("/api/auth/permissions")).body.permissions).includes("model:write")).toBe(false);
    const res = await admin.patch(`/api/users/${created.body.id}`, { role: "analyst" });
    expect(res.status).toBe(200);
    expect(res.body.role).toBe("analyst");
    expect((await them.get("/api/auth/permissions")).body.permissions).toContain("model:write");
  });

  it("disabling a user ends their sessions immediately", async () => {
    const created = await admin.post("/api/users", { username: "leaver2", password: PASSWORD, role: "analyst" });
    const them = await signInClient(app, "leaver2");
    expect((await them.get("/api/auth/me")).status).toBe(200);
    expect((await admin.patch(`/api/users/${created.body.id}`, { disabled: true })).status).toBe(200);
    expect((await them.get("/api/auth/me")).status).toBe(401);
    // And they cannot sign in again.
    expect((await request(app).post("/api/auth/login").send({ username: "leaver2", password: PASSWORD })).status).toBe(401);
  });

  it("validates the id and the body", async () => {
    expect((await admin.patch("/api/users/not-an-id", { disabled: true })).status).toBe(404);
    expect((await admin.patch("/api/users/00000000-0000-4000-8000-000000000000", { disabled: true })).status).toBe(404);
    const created = await admin.post("/api/users", { username: "bodytest", password: PASSWORD, role: "viewer" });
    expect((await admin.patch(`/api/users/${created.body.id}`, {})).status).toBe(400);
    expect((await admin.patch(`/api/users/${created.body.id}`, { role: "emperor" })).status).toBe(400);
  });

  it("does not let an administrator demote or disable themselves", async () => {
    const me = (await listUsers(t.db)).find((u) => u.username === "root-admin");
    expect((await admin.patch(`/api/users/${me?.id}`, { role: "viewer" })).status).toBe(409);
    expect((await admin.patch(`/api/users/${me?.id}`, { disabled: true })).status).toBe(409);
    expect((await admin.get("/api/users")).status).toBe(200);
  });

});

describe("last administrator", () => {
  it("is never left without an active admin, even when two admins disable each other at once", async () => {
    const fresh = await makeTestDb();
    try {
      const freshApp = makeApp(fresh);
      const a = await makeClient(freshApp, fresh, "admin-a", "admin");
      const b = await makeClient(freshApp, fresh, "admin-b", "admin");
      const users = await listUsers(fresh.db);
      const idOf = (name: string) => users.find((u) => u.username === name)?.id;

      const results = await Promise.all([
        a.patch(`/api/users/${idOf("admin-b")}`, { disabled: true }),
        b.patch(`/api/users/${idOf("admin-a")}`, { disabled: true }),
      ]);
      const statuses = results.map((r) => r.status).sort();
      expect(statuses.filter((s) => s === 200)).toHaveLength(1);
      const active = await fresh.db.query<{ n: number }>("SELECT count(*)::int AS n FROM users WHERE role = 'admin' AND NOT disabled");
      expect(active.rows[0]?.n).toBe(1);
    } finally {
      await fresh.close();
    }
  });

  it("still allows disabling an admin while another active admin remains", async () => {
    const created = await admin.post("/api/users", { username: "spare-admin", password: PASSWORD, role: "admin" });
    expect((await admin.patch(`/api/users/${created.body.id}`, { disabled: true })).status).toBe(200);
  });
});

describe("password reset by an administrator", () => {
  it("sets a new password and ends the user's old sessions", async () => {
    const created = await admin.post("/api/users", { username: "forgetful", password: PASSWORD, role: "viewer" });
    const old = await signInClient(app, "forgetful");
    expect((await old.get("/api/auth/me")).status).toBe(200);

    const res = await admin.post(`/api/users/${created.body.id}/password`, { password: "a-brand-new-passphrase-9" });
    expect(res.status).toBe(200);
    expect((await old.get("/api/auth/me")).status).toBe(401);
    expect((await request(app).post("/api/auth/login").send({ username: "forgetful", password: PASSWORD })).status).toBe(401);
    expect((await request(app).post("/api/auth/login").send({ username: "forgetful", password: "a-brand-new-passphrase-9" })).status).toBe(200);
  });

  it("applies the password policy", async () => {
    const created = await admin.post("/api/users", { username: "policy-test", password: PASSWORD, role: "viewer" });
    const res = await admin.post(`/api/users/${created.body.id}/password`, { password: "policy-test-1234" });
    expect(res.status).toBe(400);
    expect(res.body.error.details).toContain("password: contains_username");
  });
});

describe("changing your own password", () => {
  it("needs the current password, enforces policy and ends all sessions", async () => {
    const me = await makeClient(app, t, "selfservice", "analyst");
    const other = await signInClient(app, "selfservice");

    expect((await me.post("/api/auth/password", { currentPassword: "wrong-password-1", newPassword: "another-long-passphrase-5" })).status).toBe(403);
    expect((await me.post("/api/auth/password", { currentPassword: PASSWORD, newPassword: "weak" })).status).toBe(400);

    const ok = await me.post("/api/auth/password", { currentPassword: PASSWORD, newPassword: "another-long-passphrase-5" });
    expect(ok.status).toBe(200);
    expect((await me.get("/api/auth/me")).status).toBe(401);
    expect((await other.get("/api/auth/me")).status).toBe(401);
    expect((await request(app).post("/api/auth/login").send({ username: "selfservice", password: "another-long-passphrase-5" })).status).toBe(200);
  });

  it("limits repeated wrong guesses of the current password", async () => {
    const limited = makeApp(t, { loginUserLimit: 3 });
    const me = await makeClient(limited, t, "guessme", "analyst");
    for (let i = 0; i < 3; i++) {
      expect((await me.post("/api/auth/password", { currentPassword: "wrong-password-1", newPassword: "another-long-passphrase-5" })).status).toBe(403);
    }
    const blocked = await me.post("/api/auth/password", { currentPassword: PASSWORD, newPassword: "another-long-passphrase-5" });
    expect(blocked.status).toBe(429);
  });
});

describe("audit trail", () => {
  it("records user changes without any password", async () => {
    const before = await lastAuditId(t);
    const created = await admin.post("/api/users", { username: "audited-user", password: PASSWORD, role: "viewer" });
    await admin.patch(`/api/users/${created.body.id}`, { role: "analyst" });
    await admin.post(`/api/users/${created.body.id}/password`, { password: "totally-different-passphrase-3" });

    const events = await auditSince(t, before);
    expect(events.map((e) => e.action)).toEqual(["user_change", "user_change", "password_change"]);
    expect(events.every((e) => e.outcome === "success" && e.actor_id !== null)).toBe(true);
    const text = JSON.stringify(events);
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toContain("totally-different-passphrase-3");
    expect(await verifyAuditChain(t.db)).toBeNull();
  });

  it("logs a denied attempt by a non-administrator", async () => {
    const before = await lastAuditId(t);
    await viewer.get("/api/users");
    const events = await auditSince(t, before);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ action: "access_denied", outcome: "denied" });
    expect(events[0]?.details).toContain("user:manage");
  });
});

describe("bootstrap administrator", () => {
  it("creates the first admin only when no users exist and the password passes the policy", async () => {
    const fresh = await makeTestDb();
    try {
      expect(await ensureBootstrapAdmin(fresh.db, {})).toBe("not_configured");
      expect(await ensureBootstrapAdmin(fresh.db, { BOOTSTRAP_ADMIN_USERNAME: "boss", BOOTSTRAP_ADMIN_PASSWORD: "short" })).toBe("invalid");
      expect(await listUsers(fresh.db)).toHaveLength(0);

      const env = { BOOTSTRAP_ADMIN_USERNAME: "boss", BOOTSTRAP_ADMIN_PASSWORD: PASSWORD };
      expect(await ensureBootstrapAdmin(fresh.db, env)).toBe("created");
      const users = await listUsers(fresh.db);
      expect(users).toHaveLength(1);
      expect(users[0]).toMatchObject({ username: "boss", role: "admin" });

      // Running again, or with different settings, never adds or changes anything.
      expect(await ensureBootstrapAdmin(fresh.db, env)).toBe("exists");
      expect(await ensureBootstrapAdmin(fresh.db, { BOOTSTRAP_ADMIN_USERNAME: "other", BOOTSTRAP_ADMIN_PASSWORD: PASSWORD })).toBe("exists");
      expect(await listUsers(fresh.db)).toHaveLength(1);

      const events = await fresh.db.query<{ details: string }>("SELECT details FROM audit_events");
      expect(events.rows).toHaveLength(1);
      expect(events.rows[0]?.details).not.toContain(PASSWORD);
    } finally {
      await fresh.close();
    }
  });

  it("does not run when other users already exist", async () => {
    await createUser(t.db, { username: "existing-user", password: PASSWORD, role: "viewer" });
    expect(await ensureBootstrapAdmin(t.db, { BOOTSTRAP_ADMIN_USERNAME: "late", BOOTSTRAP_ADMIN_PASSWORD: PASSWORD })).toBe("exists");
  });
});
