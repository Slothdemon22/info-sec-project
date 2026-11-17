import argon2 from "argon2";
import request from "supertest";
import type { Express } from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { verifyAuditChain } from "../src/audit";
import { needsRehash } from "../src/passwords";
import { createUser, setUserDisabled, updatePasswordHash } from "../src/users";
import { makeTestDb, type TestDb } from "./helpers";

const PASSWORD = "violet-harbor-lantern-42";
let t: TestDb;
let app: Express;
// Limits are raised here because these tests log in many times from the same address.
const appOptions = () => ({ cookieSecure: false, redisPrefix: `${t.prefix}-auth-`, loginIpLimit: 10_000, loginUserLimit: 50 });

beforeAll(async () => {
  t = await makeTestDb();
  app = createApp(t.db, t.redis, appOptions());
  await createUser(t.db, { username: "alice", password: PASSWORD, role: "analyst" });
});
afterAll(async () => {
  await t.close();
});

const cookieOf = (res: request.Response): string => {
  const raw = res.headers["set-cookie"];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return list[0] ?? "";
};

async function signIn(target: Express, username = "alice") {
  const res = await request(target).post("/api/auth/login").send({ username, password: PASSWORD });
  return { res, cookie: cookieOf(res).split(";")[0] ?? "", csrf: String(res.body.csrfToken) };
}

describe("login", () => {
  it("signs in and sets a hardened session cookie", async () => {
    const { res } = await signIn(app);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ username: "alice", role: "analyst" });
    expect(Object.keys(res.body).sort()).toEqual(["csrfToken", "role", "username"]);
    expect(res.body.csrfToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const cookie = cookieOf(res);
    expect(cookie).toMatch(/^sid=[A-Za-z0-9_-]{43};/);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    expect(cookie).toContain("Path=/");
    expect(cookie).toMatch(/Max-Age=\d+/);
    expect(cookie).not.toContain("Domain=");
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("uses a Secure __Host- cookie when configured for HTTPS", async () => {
    const secureApp = createApp(t.db, t.redis, { ...appOptions(), cookieSecure: true });
    const { res } = await signIn(secureApp);
    const cookie = cookieOf(res);
    expect(cookie).toMatch(/^__Host-sid=/);
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).not.toContain("Domain=");
  });

  it("matches the username ignoring case", async () => {
    const res = await request(app).post("/api/auth/login").send({ username: "ALICE", password: PASSWORD });
    expect(res.status).toBe(200);
  });

  it("gives the same generic answer for a wrong password, unknown user and disabled user", async () => {
    await createUser(t.db, { username: "frozen", password: PASSWORD, role: "viewer" });
    const frozen = await t.db.query<{ id: string }>("SELECT id FROM users WHERE username = 'frozen'");
    await setUserDisabled(t.db, frozen.rows[0]?.id ?? "", true);

    const responses = await Promise.all([
      request(app).post("/api/auth/login").send({ username: "alice", password: "wrong-password-123" }),
      request(app).post("/api/auth/login").send({ username: "ghost", password: PASSWORD }),
      request(app).post("/api/auth/login").send({ username: "frozen", password: PASSWORD }),
    ]);
    for (const r of responses) {
      expect(r.status).toBe(401);
      expect(r.body.error.code).toBe("UNAUTHENTICATED");
      expect(r.headers["set-cookie"]).toBeUndefined();
    }
    const messages = new Set(responses.map((r) => r.body.error.message));
    expect(messages.size).toBe(1);
  });

  it("rejects malformed bodies with a validation error", async () => {
    const bad = [
      {},
      { username: "alice" },
      { username: "alice", password: 12345 },
      { username: ["alice"], password: PASSWORD },
      { username: "alice", password: "x".repeat(1000) },
      { username: "u".repeat(500), password: PASSWORD },
    ];
    for (const body of bad) {
      const res = await request(app).post("/api/auth/login").send(body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_FAILED");
    }
  });

  it("treats SQL metacharacters as ordinary text", async () => {
    const res = await request(app).post("/api/auth/login").send({ username: "alice' OR '1'='1", password: PASSWORD });
    expect(res.status).toBe(401);
  });

  it("upgrades an older, weaker password hash after a successful login", async () => {
    await createUser(t.db, { username: "olduser", password: PASSWORD, role: "viewer" });
    const weak = await argon2.hash(PASSWORD, { type: argon2.argon2id, memoryCost: 1024, timeCost: 1, parallelism: 1 });
    const row = await t.db.query<{ id: string }>("SELECT id FROM users WHERE username = 'olduser'");
    await updatePasswordHash(t.db, row.rows[0]?.id ?? "", weak);
    expect(needsRehash(weak)).toBe(true);

    const res = await request(app).post("/api/auth/login").send({ username: "olduser", password: PASSWORD });
    expect(res.status).toBe(200);
    const after = await t.db.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE username = 'olduser'");
    expect(needsRehash(after.rows[0]?.password_hash ?? "")).toBe(false);
  });
});

describe("session", () => {
  it("returns the current user for a valid session and 401 without one", async () => {
    const agent = request.agent(app);
    expect((await agent.get("/api/auth/me")).status).toBe(401);
    const login = await agent.post("/api/auth/login").send({ username: "alice", password: PASSWORD });
    const me = await agent.get("/api/auth/me");
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ username: "alice", role: "analyst" });
    expect(me.body.csrfToken).toBe(login.body.csrfToken);
  });

  it("rejects garbage, forged and path-like cookies", async () => {
    for (const value of ["garbage", "a".repeat(43), "../../etc/passwd", "%00", "*"]) {
      const res = await request(app).get("/api/auth/me").set("Cookie", `sid=${value}`);
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe("UNAUTHENTICATED");
    }
  });

  it("logout invalidates the session on the server and clears the cookie", async () => {
    const { cookie, csrf } = await signIn(app);
    const out = await request(app).post("/api/auth/logout").set("Cookie", cookie).set("X-CSRF-Token", csrf);
    expect(out.status).toBe(200);
    expect(cookieOf(out)).toMatch(/^sid=;/);
    // Replaying the old cookie must fail: the session is gone server-side.
    const replay = await request(app).get("/api/auth/me").set("Cookie", cookie);
    expect(replay.status).toBe(401);
  });

  it("logout without a session is harmless", async () => {
    const res = await request(app).post("/api/auth/logout");
    expect(res.status).toBe(200);
  });

  it("issues a new session id on every login and drops the old one", async () => {
    const first = await signIn(app);
    const second = await request(app).post("/api/auth/login").set("Cookie", first.cookie).send({ username: "alice", password: PASSWORD });
    const newCookie = cookieOf(second).split(";")[0] ?? "";
    expect(newCookie).not.toBe(first.cookie);
    expect(second.body.csrfToken).not.toBe(first.csrf);
    expect((await request(app).get("/api/auth/me").set("Cookie", first.cookie)).status).toBe(401);
    expect((await request(app).get("/api/auth/me").set("Cookie", newCookie)).status).toBe(200);
  });

  it("expires an idle session", async () => {
    const shortApp = createApp(t.db, t.redis, { ...appOptions(), sessionIdleSeconds: 1 });
    const { cookie } = await signIn(shortApp);
    expect((await request(shortApp).get("/api/auth/me").set("Cookie", cookie)).status).toBe(200);
    await new Promise((r) => setTimeout(r, 1500));
    expect((await request(shortApp).get("/api/auth/me").set("Cookie", cookie)).status).toBe(401);
  });

  it("ends the session when the user is disabled", async () => {
    await createUser(t.db, { username: "temp", password: PASSWORD, role: "viewer" });
    const { cookie } = await signIn(app, "temp");
    expect((await request(app).get("/api/auth/me").set("Cookie", cookie)).status).toBe(200);
    const row = await t.db.query<{ id: string }>("SELECT id FROM users WHERE username = 'temp'");
    await setUserDisabled(t.db, row.rows[0]?.id ?? "", true);
    expect((await request(app).get("/api/auth/me").set("Cookie", cookie)).status).toBe(401);
  });
});

describe("audit trail", () => {
  it("records logins, failures and logouts without any password", async () => {
    await request(app).post("/api/auth/login").send({ username: "alice", password: "wrong-password-xyz" });
    const ok = await signIn(app);
    await request(app).post("/api/auth/logout").set("Cookie", ok.cookie).set("X-CSRF-Token", ok.csrf);

    const { rows } = await t.db.query<{ action: string; outcome: string; details: string }>(
      "SELECT action, outcome, details FROM audit_events ORDER BY id",
    );
    const actions = rows.map((r) => `${r.action}:${r.outcome}`);
    expect(actions).toEqual(expect.arrayContaining(["login_failed:denied", "login:success", "logout:success"]));
    for (const r of rows) {
      expect(r.details).not.toContain(PASSWORD);
      expect(r.details).not.toContain("wrong-password-xyz");
      expect(r.details).not.toContain(ok.csrf);
    }
    expect(await verifyAuditChain(t.db)).toBeNull();
  });
});
