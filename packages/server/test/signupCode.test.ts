import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CODE_MAX_LENGTH, CODE_MIN_LENGTH, CODE_WRONG_LIMIT, codeFromEnv, codeMatches, signupMode } from "../src/signupCode";
import { auditSince, lastAuditId, makeApp, makeClient, type Client } from "./apiHelpers";
import { makeTestDb, type TestDb } from "./helpers";

const PASS = "a long unusual passphrase 42";
const CODE = "open-sesame-2026-x7Q";

describe("codeFromEnv", () => {
  it("is off without a code", () => {
    expect(codeFromEnv({})).toBeNull();
    expect(codeFromEnv({ SIGNUP_CODE: "   " })).toBeNull();
  });
  it("reads the code and the role, defaulting to viewer", () => {
    expect(codeFromEnv({ SIGNUP_CODE: ` ${CODE} ` })).toEqual({ code: CODE, role: "viewer" });
    expect(codeFromEnv({ SIGNUP_CODE: CODE, SIGNUP_CODE_ROLE: "Analyst" })).toEqual({ code: CODE, role: "analyst" });
  });
  it("refuses a code that is too short, too long or has control characters, so a weak gate cannot be set by accident", () => {
    expect(() => codeFromEnv({ SIGNUP_CODE: "x".repeat(CODE_MIN_LENGTH - 1) })).toThrow(/characters/);
    expect(() => codeFromEnv({ SIGNUP_CODE: "x".repeat(CODE_MAX_LENGTH + 1) })).toThrow(/characters/);
    expect(() => codeFromEnv({ SIGNUP_CODE: `${CODE}\u0007` })).toThrow(/control/);
  });
  it("accepts a short code such as a 4-digit number, which is easy to hand out", () => {
    expect(CODE_MIN_LENGTH).toBe(4);
    expect(codeFromEnv({ SIGNUP_CODE: "4827" })).toEqual({ code: "4827", role: "viewer" });
    expect(() => codeFromEnv({ SIGNUP_CODE: "482" })).toThrow(/characters/);
  });
  it("holds guessing to a pace where trying every 4-digit code would take months", () => {
    const perHour = CODE_WRONG_LIMIT; // site-wide, whatever the number of addresses
    expect(perHour).toBeLessThanOrEqual(20);
    expect(10_000 / 2 / perHour / 24).toBeGreaterThan(10); // more than ten days on average
  });
  it("never lets a code make an administrator", () => {
    for (const role of ["admin", "root", "superuser", ""]) {
      if (role === "") expect(codeFromEnv({ SIGNUP_CODE: CODE, SIGNUP_CODE_ROLE: role })?.role).toBe("viewer");
      else expect(() => codeFromEnv({ SIGNUP_CODE: CODE, SIGNUP_CODE_ROLE: role }), role).toThrow(/viewer, analyst/);
    }
  });
});

describe("codeMatches and signupMode", () => {
  it("compares exactly, whatever the lengths", () => {
    expect(codeMatches(CODE, CODE)).toBe(true);
    expect(codeMatches(CODE, CODE.toUpperCase())).toBe(false);
    expect(codeMatches(CODE, `${CODE} `)).toBe(false);
    expect(codeMatches(CODE, "")).toBe(false);
    expect(codeMatches(CODE, "x".repeat(500))).toBe(false);
  });
  it("names what the sign-up page should offer", () => {
    const code = { code: CODE, role: "viewer" as const };
    expect(signupMode(false, null)).toBe("off");
    expect(signupMode(true, null)).toBe("approval");
    expect(signupMode(false, code)).toBe("code");
    expect(signupMode(true, code)).toBe("both");
  });
});

describe("sign-up with a code", () => {
  let t: TestDb;
  let admin: Client;
  let codeOnly: ReturnType<typeof makeApp>;
  let both: ReturnType<typeof makeApp>;
  const withApp = (a: ReturnType<typeof makeApp>, body: Record<string, unknown>) => {
    const b = { username: "coder", password: PASS, ...body };
    return request(a).post("/api/auth/register").send({ email: `${String(b.username).toLowerCase()}@example.com`, ...b });
  };
  let n = 0;
  const name = () => `coder-${++n}`;

  beforeAll(async () => {
    t = await makeTestDb();
    codeOnly = makeApp(t, { allowSignup: false, signupCode: { code: CODE, role: "viewer" }, signupIpLimit: 100_000, mail: null });
    both = makeApp(t, { allowSignup: true, signupCode: { code: CODE, role: "analyst" }, signupIpLimit: 100_000, mail: null });
    admin = await makeClient(codeOnly, t, "boss", "admin");
  });
  afterAll(async () => { await t.close(); });

  it("tells the page which way in it offers", async () => {
    expect((await request(codeOnly).get("/api/auth/config")).body).toMatchObject({ signupEnabled: true, signupMode: "code" });
    expect((await request(both).get("/api/auth/config")).body).toMatchObject({ signupMode: "both" });
    const off = makeApp(t, { allowSignup: false, signupCode: null, mail: null });
    expect((await request(off).get("/api/auth/config")).body).toMatchObject({ signupEnabled: false, signupMode: "off" });
    expect((await withApp(off, { code: CODE })).status).toBe(404);
  });

  it("opens the account at once with the right code, signs the person in, and gives the role the code is set to", async () => {
    const user = name();
    const res = await withApp(codeOnly, { username: user, code: CODE });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: "active", username: user, role: "viewer" });
    expect(res.body.csrfToken).toEqual(expect.any(String));
    const cookie = String(res.headers["set-cookie"]).split(";")[0]!;
    const me = await request(codeOnly).get("/api/auth/me").set("Cookie", cookie);
    expect(me.body).toMatchObject({ username: user, role: "viewer" });
    // the same password signs in later, with no approval
    expect((await request(codeOnly).post("/api/auth/login").send({ username: user, password: PASS })).status).toBe(200);
    const listed = (await admin.get("/api/users")).body.users.find((u: { username: string }) => u.username === user);
    expect(listed).toMatchObject({ pending: false, role: "viewer" });
  });

  it("gives the role the code is set to, but never more", async () => {
    const res = await withApp(both, { username: name(), code: CODE, role: "admin" });
    expect(res.status).toBe(201);
    expect(res.body.role).toBe("analyst");
  });

  it("trims spaces around the code, and refuses a wrong one without making any account", async () => {
    expect((await withApp(codeOnly, { username: name(), code: `  ${CODE}  ` })).status).toBe(201);
    const before = (await admin.get("/api/users")).body.users.length;
    for (const bad of ["wrong-code-value-1", CODE.toUpperCase(), CODE.slice(0, -1), "x".repeat(CODE_MAX_LENGTH)]) {
      const res = await withApp(codeOnly, { username: name(), code: bad });
      expect(res.status, bad).toBe(403);
      expect(res.body.error.details).toEqual(["invalid_code"]);
      expect(res.headers["set-cookie"]).toBeUndefined();
    }
    expect((await admin.get("/api/users")).body.users).toHaveLength(before);
    expect((await withApp(codeOnly, { username: name(), code: "y".repeat(CODE_MAX_LENGTH + 1) })).status).toBe(400);
  });

  it("does not quietly turn a wrong code into an approval request", async () => {
    const res = await withApp(both, { username: name(), code: "not-the-code-at-all" });
    expect(res.status).toBe(403);
    expect(res.body.error.details).toEqual(["invalid_code"]);
  });

  it("needs a code when approval requests are off, and makes an approval request when they are on and no code is given", async () => {
    const none = await withApp(codeOnly, { username: name() });
    expect(none.status).toBe(403);
    expect(none.body.error.details).toEqual(["code_required"]);
    const request1 = await withApp(both, { username: name() });
    expect(request1.status).toBe(201);
    expect(request1.body).toEqual({ status: "pending" });
  });

  it("still applies the password rules, the taken-name check and the address check", async () => {
    expect((await withApp(codeOnly, { username: name(), code: CODE, password: "password" })).status).toBe(400);
    const taken = await withApp(codeOnly, { username: "BOSS", code: CODE });
    expect(taken.status).toBe(409);
    expect(taken.body.error.details).toEqual(["username: already taken"]);
    expect((await withApp(codeOnly, { username: name(), code: CODE, email: "nope" })).status).toBe(400);
    const ok = await withApp(codeOnly, { username: name(), code: CODE, email: "Coder@Example.com" });
    expect(ok.body.email).toBe("coder@example.com");
  });

  it("limits tries per address, so the code cannot be guessed", async () => {
    const limited = makeApp(t, { allowSignup: false, signupCode: { code: CODE, role: "viewer" }, signupIpLimit: 3, signupWindowSeconds: 60, mail: null });
    for (let i = 0; i < 3; i++) expect((await withApp(limited, { username: name(), code: `guess-number-${i}-xxxxx` })).status).toBe(403);
    const blocked = await withApp(limited, { username: name(), code: CODE });
    expect(blocked.status).toBe(429); // even the right code waits
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("opens an account with a 4-digit code, and only with the exact digits", async () => {
    const pin = makeApp(t, { allowSignup: false, signupCode: { code: "4827", role: "viewer" }, signupIpLimit: 100, mail: null });
    expect((await withApp(pin, { username: name(), code: "4828" })).status).toBe(403);
    expect((await withApp(pin, { username: name(), code: "04827" })).status).toBe(403);
    const ok = await withApp(pin, { username: name(), code: " 4827 " });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ status: "active", role: "viewer" });
  });

  it("stops looking at codes for the rest of the window after too many wrong ones from anywhere, and says when to come back", async () => {
    const braked = makeApp(t, { allowSignup: false, signupCode: { code: "4827", role: "viewer" }, signupIpLimit: 100, signupCodeWrongLimit: 3, signupWindowSeconds: 60, mail: null });
    const before = await lastAuditId(t);
    for (const guess of ["0000", "1111", "2222"]) expect((await withApp(braked, { username: name(), code: guess })).status).toBe(403);
    const locked = await withApp(braked, { username: name(), code: "4827" }); // even the right code waits
    expect(locked.status).toBe(429);
    expect(locked.body.error.details).toEqual(["code_locked"]);
    expect(Number(locked.headers["retry-after"])).toBeGreaterThan(0);
    const reasons = (await auditSince(t, before)).filter((e) => e.target === "register").map((e) => JSON.parse(e.details).reason);
    expect(reasons).toEqual(["invalid_code", "invalid_code", "invalid_code_locked"]); // the moment the brake goes on is in the log
    // Other apps (other sites) keep their own count.
    const other = makeApp(t, { allowSignup: false, signupCode: { code: "4827", role: "viewer" }, signupIpLimit: 100, mail: null });
    expect((await withApp(other, { username: name(), code: "4827" })).status).toBe(201);
  });

  it("sends a welcome email to the new address when a code opens the account, and only to that address", async () => {
    const sent: Array<{ to: string; subject: string; text: string }> = [];
    const mailing = makeApp(t, { allowSignup: false, signupCode: { code: "4827", role: "analyst" }, signupIpLimit: 100, mail: { apiKey: "re_TestKey_1234567890abcdef", from: "PolicyTwin <no-reply@example.com>", publicUrl: "https://app.example.com", send: async (m) => { sent.push(m); } } });
    const res = await withApp(mailing, { username: "welcome-me", code: "4827", email: "Welcome@Example.com" });
    expect(res.status).toBe(201);
    await new Promise((r) => setTimeout(r, 50));
    expect(sent.map((m) => m.to)).toEqual(["welcome@example.com"]);
    expect(sent[0]!.subject).toBe("Welcome to PolicyTwin");
    expect(sent[0]!.text).toContain("Role: analyst");
    expect(sent[0]!.text).toContain("https://app.example.com/");
    expect(JSON.stringify(sent)).not.toContain("4827"); // the code is never in the mail
    expect(JSON.stringify(sent)).not.toContain(PASS);
  });

  it("needs the bot check when it is on, before the code is looked at", async () => {
    const verify = vi.fn(async ({ token }: { token: string }) => ({ success: token === "good", hostname: "example.test" }));
    const guarded = makeApp(t, { allowSignup: false, signupCode: { code: CODE, role: "viewer" }, signupIpLimit: 100, mail: null, turnstile: { secret: "1x0000000000000000000000000000000AA", siteKey: "1x00000000000000000000AA", hostnames: ["example.test"], verify } });
    expect((await withApp(guarded, { username: name(), code: CODE })).body.error.details).toEqual(["bot_check_missing"]);
    expect((await withApp(guarded, { username: name(), code: CODE, turnstileToken: "good" })).status).toBe(201);
  });

  it("writes an audit entry that says how the account was made and never holds the code, the password or the address", async () => {
    const before = await lastAuditId(t);
    await withApp(codeOnly, { username: name(), code: CODE, email: "audited@example.com" });
    await withApp(codeOnly, { username: name(), code: "bad-code-for-the-log" });
    const events = (await auditSince(t, before)).filter((e) => e.action === "user_change");
    expect(events).toHaveLength(2);
    const text = JSON.stringify(events);
    expect(text).toContain('\\"via\\":\\"code\\"');
    expect(text).toContain("invalid_code");
    for (const secret of [CODE, "bad-code-for-the-log", PASS, "audited@example.com"]) expect(text).not.toContain(secret);
    expect(events.find((e) => e.outcome === "denied")).toBeDefined();
  });

  it("is not affected by a request that carries a sign-in cookie of someone else, and still needs that cookie's token like any other write", async () => {
    const without = await request(codeOnly).post("/api/auth/register").set("Cookie", admin.cookie).send({ username: name(), password: PASS, code: CODE });
    expect(without.status).toBe(403); // the cross-site protection applies here too
    const res = await request(codeOnly).post("/api/auth/register").set("Cookie", admin.cookie).set("X-CSRF-Token", admin.csrf).send({ username: name(), password: PASS, code: CODE, email: "cookie-holder@example.com" });
    expect(res.status).toBe(201);
    expect(res.body.role).toBe("viewer");
    expect((await admin.get("/api/auth/me")).body.role).toBe("admin");
  });
});
