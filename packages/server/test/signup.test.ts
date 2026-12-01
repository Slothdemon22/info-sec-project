import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { MailMessage } from "../src/mail";
import { accountApproved, signupRequested } from "../src/mailTemplates";
import { auditSince, lastAuditId, makeApp, makeClient, signInClient, type Client } from "./apiHelpers";
import { makeTestDb, type TestDb } from "./helpers";

const PASS = "a long unusual passphrase 42";
const KEY = "re_TestKey_1234567890abcdef";

describe("sign-up", () => {
  let t: TestDb;
  let app: ReturnType<typeof makeApp>;
  let admin: Client;
  const sent: MailMessage[] = [];
  const idle = () => new Promise((r) => setTimeout(r, 50));
  // Every request carries an address unless a test says otherwise: it is required.
  const register = (body: Record<string, unknown>, a = app) => {
    const b = { username: "newbie", password: PASS, ...body };
    return request(a).post("/api/auth/register").send({ email: `${String(b.username).toLowerCase()}@example.com`, ...b });
  };

  beforeAll(async () => {
    t = await makeTestDb();
    app = makeApp(t, {
      allowSignup: true,
      signupIpLimit: 100_000,
      mail: { apiKey: KEY, from: "PolicyTwin <no-reply@example.com>", publicUrl: "https://app.example.com", send: async (m) => { sent.push(m); } },
    });
    admin = await makeClient(app, t, "boss", "admin");
    await admin.put("/api/auth/email", { email: "boss@example.com" });
  });
  afterAll(async () => { await t.close(); });

  it("is off unless it is switched on, and the page is told", async () => {
    const off = makeApp(t, { allowSignup: false });
    expect((await request(off).get("/api/auth/config")).body.signupEnabled).toBe(false);
    const res = await register({}, off);
    expect(res.status).toBe(404);
    expect((await request(app).get("/api/auth/config")).body.signupEnabled).toBe(true);
  });

  it("creates a closed, read-only account and says so", async () => {
    const res = await register({ username: "First.Person", email: "First@Example.com" });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ status: "pending" });
    expect(res.headers["set-cookie"]).toBeUndefined();
    const listed = (await admin.get("/api/users")).body.users.find((u: { username: string }) => u.username === "First.Person");
    expect(listed).toMatchObject({ role: "viewer", pending: true, disabled: false, email: "first@example.com" });
  });

  it("always starts as a viewer, whatever the request asks for", async () => {
    const res = await register({ username: "wannabe", role: "admin", disabled: false, pending: false });
    expect(res.status).toBe(201);
    const u = (await admin.get("/api/users")).body.users.find((x: { username: string }) => x.username === "wannabe");
    expect(u).toMatchObject({ role: "viewer", pending: true });
  });

  it("cannot sign in until approved, and the right password gets a clear reason while a wrong one gets the usual answer", async () => {
    const before = await lastAuditId(t);
    const pending = await request(app).post("/api/auth/login").send({ username: "newbie-pending", password: PASS });
    expect(pending.status).toBe(401); // no such account yet
    await register({ username: "newbie-pending" });
    const right = await request(app).post("/api/auth/login").send({ username: "newbie-pending", password: PASS });
    expect(right.status).toBe(403);
    expect(right.body.error.details).toEqual(["account_pending"]);
    expect(right.headers["set-cookie"]).toBeUndefined();
    const wrong = await request(app).post("/api/auth/login").send({ username: "newbie-pending", password: "not the password at all" });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.details).toBeUndefined();
    const reasons = (await auditSince(t, before)).filter((e) => e.action === "login_failed").map((e) => JSON.parse(e.details).reason);
    expect(reasons).toContain("account_pending");
  });

  it("applies the password rules and refuses a name or address that is taken", async () => {
    const weak = await register({ username: "weakling", password: "password" });
    expect(weak.status).toBe(400);
    expect(weak.body.error.details.some((d: string) => d.startsWith("password:"))).toBe(true);
    const named = await register({ username: "BOSS" });
    expect(named.status).toBe(409);
    expect(named.body.error.details).toEqual(["username: already taken"]);
    await register({ username: "mailer-one", email: "shared@example.com" });
    const dup = await register({ username: "mailer-two", email: "shared@example.com" });
    expect(dup.status).toBe(409);
    expect(dup.body.error.details).toEqual(["email: already used by another account"]);
    expect((await register({ username: "bad-mail", email: "nope" })).status).toBe(400);
    expect((await register({ username: "" })).status).toBe(400);
    expect((await register({ username: "x".repeat(65) })).status).toBe(400);
    expect((await request(app).post("/api/auth/register").send({})).status).toBe(400);
  });

  it("limits requests per address, so nobody can fill the list", async () => {
    const limited = makeApp(t, { allowSignup: true, signupIpLimit: 2, signupWindowSeconds: 60, mail: null });
    expect((await register({ username: "rl-one" }, limited)).status).toBe(201);
    expect((await register({ username: "rl-two" }, limited)).status).toBe(201);
    const third = await register({ username: "rl-three" }, limited);
    expect(third.status).toBe(429);
    expect(Number(third.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("needs the bot check when it is on", async () => {
    const verify = vi.fn(async ({ token }: { token: string }) => ({ success: token === "good", hostname: "example.test" }));
    const guarded = makeApp(t, { allowSignup: true, signupIpLimit: 100, mail: null, turnstile: { secret: "1x0000000000000000000000000000000AA", siteKey: "1x00000000000000000000AA", hostnames: ["example.test"], verify } });
    const none = await register({ username: "bot-one" }, guarded);
    expect(none.status).toBe(403);
    expect(none.body.error.details).toEqual(["bot_check_missing"]);
    expect((await register({ username: "bot-two", turnstileToken: "bad" }, guarded)).status).toBe(403);
    expect((await register({ username: "bot-three", turnstileToken: "good" }, guarded)).status).toBe(201);
  });

  it("needs an email address, because that is where the notices go, and says only which field is wrong", async () => {
    for (const email of [undefined, null, "", "nope"]) {
      const res = await request(app).post("/api/auth/register").send({ username: "no-mail", password: PASS, ...(email === undefined ? {} : { email }) });
      expect(res.status, String(email)).toBe(400);
      expect(res.body.error.details).toEqual(["email: required, as an address like name@example.com"]);
    }
  });

  it("emails the administrators about a request, once, and never the person who asked", async () => {
    sent.length = 0;
    await register({ username: "mail-me", email: "asker@example.com" });
    await idle();
    expect(sent.map((m) => m.to)).toEqual(["boss@example.com"]);
    expect(sent[0]!.subject).toBe("New account request: mail-me");
    expect(sent[0]!.text).toContain("https://app.example.com/admin");
  });

  it("opens the account when an administrator approves it, and tells the person", async () => {
    await register({ username: "approve-me", email: "approved@example.com" });
    const id = (await admin.get("/api/users")).body.users.find((u: { username: string }) => u.username === "approve-me").id as string;
    sent.length = 0;
    const res = await admin.patch(`/api/users/${id}`, { approved: true, role: "analyst" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ pending: false, role: "analyst" });
    await idle();
    expect(sent.map((m) => m.to)).toEqual(["approved@example.com"]);
    expect(sent[0]!.subject).toBe("Your PolicyTwin account is ready");
    expect(sent[0]!.text).toContain("Role: analyst");
    const c = await signInClient(app, "approve-me", PASS);
    expect((await c.get("/api/auth/me")).body).toMatchObject({ username: "approve-me", role: "analyst" });
  });

  it("only accepts an approval, never an un-approval, and an approval of an open account changes nothing", async () => {
    const id = (await admin.get("/api/users")).body.users.find((u: { username: string }) => u.username === "boss").id as string;
    expect((await admin.patch(`/api/users/${id}`, { approved: false })).status).toBe(400);
    sent.length = 0;
    expect((await admin.patch(`/api/users/${id}`, { approved: true, notifyEmail: true })).status).toBe(200);
    await idle();
    expect(sent).toEqual([]);
  });

  it("is only for administrators to approve", async () => {
    await register({ username: "outsider" });
    const id = (await admin.get("/api/users")).body.users.find((u: { username: string }) => u.username === "outsider").id as string;
    const analyst = await makeClient(app, t, "plain-analyst", "analyst");
    expect((await analyst.patch(`/api/users/${id}`, { approved: true })).status).toBe(403);
  });

  it("writes an audit event without the password or the address", async () => {
    const before = await lastAuditId(t);
    await register({ username: "audited", email: "audited@example.com" });
    const events = (await auditSince(t, before)).filter((e) => e.action === "user_change");
    expect(events).toHaveLength(1);
    const text = JSON.stringify(events[0]);
    expect(text).toContain("register");
    expect(text).not.toContain(PASS);
    expect(text).not.toContain("audited@example.com");
  });
});

describe("sign-up emails", () => {
  it("name the person and the next step, escape what was typed, and carry no password", () => {
    const m = signupRequested({ username: "<img src=x onerror=alert(1)>", link: "https://app.example.com/admin" });
    expect(m.html).not.toContain("<img");
    expect(m.html).toContain("&lt;img");
    expect(m.html).toContain("Review account requests");
    expect(m.subject).not.toMatch(/[\r\n]/);
    const a = accountApproved({ username: "kim", role: "analyst", link: null });
    expect(a.html).not.toContain("Sign in</a>");
    expect(JSON.stringify([m, a])).not.toMatch(/password/i);
  });
});
