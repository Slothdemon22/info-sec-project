import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { PERMISSIONS, ROLES, can, type Permission, type Role } from "@policytwin/shared";
import { startHarness, type Harness } from "./helpers/harness";
import { record } from "./helpers/evidence";
import { auditSince, lastAuditId } from "../packages/server/test/apiHelpers";

/**
 * T4: the role permission matrix. Every endpoint is called as every role, and the answer must match
 * what the permission table in the shared package says. The expectations are computed from that
 * table, not copied from it, so a change to a role shows up here as a failure to explain.
 */

type Need = Permission | "signed-in" | "public";
interface Endpoint { method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; path: string; need: Need; body?: unknown }

const ID = "00000000-0000-4000-8000-000000000000"; // a well-formed id that exists nowhere
const M = `/api/models/${ID}`;

export const ENDPOINTS: Endpoint[] = [
  { method: "GET", path: "/api/health", need: "public" },
  { method: "GET", path: "/api/auth/config", need: "public" },
  { method: "POST", path: "/api/auth/register", need: "public", body: {} },
  { method: "GET", path: "/api/auth/me", need: "signed-in" },
  { method: "PUT", path: "/api/auth/email", need: "signed-in", body: { email: null } },
  { method: "POST", path: "/api/auth/email/test", need: "signed-in", body: {} },
  { method: "GET", path: "/api/auth/permissions", need: "signed-in" },
  { method: "POST", path: "/api/auth/password", need: "signed-in", body: {} },
  { method: "GET", path: "/api/users", need: "user:manage" },
  { method: "POST", path: "/api/users", need: "user:manage", body: {} },
  { method: "PATCH", path: `/api/users/${ID}`, need: "user:manage", body: {} },
  { method: "POST", path: `/api/users/${ID}/password`, need: "user:manage", body: {} },
  { method: "GET", path: "/api/config", need: "model:read" },
  { method: "PUT", path: "/api/config/risk-thresholds", need: "config:write", body: {} },
  { method: "PUT", path: "/api/config/disabled-rules", need: "config:write", body: {} },
  { method: "GET", path: "/api/audit", need: "audit:read" },
  { method: "GET", path: "/api/audit/verify", need: "audit:read" },
  { method: "GET", path: "/api/models", need: "model:read" },
  { method: "POST", path: "/api/models", need: "model:write", body: {} },
  { method: "POST", path: "/api/models/import", need: "model:write", body: {} },
  { method: "GET", path: M, need: "model:read" },
  { method: "PATCH", path: M, need: "model:write", body: {} },
  { method: "PUT", path: `${M}/body`, need: "model:write", body: {} },
  { method: "DELETE", path: M, need: "model:write" },
  { method: "POST", path: `${M}/analysis`, need: "analysis:run", body: {} },
  { method: "GET", path: `${M}/analyses`, need: "model:read" },
  { method: "GET", path: `/api/analyses/${ID}`, need: "model:read" },
  { method: "GET", path: `/api/analyses/${ID}/reproduce`, need: "model:read" },
  { method: "GET", path: `${M}/versions`, need: "model:read" },
  { method: "GET", path: `${M}/versions/1`, need: "model:read" },
  { method: "POST", path: `${M}/versions`, need: "model:write", body: {} },
  { method: "GET", path: `${M}/compare?from=1&to=2`, need: "model:read" },
  { method: "GET", path: `${M}/versions/1/report?format=json`, need: "report:export" },
  { method: "POST", path: `${M}/versions/1/submit`, need: "review:submit", body: { confirm: true } },
  { method: "GET", path: "/api/reviews", need: "model:read" },
  { method: "GET", path: `/api/reviews/${ID}`, need: "model:read" },
  { method: "POST", path: `/api/reviews/${ID}/decision`, need: "review:decide", body: { decision: "approve", confirm: true } },
];

/** Routes that anyone may call by design. They are checked on their own below, because calling them as a signed-in role would end that role's session. */
const PUBLIC_BY_DESIGN = ["POST /api/auth/login", "POST /api/auth/logout"];

const allowed = (role: Role, need: Need) => need === "public" || need === "signed-in" || can(role, need);

/** Every route the server registers, read from its source, as "METHOD /prefix/path". */
function registeredRoutes(): string[] {
  const src = resolve(import.meta.dirname, "../packages/server/src");
  const app = readFileSync(resolve(src, "app.ts"), "utf8");
  const mounts: Record<string, string> = {};
  for (const m of app.matchAll(/app\.use\("([^"]+)",\s*(\w+)Router\(/g)) mounts[m[2]!] = m[1]!;
  const routes: string[] = [];
  for (const m of app.matchAll(/app\.(get|post)\("(\/api[^"]*)"/g)) routes.push(`${m[1]!.toUpperCase()} ${m[2]}`);
  for (const file of readdirSync(resolve(src, "routes"))) {
    const prefix = mounts[file.replace(/\.ts$/, "")];
    if (prefix === undefined) continue;
    const text = readFileSync(resolve(src, "routes", file), "utf8");
    for (const m of text.matchAll(/router\.(get|post|put|patch|delete)\("([^"]*)"/g)) {
      routes.push(`${m[1]!.toUpperCase()} ${(prefix + (m[2] === "/" ? "" : m[2]!)).replace(/\/$/, "")}`);
    }
  }
  return routes;
}

const shape = (p: string) => p.replace(/\?.*$/, "").replace(ID, ":id").replace(/\/versions\/1/, "/versions/:n");
const normalize = (r: string) => r.replace(/:\w+/g, ":x");

describe("T4 coverage", () => {
  it("lists every endpoint the server registers", () => {
    const covered = new Set(ENDPOINTS.map((e) => normalize(`${e.method} ${shape(e.path)}`)));
    const open = new Set(PUBLIC_BY_DESIGN.map(normalize));
    const missing = registeredRoutes().map(normalize).filter((r) => !covered.has(r) && !open.has(r));
    expect(missing).toEqual([]);
  });
});

describe("T4 routes that are public by design", () => {
  let h: Harness;
  beforeAll(async () => { h = await startHarness(); });
  afterAll(async () => { await h.close(); });

  it("login answers a visitor (with a refusal for bad input, never a 401 about missing sessions)", async () => {
    const res = await request(h.app).post("/api/auth/login").send({});
    expect([400, 401]).toContain(res.status);
    expect(JSON.stringify(res.body)).not.toMatch(/permission|role/i);
  });

  it("logout works without a session and is harmless", async () => {
    const res = await request(h.app).post("/api/auth/logout");
    expect(res.status).toBeLessThan(500);
  });
});

describe("T4 role permission matrix", () => {
  let h: Harness;
  beforeAll(async () => { h = await startHarness(); });
  afterAll(async () => { await h.close(); });

  const call = (who: "anon" | Role, e: Endpoint) => {
    if (who === "anon") {
      const r = request(h.app)[e.method.toLowerCase() as "get"](e.path);
      return e.body !== undefined ? r.send(e.body as object) : r;
    }
    const c = { admin: h.admin, analyst: h.analyst, viewer: h.viewer }[who];
    const fn = { GET: c.get, POST: c.post, PUT: c.put, PATCH: c.patch, DELETE: c.del }[e.method] as (p: string, b?: unknown) => request.Test;
    return fn(e.path, e.body);
  };

  for (const e of ENDPOINTS) {
    describe(`${e.method} ${shape(e.path)} (${e.need})`, () => {
      if (e.need !== "public") {
        it("rejects a visitor who is not signed in", async () => {
          const res = await call("anon", e);
          expect([401, 403]).toContain(res.status); // a missing CSRF token on a write may be refused first
          expect(JSON.stringify(res.body)).not.toMatch(/permission|role|admin|viewer|analyst/i);
          record("t4.jsonl", { id: `T4-anon-${e.method}-${shape(e.path)}`, suite: "T4", input: `${e.method} ${shape(e.path)} without a session`, expected: "401 or 403 with a generic body", actual: String(res.status), evidence: JSON.stringify(res.body), pass: [401, 403].includes(res.status) });
        });
      }

      for (const role of ROLES) {
        const should = allowed(role, e.need);
        it(`${role} is ${should ? "let through" : "refused"}`, async () => {
          const before = await lastAuditId(h.t);
          const res = await call(role, e);
          const ok = should ? res.status !== 401 && res.status !== 403 : res.status === 403;
          record("t4.jsonl", { id: `T4-${role}-${e.method}-${shape(e.path)}`, suite: "T4", input: `${e.method} ${shape(e.path)} as ${role}`, expected: should ? "not 401 or 403" : "403", actual: String(res.status), evidence: JSON.stringify(res.body).slice(0, 200), pass: ok });
          if (should) {
            expect([401, 403]).not.toContain(res.status);
            return;
          }
          expect(res.status).toBe(403);
          expect(res.body).toMatchObject({ error: { code: "FORBIDDEN" } });
          expect(JSON.stringify(res.body)).not.toContain(String(e.need));
          const events = (await auditSince(h.t, before)).filter((x) => x.action === "access_denied");
          expect(events).toHaveLength(1);
          // The log may or may not end the path with a slash; what matters is the method and route.
          expect(events[0]).toMatchObject({ outcome: "denied" });
          expect(events[0]!.target?.replace(/\/$/, "")).toBe(`${e.method} ${e.path.replace(/\?.*$/, "")}`);
        });
      }
    });
  }

  it("matches the permission table in the shared package", () => {
    for (const [perm, roles] of Object.entries(PERMISSIONS)) {
      for (const role of ROLES) expect(can(role, perm as Permission), `${role} ${perm}`).toBe((roles as readonly string[]).includes(role));
    }
  });
});
