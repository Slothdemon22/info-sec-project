import request from "supertest";
import type { Express } from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ERROR_CODES } from "@policytwin/shared";
import { classifyError, type ErrorInfo } from "../src/errors";
import { auditSince, lastAuditId, makeApp, makeClient, type Client } from "./apiHelpers";
import { makeTestDb, type TestDb } from "./helpers";

let t: TestDb;
let app: Express;
let ann: Client;
let admin: Client;
let viewer: Client;
const logged: ErrorInfo[] = [];

beforeAll(async () => {
  t = await makeTestDb();
  app = makeApp(t, { logError: (info) => void logged.push(info) });
  admin = await makeClient(app, t, "boss", "admin");
  ann = await makeClient(app, t, "ann", "analyst");
  viewer = await makeClient(app, t, "view", "viewer");
});
afterAll(async () => {
  await t.close();
});

/** Every error body must have exactly the stable shape and echo the request id header. */
function expectStableError(res: request.Response, code: keyof typeof ERROR_CODES) {
  expect(res.status).toBe(ERROR_CODES[code].status);
  expect(res.body.error.code).toBe(code);
  expect(res.body.error.message).toBe(ERROR_CODES[code].message);
  expect(res.body.error.requestId).toBe(res.headers["x-request-id"]);
  const text = JSON.stringify(res.body);
  expect(text).not.toMatch(/\bat \S+\.(ts|js)|node_modules|\/home\/|SELECT |INSERT |pg_|ECONN|stack|Error:/);
}

describe("error responses", () => {
  it("use one stable shape for every status", async () => {
    expectStableError(await request(app).post("/api/auth/login").send({}), "VALIDATION_FAILED");
    expectStableError(await request(app).get("/api/models"), "UNAUTHENTICATED");
    expectStableError(await viewer.post("/api/models", { name: "x" }), "FORBIDDEN");
    expectStableError(await request(app).get("/api/nothing-here"), "NOT_FOUND");
    expectStableError(await ann.get("/api/models/not-an-id"), "NOT_FOUND");
    expectStableError(await ann.post("/api/models", { name: "x".repeat(300_000) }), "PAYLOAD_TOO_LARGE");
    // A charset other than UTF-8 is not supported by the JSON parser.
    expectStableError(await request(app).post("/api/auth/login").set("Content-Type", "application/json; charset=iso-8859-1").send("{}"), "UNSUPPORTED_MEDIA");
    const conflict = await admin.post("/api/users", { username: "boss", password: "violet-harbor-lantern-42", role: "viewer" });
    expectStableError(conflict, "CONFLICT");
  });

  it("report malformed input as a client error, not a server fault", async () => {
    expectStableError(await request(app).post("/api/auth/login").set("Content-Type", "application/json").send("{bad json"), "VALIDATION_FAILED");
    expectStableError(await request(app).get("/api/models/%E0%A4%A"), "VALIDATION_FAILED"); // broken percent-encoding
    expectStableError(await request(app).get("/api/models/%"), "VALIDATION_FAILED");
  });

  it("give unknown routes and methods the same plain 404", async () => {
    for (const [method, path] of [["get", "/"], ["get", "/api"], ["delete", "/api/auth/login"], ["patch", "/api/health"], ["options", "/api/models"], ["options", "/api/auth/login"], ["get", "/etc/passwd"]] as const) {
      const res = await request(app)[method](path);
      expect([404, 401, 403], `${method} ${path}`).toContain(res.status);
      expect(res.text).not.toMatch(/Cannot (GET|POST|DELETE|PATCH)|<html|express|GET,HEAD/i);
      expect(res.headers.allow).toBeUndefined(); // no list of supported methods
    }
  });

  it("classify thrown values", () => {
    expect(classifyError({ type: "entity.too.large" })).toBe("PAYLOAD_TOO_LARGE");
    expect(classifyError({ status: 413 })).toBe("PAYLOAD_TOO_LARGE");
    expect(classifyError({ type: "charset.unsupported" })).toBe("UNSUPPORTED_MEDIA");
    expect(classifyError({ status: 415 })).toBe("UNSUPPORTED_MEDIA");
    expect(classifyError({ status: 400 })).toBe("VALIDATION_FAILED");
    expect(classifyError({ statusCode: 431 })).toBe("VALIDATION_FAILED");
    expect(classifyError(new Error("boom"))).toBe("INTERNAL");
    expect(classifyError({ status: 500 })).toBe("INTERNAL");
    expect(classifyError(null)).toBe("INTERNAL");
    expect(classifyError("text")).toBe("INTERNAL");
  });
});

describe("NUL characters", () => {
  it("are refused in a body, in a key and in a query string instead of reaching the database", async () => {
    const before = logged.length;
    for (const res of [
      await ann.post("/api/models", { name: "bad\u0000name" }),
      await ann.post("/api/models", { name: "ok", body: { name: "x", components: [{ id: "a", name: "n\u0000", type: "process" }], boundaries: [], flows: [] } }),
      await ann.post("/api/models", { "k\u0000": 1 }),
      await admin.get("/api/audit?actor=%00"),
    ]) {
      expectStableError(res, "VALIDATION_FAILED");
    }
    expect(logged.length).toBe(before); // a client mistake, not a server fault
  });
});

describe("internal faults", () => {
  it("return a generic 500, log details only on the server, and are audited", async () => {
    const broken = await makeTestDb();
    const brokenLog: ErrorInfo[] = [];
    try {
      const brokenApp = makeApp(broken, { logError: (info) => void brokenLog.push(info) });
      const user = await makeClient(brokenApp, broken, "someone", "analyst");
      await broken.db.end(); // the database disappears after the user signed in

      const res = await user.get("/api/models");
      expectStableError(res, "INTERNAL");
      expect(res.body.error.details).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toMatch(/pool|end|someone/i);

      expect(brokenLog).toHaveLength(1);
      expect(brokenLog[0]).toMatchObject({ requestId: res.body.error.requestId, method: "GET", path: "/api/models" });
      expect(brokenLog[0]?.message).toMatch(/pool/i); // the real reason is available to operators
    } finally {
      // The pool is already closed; only the schema cleanup remains.
      await broken.redis.quit();
    }
  });

  it("are written to the audit log with the request id", async () => {
    const auditApp = makeApp(t, { logError: () => undefined });
    const throwing = await makeClient(auditApp, t, "auditee", "analyst");
    const real = t.db.query.bind(t.db);
    const before = await lastAuditId(t);
    // Make one query fail to simulate a database fault, then restore it.
    let failNext = true;
    (t.db as unknown as { query: unknown }).query = (...args: unknown[]) => {
      const sql = String(args[0]);
      if (failNext && sql.includes("FROM models m")) {
        failNext = false;
        return Promise.reject(new Error("simulated fault with secret-sql-detail"));
      }
      return (real as (...a: unknown[]) => unknown)(...args);
    };
    try {
      const res = await throwing.get("/api/models");
      expectStableError(res, "INTERNAL");
      expect(JSON.stringify(res.body)).not.toContain("secret-sql-detail");
      const events = await auditSince(t, before);
      const failure = events.find((e) => e.action === "failure");
      expect(failure).toBeDefined();
      expect(JSON.parse(failure?.details ?? "{}")).toMatchObject({ code: "INTERNAL", requestId: res.body.error.requestId });
      expect(failure?.details).not.toContain("secret-sql-detail");
    } finally {
      (t.db as unknown as { query: unknown }).query = real;
    }
  });
});

describe("audit log protection", () => {
  it("is not filled up by client mistakes", async () => {
    const before = await lastAuditId(t);
    for (let i = 0; i < 20; i++) {
      await request(app).post("/api/auth/login").set("Content-Type", "application/json").send("{bad");
      await request(app).get("/api/models/%");
      await request(app).post("/api/auth/login").send({ blob: "x".repeat(300_000) });
    }
    expect(await auditSince(t, before)).toHaveLength(0);
  });
});

describe("request ids", () => {
  it("are unique, server-generated and returned on every response", async () => {
    const ids = new Set<string>();
    for (let i = 0; i < 10; i++) {
      const res = await request(app).get("/api/health");
      ids.add(String(res.headers["x-request-id"]));
    }
    expect(ids.size).toBe(10);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("ignore a client-supplied X-Request-Id", async () => {
    const res = await request(app).get("/api/nothing").set("X-Request-Id", "attacker-chosen <script>alert(1)</script>");
    expect(res.headers["x-request-id"]).not.toContain("attacker");
    expect(res.body.error.requestId).toBe(res.headers["x-request-id"]);
  });
});

describe("response headers", () => {
  it("never allow caching of API answers", async () => {
    for (const res of [await request(app).get("/api/health"), await request(app).get("/api/nothing"), await ann.get("/api/models"), await request(app).get("/api/models")]) {
      expect(res.headers["cache-control"]).toBe("no-store");
    }
  });

  it("carry the standard security headers and hide the framework", async () => {
    const res = await request(app).get("/api/health");
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-frame-options"]).toBeDefined();
    expect(res.headers["content-security-policy"]).toBeDefined();
    expect(res.headers["strict-transport-security"]).toBeDefined();
    expect(res.headers.etag).toBeUndefined();
  });
});

describe("general rate limit", () => {
  it("blocks a client that sends too many requests, but keeps health available", async () => {
    const limited = makeApp(t, { apiIpLimit: 5, apiWindowSeconds: 60 });
    for (let i = 0; i < 5; i++) expect((await request(limited).get("/api/nothing")).status).toBe(404);
    const blocked = await request(limited).get("/api/nothing");
    expectStableError(blocked, "RATE_LIMITED");
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    expect((await request(limited).get("/api/health")).status).toBe(200);
  });

  it("logs the start of a block once, not every blocked request", async () => {
    const limited = makeApp(t, { apiIpLimit: 2, apiWindowSeconds: 60 });
    const before = await lastAuditId(t);
    for (let i = 0; i < 8; i++) await request(limited).get("/api/nothing");
    const events = (await auditSince(t, before)).filter((e) => e.details.includes("api_rate_limited"));
    expect(events).toHaveLength(1);
  });

  it("starts a fresh count in a new window", async () => {
    const limited = makeApp(t, { apiIpLimit: 1, apiWindowSeconds: 1 });
    expect((await request(limited).get("/api/nothing")).status).toBe(404);
    expect((await request(limited).get("/api/nothing")).status).toBe(429);
    await new Promise((r) => setTimeout(r, 1500));
    expect((await request(limited).get("/api/nothing")).status).toBe(404);
  });
});
