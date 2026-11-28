import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseTrustProxy } from "../src/env";
import { makeApp } from "./apiHelpers";
import { makeTestDb, type TestDb } from "./helpers";

describe("parseTrustProxy", () => {
  it("means no proxy when empty, 0 or false", () => {
    for (const v of [undefined, "", "  ", "0", "false", "FALSE"]) expect(parseTrustProxy(v), String(v)).toBe(false);
  });
  it("reads the number of hops", () => {
    expect(parseTrustProxy("1")).toBe(1);
    expect(parseTrustProxy(" 2 ")).toBe(2);
    expect(parseTrustProxy("9")).toBe(9);
  });
  it("refuses anything that would trust a header from anyone", () => {
    for (const v of ["true", "yes", "-1", "10", "1.5", "loopback", "0.0.0.0/0", "1,2"]) expect(() => parseTrustProxy(v), v).toThrow(/number of proxies/);
  });
});

describe("rate limits behind a proxy", () => {
  let t: TestDb;
  beforeAll(async () => { t = await makeTestDb(); });
  afterAll(async () => { await t.close(); });

  const attempt = (app: ReturnType<typeof makeApp>, forwardedFor: string) =>
    request(app).post("/api/auth/login").set("X-Forwarded-For", forwardedFor).send({ username: "nobody", password: "wrong password here" });

  it("counts every person separately when one proxy is declared", async () => {
    const app = makeApp(t, { loginIpLimit: 2, loginUserLimit: 1000, trustProxy: 1 });
    expect((await attempt(app, "203.0.113.1")).status).toBe(401);
    expect((await attempt(app, "203.0.113.1")).status).toBe(401);
    expect((await attempt(app, "203.0.113.1")).status).toBe(429); // the first person is limited
    expect((await attempt(app, "203.0.113.2")).status).toBe(401); // the second person is not
  });

  it("ignores a client's own X-Forwarded-For when no proxy is declared, so it cannot dodge the limit", async () => {
    const app = makeApp(t, { loginIpLimit: 2, loginUserLimit: 1000, trustProxy: false });
    await attempt(app, "198.51.100.1");
    await attempt(app, "198.51.100.2");
    expect((await attempt(app, "198.51.100.3")).status).toBe(429);
  });

  it("counts only as many hops as declared, so extra addresses a client adds on the left are ignored", async () => {
    const app = makeApp(t, { loginIpLimit: 2, loginUserLimit: 1000, trustProxy: 1 });
    // The proxy adds the real address on the right. The client invented the one on the left.
    await attempt(app, "10.9.9.1, 203.0.113.50");
    await attempt(app, "10.9.9.2, 203.0.113.50");
    expect((await attempt(app, "10.9.9.3, 203.0.113.50")).status).toBe(429);
  });
});
