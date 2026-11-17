import cookieParser from "cookie-parser";
import express, { type Express } from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PERMISSIONS, ROLES, can, type Permission, type Role } from "@policytwin/shared";
import { verifyAuditChain } from "../src/audit";
import { requirePermission } from "../src/auth";
import { csrfProtection } from "../src/csrf";
import { createAuthDeps } from "../src/deps";
import { authRouter } from "../src/routes/auth";
import { createUser } from "../src/users";
import { makeTestDb, type TestDb } from "./helpers";

const PASSWORD = "violet-harbor-lantern-42";
const PERMS = Object.keys(PERMISSIONS) as Permission[];
const probe = (p: Permission) => `/probe/${p.replace(":", "-")}`;

let t: TestDb;
let app: Express;
const sessions = {} as Record<Role, { cookie: string; csrf: string }>;

async function lastAuditId(): Promise<number> {
  const { rows } = await t.db.query<{ id: number | null }>("SELECT max(id) AS id FROM audit_events");
  return rows[0]?.id ?? 0;
}

async function signIn(username: string) {
  const res = await request(app).post("/api/auth/login").send({ username, password: PASSWORD });
  const raw = res.headers["set-cookie"];
  const cookie = (Array.isArray(raw) ? raw[0] : "")?.split(";")[0] ?? "";
  return { cookie, csrf: String(res.body.csrfToken) };
}

beforeAll(async () => {
  t = await makeTestDb();
  const deps = createAuthDeps(t.db, t.redis, {
    cookieSecure: false,
    redisPrefix: `${t.prefix}-authz-`,
    loginIpLimit: 10_000,
    loginUserLimit: 100,
  });
  // A small app that protects one probe route per permission, using the real middleware.
  app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use((req, _res, next) => {
    (req as unknown as { id: string }).id = "test-request";
    next();
  });
  app.use(csrfProtection(deps));
  app.use("/api/auth", authRouter(deps));
  for (const perm of PERMS) {
    app.get(probe(perm), ...requirePermission(deps, perm), (_req, res) => {
      res.json({ ok: true });
    });
  }
  app.post("/probe-write", ...requirePermission(deps, "config:write"), (_req, res) => {
    res.json({ changed: true });
  });

  for (const role of ROLES) {
    await createUser(t.db, { username: `user-${role}`, password: PASSWORD, role });
    sessions[role] = await signIn(`user-${role}`);
  }
});
afterAll(async () => {
  await t.close();
});

describe("permission matrix", () => {
  it("allows a request exactly when the role holds the permission", async () => {
    for (const role of ROLES) {
      for (const perm of PERMS) {
        const res = await request(app).get(probe(perm)).set("Cookie", sessions[role].cookie);
        expect(res.status, `${role} -> ${perm}`).toBe(can(role, perm) ? 200 : 403);
      }
    }
  });

  it("matches the policy the project promises", async () => {
    const status = async (role: Role, perm: Permission) =>
      (await request(app).get(probe(perm)).set("Cookie", sessions[role].cookie)).status;
    // Viewers can only read.
    expect(await status("viewer", "model:read")).toBe(200);
    expect(await status("viewer", "model:write")).toBe(403);
    expect(await status("viewer", "analysis:run")).toBe(403);
    expect(await status("viewer", "report:export")).toBe(403);
    // Analysts work with models but cannot administer.
    expect(await status("analyst", "model:write")).toBe(200);
    expect(await status("analyst", "review:submit")).toBe(200);
    expect(await status("analyst", "review:decide")).toBe(403);
    expect(await status("analyst", "config:write")).toBe(403);
    expect(await status("analyst", "audit:read")).toBe(403);
    expect(await status("analyst", "user:manage")).toBe(403);
    // Admins decide reviews and administer.
    expect(await status("admin", "review:decide")).toBe(200);
    expect(await status("admin", "config:write")).toBe(200);
    expect(await status("admin", "audit:read")).toBe(200);
    expect(await status("admin", "user:manage")).toBe(200);
  });

  it("returns 401 for every protected route when not signed in, and logs nothing", async () => {
    const before = await lastAuditId();
    for (const perm of PERMS) {
      const res = await request(app).get(probe(perm));
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe("UNAUTHENTICATED");
    }
    expect(await lastAuditId()).toBe(before);
  });
});

describe("denial", () => {
  it("is generic and never reveals permission names or roles", async () => {
    const a = await request(app).get(probe("config:write")).set("Cookie", sessions.viewer.cookie);
    const b = await request(app).get(probe("audit:read")).set("Cookie", sessions.analyst.cookie);
    for (const res of [a, b]) {
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("FORBIDDEN");
      expect(res.body.error.message).toBe("Access denied.");
      const text = JSON.stringify(res.body);
      expect(text).not.toMatch(/config|audit|viewer|analyst|admin|permission/i);
    }
    expect(a.body.error.message).toBe(b.body.error.message);
  });

  it("writes an access_denied audit event naming the user, route and permission", async () => {
    const before = await lastAuditId();
    await request(app).get(probe("user:manage")).set("Cookie", sessions.viewer.cookie);
    const { rows } = await t.db.query<{ actor_id: string; action: string; target: string; outcome: string; details: string }>(
      "SELECT actor_id, action, target, outcome, details FROM audit_events WHERE id > $1",
      [before],
    );
    expect(rows).toHaveLength(1);
    const event = rows[0];
    expect(event?.action).toBe("access_denied");
    expect(event?.outcome).toBe("denied");
    expect(event?.target).toBe("GET /probe/user-manage");
    expect(event?.actor_id).not.toBeNull();
    expect(event?.details).toContain("user:manage");
    expect(event?.details).toContain("viewer");
  });

  it("does not log requests that are allowed", async () => {
    const before = await lastAuditId();
    await request(app).get(probe("model:read")).set("Cookie", sessions.viewer.cookie);
    expect(await lastAuditId()).toBe(before);
  });

  it("keeps query strings out of the audit log", async () => {
    const before = await lastAuditId();
    await request(app).get(`${probe("config:write")}?secret=hunter2`).set("Cookie", sessions.viewer.cookie);
    const { rows } = await t.db.query<{ target: string; details: string }>(
      "SELECT target, details FROM audit_events WHERE id > $1",
      [before],
    );
    expect(JSON.stringify(rows)).not.toContain("hunter2");
  });

  it("applies to state-changing routes too, after the CSRF check", async () => {
    const { analyst, admin } = sessions;
    const denied = await request(app).post("/probe-write").set("Cookie", analyst.cookie).set("X-CSRF-Token", analyst.csrf);
    expect(denied.status).toBe(403);
    const allowed = await request(app).post("/probe-write").set("Cookie", admin.cookie).set("X-CSRF-Token", admin.csrf);
    expect(allowed.status).toBe(200);
    const noToken = await request(app).post("/probe-write").set("Cookie", admin.cookie);
    expect(noToken.status).toBe(403);
  });

  it("keeps the audit chain intact", async () => {
    expect(await verifyAuditChain(t.db)).toBeNull();
  });
});

describe("role changes", () => {
  it("take effect on the next request without signing in again", async () => {
    await createUser(t.db, { username: "promoted", password: PASSWORD, role: "viewer" });
    const s = await signIn("promoted");
    expect((await request(app).get(probe("model:write")).set("Cookie", s.cookie)).status).toBe(403);
    await t.db.query("UPDATE users SET role = 'analyst' WHERE username = 'promoted'");
    expect((await request(app).get(probe("model:write")).set("Cookie", s.cookie)).status).toBe(200);
    await t.db.query("UPDATE users SET role = 'viewer' WHERE username = 'promoted'");
    expect((await request(app).get(probe("model:write")).set("Cookie", s.cookie)).status).toBe(403);
  });

  it("stop working for a disabled user", async () => {
    await createUser(t.db, { username: "leaver", password: PASSWORD, role: "admin" });
    const s = await signIn("leaver");
    expect((await request(app).get(probe("config:write")).set("Cookie", s.cookie)).status).toBe(200);
    await t.db.query("UPDATE users SET disabled = TRUE WHERE username = 'leaver'");
    expect((await request(app).get(probe("config:write")).set("Cookie", s.cookie)).status).toBe(401);
  });
});

describe("GET /api/auth/permissions", () => {
  it("lists exactly the permissions of the signed-in role", async () => {
    for (const role of ROLES) {
      const res = await request(app).get("/api/auth/permissions").set("Cookie", sessions[role].cookie);
      expect(res.status).toBe(200);
      expect(res.body.role).toBe(role);
      expect([...res.body.permissions].sort()).toEqual(PERMS.filter((p) => can(role, p)).sort());
    }
  });

  it("requires a session", async () => {
    expect((await request(app).get("/api/auth/permissions")).status).toBe(401);
  });
});
