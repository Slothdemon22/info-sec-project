import request from "supertest";
import type { Express } from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { createUser } from "../src/users";
import { makeTestDb, type TestDb } from "./helpers";

const PASSWORD = "violet-harbor-lantern-42";
let t: TestDb;
let app: Express;

beforeAll(async () => {
  t = await makeTestDb();
  app = createApp(t.db, t.redis, {
    cookieSecure: false,
    redisPrefix: `${t.prefix}-csrf-`,
    loginIpLimit: 10_000,
    loginUserLimit: 50,
    allowedOrigins: ["https://trusted.example"],
  });
  await createUser(t.db, { username: "carol", password: PASSWORD, role: "analyst" });
});
afterAll(async () => {
  await t.close();
});

async function signIn() {
  const res = await request(app).post("/api/auth/login").send({ username: "carol", password: PASSWORD });
  const cookie = (Array.isArray(res.headers["set-cookie"]) ? res.headers["set-cookie"][0] : "")?.split(";")[0] ?? "";
  return { cookie, csrf: String(res.body.csrfToken) };
}

describe("CSRF token", () => {
  it("is not needed for safe (read-only) requests", async () => {
    const { cookie } = await signIn();
    expect((await request(app).get("/api/auth/me").set("Cookie", cookie)).status).toBe(200);
  });

  it("is required on state-changing requests once a session exists", async () => {
    const { cookie } = await signIn();
    const missing = await request(app).post("/api/auth/logout").set("Cookie", cookie);
    expect(missing.status).toBe(403);
    expect(missing.body.error.code).toBe("FORBIDDEN");
    // The failed attempt must not have ended the session.
    expect((await request(app).get("/api/auth/me").set("Cookie", cookie)).status).toBe(200);
  });

  it("rejects wrong, truncated and oversized tokens", async () => {
    const { cookie, csrf } = await signIn();
    for (const token of ["wrong", csrf.slice(0, -1), csrf + "x", "a".repeat(500), ""]) {
      const res = await request(app).post("/api/auth/logout").set("Cookie", cookie).set("X-CSRF-Token", token);
      expect(res.status).toBe(403);
    }
  });

  it("rejects another session's token", async () => {
    const a = await signIn();
    const b = await signIn();
    const res = await request(app).post("/api/auth/logout").set("Cookie", a.cookie).set("X-CSRF-Token", b.csrf);
    expect(res.status).toBe(403);
  });

  it("accepts the session's own token", async () => {
    const { cookie, csrf } = await signIn();
    const res = await request(app).post("/api/auth/logout").set("Cookie", cookie).set("X-CSRF-Token", csrf);
    expect(res.status).toBe(200);
  });

  it("protects routes that do not exist yet (secure by default)", async () => {
    const { cookie } = await signIn();
    const res = await request(app).post("/api/anything-new").set("Cookie", cookie);
    expect(res.status).toBe(403);
  });

  it("does not block a state-changing request that has no session at all", async () => {
    const res = await request(app).post("/api/auth/logout");
    expect(res.status).toBe(200);
  });

  it("gives the same generic body for every denial and never reveals the expected token", async () => {
    const { cookie, csrf } = await signIn();
    const res = await request(app).post("/api/auth/logout").set("Cookie", cookie).set("X-CSRF-Token", "nope");
    expect(res.body.error.message).toBe("Access denied.");
    expect(JSON.stringify(res.body)).not.toContain(csrf);
  });

  it("is audited as access_denied without leaking the token", async () => {
    const { cookie, csrf } = await signIn();
    await request(app).post("/api/auth/logout").set("Cookie", cookie).set("X-CSRF-Token", "bad-token-value");
    const { rows } = await t.db.query<{ action: string; outcome: string; details: string }>(
      "SELECT action, outcome, details FROM audit_events WHERE action = 'access_denied' ORDER BY id DESC LIMIT 1",
    );
    expect(rows[0]?.outcome).toBe("denied");
    expect(rows[0]?.details).toContain("bad_csrf_token");
    expect(rows[0]?.details).not.toContain(csrf);
    expect(rows[0]?.details).not.toContain("bad-token-value");
  });
});

describe("origin checks", () => {
  it("rejects a cross-origin state-changing request, even for login", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .set("Origin", "https://evil.example")
      .send({ username: "carol", password: PASSWORD });
    expect(res.status).toBe(403);
    expect(res.headers["set-cookie"]).toBeUndefined();
  });

  it("rejects the literal 'null' origin and malformed origins", async () => {
    for (const origin of ["null", "not a url"]) {
      const res = await request(app).post("/api/auth/login").set("Origin", origin).send({ username: "carol", password: PASSWORD });
      expect(res.status).toBe(403);
    }
  });

  it("allows the server's own origin and configured trusted origins", async () => {
    const own = await request(app).post("/api/auth/login").set("Host", "app.test").set("Origin", "http://app.test").send({ username: "carol", password: PASSWORD });
    expect(own.status).toBe(200);
    const trusted = await request(app).post("/api/auth/login").set("Origin", "https://trusted.example").send({ username: "carol", password: PASSWORD });
    expect(trusted.status).toBe(200);
  });

  it("rejects browsers that declare a cross-site request", async () => {
    const res = await request(app).post("/api/auth/login").set("Sec-Fetch-Site", "cross-site").send({ username: "carol", password: PASSWORD });
    expect(res.status).toBe(403);
    const same = await request(app).post("/api/auth/login").set("Sec-Fetch-Site", "same-origin").send({ username: "carol", password: PASSWORD });
    expect(same.status).toBe(200);
  });
});
