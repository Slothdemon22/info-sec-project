import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createMailer, mailFromEnv, resendSender, RESEND_URL, type MailMessage } from "../src/mail";
import { escapeHtml, oneLine, reviewDecided, reviewRequested, testMessage } from "../src/mailTemplates";
import { auditSince, lastAuditId, makeApp, makeClient, PASSWORD, type Client } from "./apiHelpers";
import { makeTestDb, type TestDb } from "./helpers";
import good from "../../../fixtures/good-architecture.json";

const KEY = "re_TestKey_1234567890abcdef";

describe("mailFromEnv", () => {
  it("is off when nothing is set", () => {
    expect(mailFromEnv({})).toBeNull();
    expect(mailFromEnv({ RESEND_API_KEY: " ", MAIL_FROM: "" })).toBeNull();
  });
  it("reads the key, the sender and the public address", () => {
    expect(mailFromEnv({ RESEND_API_KEY: KEY, MAIL_FROM: "PolicyTwin <no-reply@example.com>", PUBLIC_URL: "https://example.com/some/path" })).toEqual({
      apiKey: KEY, from: "PolicyTwin <no-reply@example.com>", publicUrl: "https://example.com",
    });
    expect(mailFromEnv({ RESEND_API_KEY: KEY, MAIL_FROM: "no-reply@example.com" })?.publicUrl).toBeNull();
  });
  it("refuses half a setting, an odd key, an odd sender or an odd address", () => {
    expect(() => mailFromEnv({ RESEND_API_KEY: KEY })).toThrow(/MAIL_FROM/);
    expect(() => mailFromEnv({ MAIL_FROM: "a@b.co" })).toThrow(/RESEND_API_KEY/);
    expect(() => mailFromEnv({ RESEND_API_KEY: "not-a-key", MAIL_FROM: "a@b.co" })).toThrow(/RESEND_API_KEY/);
    expect(() => mailFromEnv({ RESEND_API_KEY: KEY, MAIL_FROM: "nobody" })).toThrow(/MAIL_FROM/);
    expect(() => mailFromEnv({ RESEND_API_KEY: KEY, MAIL_FROM: "Evil\r\nBcc: x@y.z <a@b.co>" })).toThrow(/MAIL_FROM/);
    expect(() => mailFromEnv({ RESEND_API_KEY: KEY, MAIL_FROM: "a@b.co", PUBLIC_URL: "javascript:alert(1)" })).toThrow(/PUBLIC_URL/);
    expect(() => mailFromEnv({ RESEND_API_KEY: KEY, MAIL_FROM: "a@b.co", PUBLIC_URL: "not a url" })).toThrow(/PUBLIC_URL/);
  });
});

describe("resendSender", () => {
  const message: MailMessage = { to: "kim@example.com", subject: "Hello", text: "plain", html: "<p>html</p>" };

  it("posts one message to Resend with the key in the header and each part in its own field", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    await resendSender({ apiKey: KEY, from: "PolicyTwin <no-reply@example.com>" }, fetchImpl as unknown as typeof fetch)(message);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(RESEND_URL);
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(init.body)).toEqual({ from: "PolicyTwin <no-reply@example.com>", to: ["kim@example.com"], subject: "Hello", text: "plain", html: "<p>html</p>" });
  });

  it("throws when Resend refuses, and what it throws never contains the key", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('{"message":"domain not verified"}', { status: 403 }));
    const err = await resendSender({ apiKey: KEY, from: "a@b.co" }, fetchImpl as unknown as typeof fetch)(message).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe("Resend answered 403");
    expect(String(err)).not.toContain(KEY);
  });

  it("throws when Resend cannot be reached", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error("offline"));
    await expect(resendSender({ apiKey: KEY, from: "a@b.co" }, fetchImpl as unknown as typeof fetch)(message)).rejects.toThrow("offline");
  });
});

describe("createMailer", () => {
  it("runs background work, keeps its failure to itself, and says when it is all finished", async () => {
    const mailer = createMailer({ apiKey: KEY, from: "a@b.co", publicUrl: null, send: async () => undefined });
    const order: string[] = [];
    mailer.later(async () => { await new Promise((r) => setTimeout(r, 20)); order.push("slow"); });
    mailer.later(async () => { throw new Error("boom"); });
    mailer.later(async () => { order.push("fast"); });
    await mailer.idle();
    expect(order.sort()).toEqual(["fast", "slow"]);
  });
});

describe("templates", () => {
  it("escape everything a person can type, in the HTML version", () => {
    const m = reviewRequested({ model: '<script>alert("x")</script> & "co"', version: 2, by: "<b>kim</b>", link: "https://example.com/reviews" });
    expect(m.html).not.toContain("<script>");
    expect(m.html).toContain("&lt;script&gt;");
    expect(m.html).toContain("&lt;b&gt;kim&lt;/b&gt;");
    expect(m.html).toContain('href="https://example.com/reviews"');
    expect(escapeHtml(`<>&"'`)).toBe("&lt;&gt;&amp;&quot;&#39;");
  });
  it("keep a model name on one line in the subject, so it cannot add a header", () => {
    expect(oneLine("a\r\nBcc: evil@example.com\nb")).toBe("a Bcc: evil@example.com b");
    expect(oneLine("x".repeat(300), 50)).toHaveLength(50);
    const m = reviewRequested({ model: "Shop\r\nBcc: evil@example.com", version: 1, by: "kim", link: null });
    expect(m.subject).not.toMatch(/[\r\n]/);
    expect(m.text).not.toContain("\r");
  });
  it("say who decided, what, and why, and leave the link out when the site address is not known", () => {
    const m = reviewDecided({ model: "Shop", version: 3, decision: "rejected", by: "boss", comment: "Encrypt the <public> flow", link: null });
    expect(m.subject).toBe("Version 3 of Shop was rejected");
    expect(m.text).toContain("Encrypt the <public> flow");
    expect(m.html).toContain("Encrypt the &lt;public&gt; flow");
    expect(m.html).not.toContain("Open the review");
    expect(m.html).not.toContain("<a href=");
    expect(reviewDecided({ model: "Shop", version: 3, decision: "approved", by: "boss", comment: null, link: "https://x.example/r" }).html).toContain("Open the review");
  });
  it("carry no password, token or model content, only names, numbers and the reviewer's words", () => {
    const all = JSON.stringify([reviewRequested({ model: "Shop", version: 1, by: "kim", link: null }), testMessage({ username: "kim", link: null })]);
    expect(all).not.toMatch(/password|token|secret|cookie/i);
  });
});

describe("email in the application", () => {
  let t: TestDb;
  let sent: MailMessage[];
  let failNext: boolean;
  let app: ReturnType<typeof makeApp>;
  let admin: Client;
  let admin2: Client;
  let ann: Client;
  let viewer: Client;

  beforeAll(async () => {
    t = await makeTestDb();
    sent = [];
    failNext = false;
    app = makeApp(t, {
      mail: {
        apiKey: KEY, from: "PolicyTwin <no-reply@example.com>", publicUrl: "https://app.example.com",
        send: async (m) => { if (failNext) throw new Error("resend down"); sent.push(m); },
      },
    });
    admin = await makeClient(app, t, "boss", "admin");
    admin2 = await makeClient(app, t, "boss2", "admin");
    ann = await makeClient(app, t, "ann", "analyst");
    viewer = await makeClient(app, t, "view", "viewer");
  });
  afterAll(async () => { await t.close(); });

  const idle = async () => { await new Promise((r) => setTimeout(r, 50)); };
  const analysed = async (name: string) => {
    const id = (await ann.post("/api/models", { name, body: good })).body.id as string;
    await ann.post(`/api/models/${id}/analysis`, {});
    return id;
  };

  it("tells the sign-in page whether email is set up", async () => {
    expect((await request(app).get("/api/auth/config")).body.emailEnabled).toBe(true);
    expect((await request(makeApp(t, { mail: null })).get("/api/auth/config")).body.emailEnabled).toBe(false);
  });

  it("keeps and returns a person's own address, in lower case, and lets them remove it", async () => {
    const set = await ann.put("/api/auth/email", { email: "  Ann@Example.COM " });
    expect(set.status).toBe(200);
    expect(set.body).toEqual({ email: "ann@example.com", notifyEmail: true });
    expect((await ann.get("/api/auth/me")).body).toMatchObject({ email: "ann@example.com", notifyEmail: true });
    expect((await ann.put("/api/auth/email", { notifyEmail: false })).body).toEqual({ email: "ann@example.com", notifyEmail: false });
    expect((await ann.put("/api/auth/email", { notifyEmail: true })).body.notifyEmail).toBe(true);
  });

  it("refuses odd addresses, an address someone else has, and an empty change", async () => {
    for (const bad of ["nobody", "a@b", "a b@c.co", "x".repeat(300) + "@example.com", 5, {}]) {
      expect((await ann.put("/api/auth/email", { email: bad })).status, JSON.stringify(bad).slice(0, 30)).toBe(400);
    }
    expect((await ann.put("/api/auth/email", {})).status).toBe(400);
    await viewer.put("/api/auth/email", { email: "view@example.com" });
    const taken = await ann.put("/api/auth/email", { email: "view@example.com" });
    expect(taken.status).toBe(409);
    expect(taken.body.error.details).toEqual(["email: already used by another account"]);
  });

  it("shows addresses to administrators and lets them set one when creating or editing a person", async () => {
    const created = await admin.post("/api/users", { username: "new-one", password: "a long unusual passphrase 42", role: "viewer", email: "New@Example.com" });
    expect(created.status).toBe(201);
    expect(created.body.email).toBe("new@example.com");
    const bad = await admin.post("/api/users", { username: "bad-one", password: "a long unusual passphrase 42", role: "viewer", email: "nope" });
    expect(bad.status).toBe(400);
    const dup = await admin.post("/api/users", { username: "dup-one", password: "a long unusual passphrase 42", role: "viewer", email: "new@example.com" });
    expect(dup.status).toBe(409);
    const edited = await admin.patch(`/api/users/${created.body.id}`, { email: "changed@example.com", notifyEmail: false });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({ email: "changed@example.com", notifyEmail: false });
    expect((await admin.get("/api/users")).body.users.find((u: { username: string }) => u.username === "new-one").email).toBe("changed@example.com");
    expect((await admin.patch(`/api/users/${created.body.id}`, { email: null })).body.email).toBeNull();
  });

  it("emails the administrators, but not the person who submitted, when a version is submitted for review", async () => {
    await admin.put("/api/auth/email", { email: "boss@example.com" });
    await admin2.put("/api/auth/email", { email: "boss2@example.com" });
    sent.length = 0;
    const id = await analysed("Mail shop");
    expect((await ann.post(`/api/models/${id}/versions/1/submit`, { confirm: true })).status).toBe(201);
    await idle();
    expect(sent.map((m) => m.to).sort()).toEqual(["boss2@example.com", "boss@example.com"]);
    for (const m of sent) {
      expect(m.subject).toBe("Review requested: Mail shop (version 1)");
      expect(m.text).toContain("https://app.example.com/reviews");
      expect(m.text).toContain("ann");
    }
  });

  it("does not email someone who turned notifications off, has no address or is disabled", async () => {
    await admin2.put("/api/auth/email", { notifyEmail: false });
    sent.length = 0;
    const id = await analysed("Quiet shop");
    await ann.post(`/api/models/${id}/versions/1/submit`, { confirm: true });
    await idle();
    expect(sent.map((m) => m.to)).toEqual(["boss@example.com"]);
    await admin2.put("/api/auth/email", { notifyEmail: true });
  });

  it("emails the person who submitted, and the owner, with the outcome and the comment, when it is decided", async () => {
    await ann.put("/api/auth/email", { email: "ann@example.com", notifyEmail: true });
    const id = await analysed("Decided shop");
    const sub = await ann.post(`/api/models/${id}/versions/1/submit`, { confirm: true });
    await idle();
    sent.length = 0;
    const res = await admin.post(`/api/reviews/${sub.body.id}/decision`, { decision: "reject", comment: "Encrypt the public flow", confirm: true });
    expect(res.status).toBe(200);
    await idle();
    expect(sent).toHaveLength(1); // the submitter is also the owner, so one message
    expect(sent[0]).toMatchObject({ to: "ann@example.com", subject: "Version 1 of Decided shop was rejected" });
    expect(sent[0]!.text).toContain("Encrypt the public flow");
    expect(sent[0]!.text).toContain(`https://app.example.com/models/${id}/review`);
  });

  it("is never affected by a failing mail service, and records the failure without any address", async () => {
    const before = await lastAuditId(t);
    failNext = true;
    const id = await analysed("Failing shop");
    const sub = await ann.post(`/api/models/${id}/versions/1/submit`, { confirm: true });
    await idle();
    failNext = false;
    expect(sub.status).toBe(201); // the review went ahead
    const events = (await auditSince(t, before)).filter((e) => e.target === "mail");
    expect(events.length).toBeGreaterThan(0);
    expect(events[0]).toMatchObject({ outcome: "failure", action: "admin_action" });
    const details = JSON.parse(events[0]!.details);
    expect(details).toMatchObject({ event: "review_requested", failed: expect.any(Number) });
    for (const e of await auditSince(t, 0)) expect(e.details).not.toMatch(/@example\.com/);
  });

  it("does nothing, and nothing breaks, when email is not set up", async () => {
    const plain = makeApp(t, { mail: null });
    const c = await (await import("./apiHelpers")).signInClient(plain, "ann");
    const id = (await c.post("/api/models", { name: "No mail", body: good })).body.id as string;
    await c.post(`/api/models/${id}/analysis`, {});
    sent.length = 0;
    expect((await c.post(`/api/models/${id}/versions/1/submit`, { confirm: true })).status).toBe(201);
    await idle();
    expect(sent).toEqual([]);
    const test = await c.post("/api/auth/email/test", {});
    expect(test.status).toBe(409);
    expect(test.body.error.details).toEqual(["mail: email is not set up on this server"]);
  });

  describe("test message", () => {
    it("goes to the person's own saved address, at most three times an hour", async () => {
      const own = await makeClient(app, t, "tester", "analyst");
      expect((await own.post("/api/auth/email/test", {})).body.error.details).toEqual(["email: save an email address first"]);
      await own.put("/api/auth/email", { email: "tester@example.com" });
      sent.length = 0;
      for (let i = 0; i < 3; i++) expect((await own.post("/api/auth/email/test", {})).body).toEqual({ status: "sent" });
      expect(sent.map((m) => m.to)).toEqual(["tester@example.com", "tester@example.com", "tester@example.com"]);
      expect(sent[0]!.subject).toBe("PolicyTwin test email");
      const limited = await own.post("/api/auth/email/test", {});
      expect(limited.status).toBe(429);
      expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
    });

    it("says it could not send when Resend fails, and does not reveal why", async () => {
      const own = await makeClient(app, t, "tester2", "analyst");
      await own.put("/api/auth/email", { email: "tester2@example.com" });
      failNext = true;
      const res = await own.post("/api/auth/email/test", {});
      failNext = false;
      expect(res.status).toBe(409);
      expect(res.body.error.details).toEqual(["mail: the message could not be sent, try again later"]);
      expect(JSON.stringify(res.body)).not.toContain("resend down");
    });

    it("needs a signed-in person", async () => {
      expect((await request(app).post("/api/auth/email/test").send({})).status).toBeLessThan(500);
      expect([401, 403]).toContain((await request(app).post("/api/auth/email/test").send({})).status);
      expect([401, 403]).toContain((await request(app).put("/api/auth/email").send({ email: "x@example.com" })).status);
    });
  });

  it("keeps the sign-in password rules where they were", () => {
    expect(PASSWORD.length).toBeGreaterThanOrEqual(12);
  });
});
