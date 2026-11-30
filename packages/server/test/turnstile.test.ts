import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createUser } from "../src/users";
import { checkTurnstile, turnstileFromEnv, type SiteverifyAnswer, type TurnstileConfig, type Verifier } from "../src/turnstile";
import { auditSince, lastAuditId, makeApp, PASSWORD } from "./apiHelpers";
import { makeTestDb, type TestDb } from "./helpers";

const SECRET = "1x0000000000000000000000000000000AA";
const SITE = "1x00000000000000000000AA";

describe("turnstileFromEnv", () => {
  it("is off when neither key is set", () => {
    expect(turnstileFromEnv({})).toBeNull();
    expect(turnstileFromEnv({ TURNSTILE_SECRET_KEY: "  ", TURNSTILE_SITE_KEY: "" })).toBeNull();
  });
  it("reads both keys and a list of host names", () => {
    expect(turnstileFromEnv({ TURNSTILE_SECRET_KEY: SECRET, TURNSTILE_SITE_KEY: SITE, TURNSTILE_HOSTNAMES: "Example.com, www.example.com ," })).toEqual({
      secret: SECRET, siteKey: SITE, hostnames: ["example.com", "www.example.com"],
    });
    expect(turnstileFromEnv({ TURNSTILE_SECRET_KEY: SECRET, TURNSTILE_SITE_KEY: SITE })?.hostnames).toEqual([]);
  });
  it("refuses half a setting or odd characters rather than silently running without the check", () => {
    expect(() => turnstileFromEnv({ TURNSTILE_SECRET_KEY: SECRET })).toThrow(/both be set/);
    expect(() => turnstileFromEnv({ TURNSTILE_SITE_KEY: SITE })).toThrow(/both be set/);
    expect(() => turnstileFromEnv({ TURNSTILE_SECRET_KEY: "short", TURNSTILE_SITE_KEY: SITE })).toThrow();
    expect(() => turnstileFromEnv({ TURNSTILE_SECRET_KEY: `${SECRET}\n`.replace("\n", " x y"), TURNSTILE_SITE_KEY: SITE })).toThrow();
    expect(() => turnstileFromEnv({ TURNSTILE_SECRET_KEY: SECRET, TURNSTILE_SITE_KEY: SITE, TURNSTILE_HOSTNAMES: "bad host!" })).toThrow(/host names/);
  });
});

const config = (verify: Verifier, hostnames: string[] = []): TurnstileConfig => ({ secret: SECRET, siteKey: SITE, hostnames, verify });
const answer = (a: Partial<SiteverifyAnswer>): Verifier => vi.fn().mockResolvedValue({ success: true, ...a });

describe("checkTurnstile", () => {
  it("passes a genuine token and sends Cloudflare the secret, the token and the address", async () => {
    const verify = answer({});
    expect(await checkTurnstile(config(verify), "tok", "203.0.113.9")).toBe("ok");
    expect(verify).toHaveBeenCalledWith({ secret: SECRET, token: "tok", ip: "203.0.113.9" });
  });
  it("needs a token, and does not call Cloudflare without one", async () => {
    const verify = answer({});
    expect(await checkTurnstile(config(verify), undefined)).toBe("missing");
    expect(await checkTurnstile(config(verify), "")).toBe("missing");
    expect(verify).not.toHaveBeenCalled();
  });
  it("fails a token Cloudflare rejects", async () => {
    expect(await checkTurnstile(config(answer({ success: false, "error-codes": ["invalid-input-response"] })), "tok")).toBe("failed");
  });
  it("checks the host name when some are listed, case-insensitively", async () => {
    expect(await checkTurnstile(config(answer({ hostname: "Example.com" }), ["example.com"]), "tok")).toBe("ok");
    expect(await checkTurnstile(config(answer({ hostname: "evil.example" }), ["example.com"]), "tok")).toBe("failed");
    expect(await checkTurnstile(config(answer({}), ["example.com"]), "tok")).toBe("failed");
  });
  it("fails closed when Cloudflare cannot be reached", async () => {
    expect(await checkTurnstile(config(vi.fn().mockRejectedValue(new Error("network down"))), "tok")).toBe("unavailable");
  });
});

describe("sign-in with the bot check on", () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await makeTestDb();
    await createUser(t.db, { username: "bot-test", password: PASSWORD, role: "analyst" });
  });
  afterAll(async () => { await t.close(); });

  const login = (app: ReturnType<typeof makeApp>, body: Record<string, unknown>) => request(app).post("/api/auth/login").send({ username: "bot-test", password: PASSWORD, ...body });
  const verifier = (): Verifier => vi.fn(async ({ token }) => ({ success: token === "good-token", hostname: "example.test" }));
  const withCheck = (verify: Verifier, extra: Parameters<typeof makeApp>[1] = {}) =>
    makeApp(t, { turnstile: { secret: SECRET, siteKey: SITE, hostnames: ["example.test"], verify }, ...extra });

  it("tells the sign-in page the public site key, and never the secret", async () => {
    const app = withCheck(verifier());
    const res = await request(app).get("/api/auth/config");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ turnstileSiteKey: SITE });
    expect(JSON.stringify(res.body)).not.toContain(SECRET);
    expect((await request(makeApp(t, { turnstile: null })).get("/api/auth/config")).body).toMatchObject({ turnstileSiteKey: null });
  });

  it("refuses a sign-in with no token, a bad token or a token for another site, even with the right password", async () => {
    const app = withCheck(verifier());
    for (const [body, reason] of [[{}, "bot_check_missing"], [{ turnstileToken: "bad-token" }, "bot_check_failed"]] as const) {
      const res = await login(app, body);
      expect(res.status).toBe(403);
      expect(res.body.error).toMatchObject({ code: "FORBIDDEN", details: [reason] });
      expect(res.headers["set-cookie"]).toBeUndefined();
    }
    const wrongHost = await login(withCheck(vi.fn(async () => ({ success: true, hostname: "evil.example" }))), { turnstileToken: "good-token" });
    expect(wrongHost.status).toBe(403);
  });

  it("lets a genuine token through to the normal checks: right password signs in, wrong password is refused as usual", async () => {
    const app = withCheck(verifier());
    const ok = await login(app, { turnstileToken: "good-token" });
    expect(ok.status).toBe(200);
    expect(ok.headers["set-cookie"]).toBeDefined();
    const wrong = await login(app, { turnstileToken: "good-token", password: "not the password" });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe("UNAUTHENTICATED");
  });

  it("does not count bot-check failures against the person's lockout", async () => {
    const app = withCheck(verifier(), { loginUserLimit: 2, loginWindowSeconds: 60 });
    for (let i = 0; i < 6; i++) expect((await login(app, { turnstileToken: "bad-token" })).status).toBe(403);
    expect((await login(app, { turnstileToken: "good-token" })).status).toBe(200);
  });

  it("fails closed and says so in the audit log when Cloudflare cannot be reached", async () => {
    const before = await lastAuditId(t);
    const app = withCheck(vi.fn().mockRejectedValue(new Error("down")));
    const res = await login(app, { turnstileToken: "good-token" });
    expect(res.status).toBe(403);
    expect(res.body.error.details).toEqual(["bot_check_unavailable"]);
    const reasons = (await auditSince(t, before)).map((e) => JSON.parse(e.details).reason);
    expect(reasons).toContain("bot_check_unavailable");
    expect(JSON.stringify(res.body)).not.toContain("down");
  });

  it("still limits attempts per address before it spends a Cloudflare call", async () => {
    const verify = verifier();
    const app = withCheck(verify, { loginIpLimit: 2 });
    await login(app, { turnstileToken: "bad-token" });
    await login(app, { turnstileToken: "bad-token" });
    const calls = (verify as unknown as ReturnType<typeof vi.fn>).mock.calls.length;
    expect((await login(app, { turnstileToken: "bad-token" })).status).toBe(429);
    expect((verify as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(calls);
  });

  it("is off by default, so nothing about sign-in changes without the keys", async () => {
    const app = makeApp(t, { turnstile: null });
    expect((await login(app, {})).status).toBe(200);
  });

  it("does not accept an oversized token", async () => {
    const res = await login(withCheck(verifier()), { turnstileToken: "x".repeat(3000) });
    expect(res.status).toBe(400);
  });
});
