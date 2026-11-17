import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { startHarness, type Harness } from "./helpers/harness";
import { goodModel } from "./helpers/factories";
import { record } from "./helpers/evidence";

/**
 * Attack probes: SQL injection, cross-site scripting and cross-site request forgery. Each probe
 * sends hostile input and checks the application's behaviour, not just a status code: nothing
 * is executed, nothing is leaked, nothing changes that should not.
 */

let h: Harness;
beforeAll(async () => { h = await startHarness(); });
afterAll(async () => { await h.close(); });

const countOf = async (table: string) => Number((await h.t.db.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${table}`)).rows[0]!.n);

const SQL_PAYLOADS = [
  "' OR '1'='1",
  "' OR 1=1--",
  "admin'--",
  "'; DROP TABLE users;--",
  "\"; DROP TABLE models;--",
  "1; SELECT pg_sleep(5)--",
  "' UNION SELECT username, password_hash FROM users--",
  "\\'; DELETE FROM audit_events;--",
  "$1",
  "%27%20OR%201%3D1",
  "Robert'); DROP TABLE students;--",
  "' || (SELECT version()) || '",
];
const DB_ERROR = /syntax error|pg_|postgres|relation "|column "|SQLSTATE|unterminated|at character|violates|duplicate key|\bselect\b.*\bfrom\b/i;

describe("SQL injection", () => {
  it("cannot sign in by tampering with the username or password", async () => {
    const before = await countOf("users");
    for (const p of SQL_PAYLOADS) {
      for (const body of [{ username: p, password: p }, { username: "h-admin", password: p }, { username: p, password: "violet-harbor-lantern-42" }]) {
        const res = await request(h.app).post("/api/auth/login").send(body);
        expect([400, 401, 429], p).toContain(res.status);
        expect(JSON.stringify(res.body)).not.toMatch(DB_ERROR);
        expect(res.headers["set-cookie"]).toBeUndefined();
      }
    }
    expect(await countOf("users")).toBe(before);
    record("probes.jsonl", { id: "SQLI-login", suite: "security", input: `${SQL_PAYLOADS.length} payloads as username and password`, expected: "no sign-in, no database error text, users table unchanged", actual: "all refused", evidence: `users before and after: ${before}`, pass: true });
  });

  it("stores hostile text as plain data and leaves every table in place", async () => {
    const tables = ["users", "models", "model_versions", "audit_events"];
    const before = await Promise.all(tables.map(countOf));
    const made: string[] = [];
    for (const p of SQL_PAYLOADS) {
      const name = p.slice(0, 120) || "x";
      const res = await h.analyst.post("/api/models", { name, body: { ...goodModel(), name } });
      expect(res.status, p).toBe(201);
      expect(res.body.name).toBe(name); // it came back exactly as sent: stored, not executed
      made.push(res.body.id);
    }
    const after = await Promise.all(tables.map(countOf));
    expect(after[0]).toBe(before[0]);
    expect(after[1]).toBe(before[1]! + SQL_PAYLOADS.length);
    expect(after[3]).toBeGreaterThan(before[3]!); // the audit log only grows
    const read = await h.analyst.get(`/api/models/${made[3]}`);
    expect(read.status).toBe(200);
    expect(read.body.name).toBe(SQL_PAYLOADS[3]!.slice(0, 120));
  });

  it("treats hostile text inside a model body as data too", async () => {
    const body = goodModel();
    body.components[0]!.name = "'; DROP TABLE models;--";
    body.components[0]!.controls = ["tls'; --"];
    const res = await h.analyst.post("/api/models", { name: "inner", body });
    expect([201, 400]).toContain(res.status);
    expect(JSON.stringify(res.body)).not.toMatch(DB_ERROR);
    expect(await countOf("models")).toBeGreaterThan(0);
  });

  it("is not changed by hostile query strings and path parameters", async () => {
    const targets = [
      (p: string) => `/api/models?limit=${encodeURIComponent(p)}`,
      (p: string) => `/api/models?offset=${encodeURIComponent(p)}`,
      (p: string) => `/api/audit?actor=${encodeURIComponent(p)}`,
      (p: string) => `/api/audit?action=${encodeURIComponent(p)}`,
      (p: string) => `/api/audit?outcome=${encodeURIComponent(p)}`,
      (p: string) => `/api/audit?before=${encodeURIComponent(p)}`,
      (p: string) => `/api/reviews?status=${encodeURIComponent(p)}`,
      (p: string) => `/api/models/${encodeURIComponent(p)}`,
      (p: string) => `/api/analyses/${encodeURIComponent(p)}`,
      (p: string) => `/api/reviews/${encodeURIComponent(p)}`,
    ];
    const audits = await countOf("audit_events");
    for (const url of targets) {
      for (const p of SQL_PAYLOADS) {
        const res = await h.admin.get(url(p));
        expect(res.status, url(p)).toBeLessThan(500);
        expect(JSON.stringify(res.body), url(p)).not.toMatch(DB_ERROR);
      }
    }
    expect(await countOf("users")).toBeGreaterThanOrEqual(3);
    expect(await countOf("audit_events")).toBeGreaterThanOrEqual(audits);
  });

  it("does not let the user admin endpoint be bent either", async () => {
    for (const p of SQL_PAYLOADS) {
      const res = await h.admin.post("/api/users", { username: p, password: "a long unusual passphrase 42", role: "viewer" });
      expect(res.status).toBeLessThan(500);
      expect(JSON.stringify(res.body)).not.toMatch(DB_ERROR);
      const patch = await h.admin.patch(`/api/users/${encodeURIComponent(p)}`, { role: p });
      expect(patch.status).toBeLessThan(500);
    }
    expect(await countOf("users")).toBeGreaterThanOrEqual(3);
  });
});

const XSS_PAYLOADS = [
  "<script>alert(1)</script>",
  "<img src=x onerror=alert(1)>",
  "\"><svg onload=alert(1)>",
  "javascript:alert(1)",
  "<iframe src=javascript:alert(1)>",
  "`${alert(1)}`",
  "<a href=\"javascript:alert(1)\">x</a>",
  "[click](javascript:alert(1))",
];

describe("cross-site scripting", () => {
  it("returns hostile text unchanged but only ever as JSON that browsers will not run", async () => {
    for (const p of XSS_PAYLOADS) {
      const res = await h.analyst.post("/api/models", { name: p.slice(0, 100), body: { ...goodModel(), name: p.slice(0, 100) } });
      expect(res.status).toBe(201);
      const read = await h.analyst.get(`/api/models/${res.body.id}`);
      expect(read.headers["content-type"]).toMatch(/^application\/json/);
      expect(read.headers["x-content-type-options"]).toBe("nosniff");
      expect(read.body.name).toBe(p.slice(0, 100));
    }
  });

  it("sends the browser protections on every kind of answer", async () => {
    for (const res of [await request(h.app).get("/api/health"), await request(h.app).get("/nowhere"), await h.viewer.get("/api/users"), await h.analyst.get("/api/models")]) {
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.headers["x-powered-by"]).toBeUndefined();
      const csp = String(res.headers["content-security-policy"]);
      expect(csp).toMatch(/default-src 'self'/);
      expect(csp).toMatch(/frame-ancestors 'self'|frame-ancestors 'none'/);
      expect(csp).not.toMatch(/unsafe-eval/);
      expect(res.headers["strict-transport-security"]).toBeDefined();
      expect(res.headers["referrer-policy"]).toBeDefined();
    }
    record("probes.jsonl", { id: "XSS-headers", suite: "security", input: "health, 404, 403 and 200 answers", expected: "nosniff, CSP default-src self, no x-powered-by, HSTS", actual: "present on all four", evidence: "response headers", pass: true });
  });

  it("escapes markup in the downloaded Markdown report", async () => {
    const hostile = "<script>alert(1)</script> | `x` [a](javascript:alert(1))";
    const body = { ...goodModel(), name: hostile.slice(0, 100) };
    body.components[1]!.name = hostile.slice(0, 100);
    body.flows[0]!.protocol = "http";
    body.flows[0]!.encrypted = false;
    const id = (await h.analyst.post("/api/models", { name: hostile.slice(0, 100), body })).body.id as string;
    expect((await h.analyst.post(`/api/models/${id}/analysis`, {})).status).toBe(201);
    const res = await h.analyst.get(`/api/models/${id}/versions/1/report?format=md`);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/(markdown|plain)/);
    expect(res.headers["content-disposition"]).toMatch(/attachment/);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    const text = res.text;
    expect(text).not.toMatch(/<script>/i);
    expect(text).toContain("\\<script\\>");
    expect(text).not.toMatch(/(^|[^\\])\[a\]\(javascript:/);
  });

  it("is never rendered as HTML by the web app", () => {
    const root = resolve(import.meta.dirname, "../packages/web/src");
    const files: string[] = [];
    const walk = (dir: string) => readdirSync(dir).forEach((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : /\.(tsx?|jsx?)$/.test(f) && files.push(join(dir, f))));
    walk(root);
    expect(files.length).toBeGreaterThan(20);
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      expect(text, f).not.toMatch(/dangerouslySetInnerHTML|\.innerHTML\s*=|insertAdjacentHTML|document\.write\(|\beval\(|new Function\(/);
    }
  });
});

describe("cross-site request forgery", () => {
  const model = () => ({ name: "csrf-probe", body: goodModel("csrf-probe") });

  it("refuses a state change with no token, a wrong token or another session's token", async () => {
    const before = await countOf("models");
    const noToken = await request(h.app).post("/api/models").set("Cookie", h.analyst.cookie).send(model());
    const wrong = await request(h.app).post("/api/models").set("Cookie", h.analyst.cookie).set("X-CSRF-Token", "x".repeat(h.analyst.csrf.length)).send(model());
    const other = await request(h.app).post("/api/models").set("Cookie", h.analyst.cookie).set("X-CSRF-Token", h.admin.csrf).send(model());
    for (const res of [noToken, wrong, other]) {
      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({ error: { code: "FORBIDDEN" } });
    }
    expect(await countOf("models")).toBe(before);
    record("probes.jsonl", { id: "CSRF-token", suite: "security", input: "POST /api/models with a valid session and no, wrong, or someone else's token", expected: "403 and nothing created", actual: [noToken, wrong, other].map((r) => r.status).join(","), evidence: `models before and after: ${before}`, pass: true });
  });

  it("refuses requests that come from another site", async () => {
    const before = await countOf("models");
    for (const origin of ["https://evil.example", "null", "http://localhost.evil.example", "http://127.0.0.1.evil.example"]) {
      const res = await h.analyst.post("/api/models", model()).set("Origin", origin);
      expect(res.status, origin).toBe(403);
    }
    const crossSite = await h.analyst.post("/api/models", model()).set("Sec-Fetch-Site", "cross-site");
    expect(crossSite.status).toBe(403);
    expect(await countOf("models")).toBe(before);
  });

  it("refuses cross-site sign-in attempts as well (login CSRF)", async () => {
    const res = await request(h.app).post("/api/auth/login").set("Origin", "https://evil.example").send({ username: "h-analyst", password: "violet-harbor-lantern-42" });
    expect(res.status).toBe(403);
    expect(res.headers["set-cookie"]).toBeUndefined();
  });

  it("accepts the same request from its own site with its own token", async () => {
    const res = await h.analyst.post("/api/models", model()).set("Origin", `http://127.0.0.1`).set("Host", "127.0.0.1");
    expect(res.status).toBe(201);
  });

  it("does not accept a form-style submission that a page on another site could send", async () => {
    const before = await countOf("models");
    for (const type of ["application/x-www-form-urlencoded", "text/plain", "multipart/form-data; boundary=x"]) {
      const res = await request(h.app).post("/api/models").set("Cookie", h.analyst.cookie).set("Content-Type", type).send('{"name":"form"}');
      expect([400, 403, 415], type).toContain(res.status);
    }
    expect(await countOf("models")).toBe(before);
  });

  it("never changes anything on a GET, so a link or image cannot do harm", async () => {
    const users = await countOf("users");
    const models = await countOf("models");
    for (const path of ["/api/models", "/api/users", "/api/config", "/api/reviews", "/api/auth/me"]) {
      await request(h.app).get(path).set("Cookie", h.admin.cookie);
    }
    expect(await countOf("users")).toBe(users);
    expect(await countOf("models")).toBe(models);
  });

  it("stops accepting a token after the person signs out", async () => {
    const res = await request(h.app).post("/api/auth/login").send({ username: "h-viewer", password: "violet-harbor-lantern-42" });
    const cookie = String(res.headers["set-cookie"]).split(";")[0]!;
    const token = res.body.csrfToken as string;
    await request(h.app).post("/api/auth/logout").set("Cookie", cookie).set("X-CSRF-Token", token);
    const after = await request(h.app).post("/api/auth/password").set("Cookie", cookie).set("X-CSRF-Token", token).send({});
    expect([401, 403]).toContain(after.status);
  });
});
