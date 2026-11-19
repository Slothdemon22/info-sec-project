import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createUser } from "../packages/server/src/users";
import { makeApp, PASSWORD, auditSince, lastAuditId } from "../packages/server/test/apiHelpers";
import { makeTestDb, type TestDb } from "../packages/server/test/helpers";
import { record } from "./helpers/evidence";

/** Sessions, cookie flags, expiry, lockout and rate limits (the authentication half of the security tests). */

let t: TestDb;
beforeAll(async () => {
  t = await makeTestDb();
  for (const name of ["sess-a", "sess-b", "sess-c", "sess-d", "lock-user", "ip-user", "pw-user", "off-user", "gone-user"]) {
    await createUser(t.db, { username: name, password: PASSWORD, role: "analyst" });
  }
});
afterAll(async () => { await t.close(); });

const login = (app: Express, username: string, password = PASSWORD) => request(app).post("/api/auth/login").send({ username, password });
const cookiesOf = (res: request.Response): string[] => {
  const raw = res.headers["set-cookie"];
  return Array.isArray(raw) ? raw : raw ? [raw] : [];
};
const sidOf = (res: request.Response) => cookiesOf(res)[0]?.split(";")[0] ?? "";
const me = (app: Express, cookie: string) => request(app).get("/api/auth/me").set("Cookie", cookie);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("session cookie", () => {
  it("is HttpOnly, SameSite=Strict, site-wide and without a Domain", async () => {
    const app = makeApp(t, { cookieSecure: false });
    const res = await login(app, "sess-a");
    expect(res.status).toBe(200);
    const header = cookiesOf(res)[0]!;
    expect(header).toMatch(/^sid=/);
    expect(header).toMatch(/;\s*HttpOnly/i);
    expect(header).toMatch(/;\s*SameSite=Strict/i);
    expect(header).toMatch(/;\s*Path=\//i);
    expect(header).not.toMatch(/Domain=/i);
    expect(header).not.toMatch(/Secure/i);
    record("auth.jsonl", { id: "AUTH-cookie-flags", suite: "auth", input: "POST /api/auth/login", expected: "HttpOnly; SameSite=Strict; Path=/; no Domain", actual: header.replace(/^sid=[^;]+/, "sid=<redacted>"), evidence: "Set-Cookie header", pass: true });
  });

  it("is Secure and uses the __Host- prefix over HTTPS", async () => {
    const app = makeApp(t, { cookieSecure: true });
    const header = cookiesOf(await login(app, "sess-a"))[0]!;
    expect(header).toMatch(/^__Host-sid=/);
    expect(header).toMatch(/;\s*Secure/i);
    expect(header).toMatch(/;\s*HttpOnly/i);
    expect(header).not.toMatch(/Domain=/i);
  });

  it("holds a long random id that is never in the response body and changes every login", async () => {
    const app = makeApp(t, { cookieSecure: false });
    const a = await login(app, "sess-a");
    const b = await login(app, "sess-a");
    const idA = sidOf(a).split("=")[1]!;
    const idB = sidOf(b).split("=")[1]!;
    expect(idA.length).toBeGreaterThanOrEqual(32);
    expect(idA).not.toBe(idB);
    expect(JSON.stringify(a.body)).not.toContain(idA);
    expect(Object.keys(a.body).sort()).toEqual(["csrfToken", "role", "username"]);
  });

  it("is not accepted when forged or truncated", async () => {
    const app = makeApp(t, { cookieSecure: false });
    const good = sidOf(await login(app, "sess-a"));
    for (const bad of ["sid=", "sid=abc", "sid=../../etc", `${good}x`, `${good.slice(0, -2)}`, "sid=" + "A".repeat(500)]) {
      expect((await me(app, bad)).status, bad.slice(0, 20)).toBe(401);
    }
    expect((await me(app, good)).status).toBe(200);
  });
});

describe("session life", () => {
  it("replaces the old session at login, so a planted id is useless (session fixation)", async () => {
    const app = makeApp(t, { cookieSecure: false });
    const first = sidOf(await login(app, "sess-b"));
    const second = await request(app).post("/api/auth/login").set("Cookie", first).send({ username: "sess-b", password: PASSWORD });
    expect(second.status).toBe(200);
    expect(sidOf(second)).not.toBe(first);
    expect((await me(app, first)).status).toBe(401);
    expect((await me(app, sidOf(second))).status).toBe(200);
  });

  it("ends at logout, on the server and in the browser", async () => {
    const app = makeApp(t, { cookieSecure: false });
    const cookie = sidOf(await login(app, "sess-c"));
    const csrf = (await me(app, cookie)).body.csrfToken as string | undefined;
    const out = await request(app).post("/api/auth/logout").set("Cookie", cookie).set("X-CSRF-Token", csrf ?? "");
    expect(out.status).toBeLessThan(300);
    expect(cookiesOf(out)[0]).toMatch(/sid=;|Max-Age=0|Expires=Thu, 01 Jan 1970/i);
    expect((await me(app, cookie)).status).toBe(401);
  });

  it("expires after being idle", async () => {
    const app = makeApp(t, { cookieSecure: false, sessionIdleSeconds: 1, sessionAbsoluteSeconds: 600 });
    const cookie = sidOf(await login(app, "sess-d"));
    expect((await me(app, cookie)).status).toBe(200);
    await sleep(2200);
    const res = await me(app, cookie);
    expect(res.status).toBe(401);
    record("auth.jsonl", { id: "AUTH-idle-expiry", suite: "auth", input: "GET /api/auth/me after 2.2 s idle (idle limit 1 s)", expected: "401", actual: String(res.status), evidence: JSON.stringify(res.body), pass: res.status === 401 });
  }, 10_000);

  it("expires after an absolute time even while in constant use", async () => {
    const app = makeApp(t, { cookieSecure: false, sessionIdleSeconds: 600, sessionAbsoluteSeconds: 2 });
    const cookie = sidOf(await login(app, "sess-d"));
    for (let i = 0; i < 3; i++) {
      expect((await me(app, cookie)).status).toBe(200);
      await sleep(400);
    }
    await sleep(1500);
    expect((await me(app, cookie)).status).toBe(401);
  }, 10_000);

  it("stops working at once when the account is disabled", async () => {
    const app = makeApp(t, { cookieSecure: false });
    const cookie = sidOf(await login(app, "off-user"));
    expect((await me(app, cookie)).status).toBe(200);
    await t.db.query("UPDATE users SET disabled = true WHERE username = 'off-user'");
    expect((await me(app, cookie)).status).toBe(401);
    expect((await login(app, "off-user")).status).toBe(401);
  });

  it("stops working when the account is deleted", async () => {
    const app = makeApp(t, { cookieSecure: false });
    const cookie = sidOf(await login(app, "gone-user"));
    await t.db.query("DELETE FROM users WHERE username = 'gone-user'");
    expect((await me(app, cookie)).status).toBe(401);
  });
});

describe("lockout and rate limits", () => {
  it("refuses wrong passwords the same way for real and unknown names", async () => {
    const app = makeApp(t, { cookieSecure: false });
    const wrong = await login(app, "pw-user", "not the password at all");
    const unknown = await login(app, "nobody-here", "not the password at all");
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error.code).toBe(unknown.body.error.code);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
    expect(cookiesOf(wrong)).toEqual([]);
  });

  it("locks a username after repeated failures, even for the right password, and says when to retry", async () => {
    const app = makeApp(t, { cookieSecure: false, loginUserLimit: 3, loginWindowSeconds: 60 });
    const before = await lastAuditId(t);
    for (let i = 0; i < 3; i++) expect((await login(app, "lock-user", `wrong password ${i}`)).status).toBe(401);
    const locked = await login(app, "lock-user", PASSWORD);
    expect(locked.status).toBe(429);
    expect(Number(locked.headers["retry-after"])).toBeGreaterThan(0);
    expect(cookiesOf(locked)).toEqual([]);
    const reasons = (await auditSince(t, before)).map((e) => JSON.parse(e.details).reason);
    expect(reasons).toContain("locked_out");
    record("auth.jsonl", { id: "AUTH-lockout", suite: "auth", input: "3 wrong passwords, then the right one", expected: "429 with Retry-After, no cookie", actual: String(locked.status), evidence: `retry-after=${String(locked.headers["retry-after"])}; audit reasons=${reasons.join(",")}`, pass: locked.status === 429 });
  });

  it("locks names that do not exist too, so lockout does not reveal which names are real", async () => {
    const app = makeApp(t, { cookieSecure: false, loginUserLimit: 2, loginWindowSeconds: 60 });
    await login(app, "ghost-user", "x".repeat(14));
    await login(app, "ghost-user", "y".repeat(14));
    expect((await login(app, "ghost-user", "z".repeat(14))).status).toBe(429);
  });

  it("limits attempts per client address", async () => {
    const app = makeApp(t, { cookieSecure: false, loginIpLimit: 3, loginUserLimit: 1000, loginWindowSeconds: 60 });
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) statuses.push((await login(app, "ip-user", `wrong ${i} password`)).status);
    expect(statuses.slice(0, 3)).toEqual([401, 401, 401]);
    expect(statuses.slice(3)).toEqual([429, 429]);
  });

  it("limits all API requests per client address and recovers when the window ends", async () => {
    const app = makeApp(t, { cookieSecure: false, apiIpLimit: 4, apiWindowSeconds: 2 });
    const cookie = sidOf(await login(app, "ip-user"));
    const seen: number[] = [];
    for (let i = 0; i < 8; i++) seen.push((await me(app, cookie)).status);
    expect(seen).toContain(429);
    const limited = await me(app, cookie);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
    // The window is 2 s; allow generous slack for a busy machine by polling instead of one fixed wait.
    let status = 429;
    for (let i = 0; i < 20 && status === 429; i++) {
      await sleep(500);
      status = (await me(app, cookie)).status;
    }
    expect(status).toBe(200);
  }, 20_000);

  it("keeps the health check available while the limiter is refusing everything else", async () => {
    const app = makeApp(t, { cookieSecure: false, apiIpLimit: 1, apiWindowSeconds: 30 });
    await request(app).get("/api/models");
    await request(app).get("/api/models");
    for (let i = 0; i < 5; i++) expect((await request(app).get("/api/health")).status).toBe(200);
  });
});
