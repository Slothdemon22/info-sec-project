import request from "supertest";
import type { Express } from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PASSWORD, makeApp, makeClient, type Client } from "./apiHelpers";
import { makeTestDb, type TestDb } from "./helpers";

let t: TestDb;
let app: Express;
let admin: Client;
let ann: Client;
let viewer: Client;

beforeAll(async () => {
  t = await makeTestDb();
  app = makeApp(t);
  admin = await makeClient(app, t, "boss", "admin");
  ann = await makeClient(app, t, "ann", "analyst");
  viewer = await makeClient(app, t, "view", "viewer");
  // Generate a spread of events: model changes, denials and a failed login.
  for (let i = 0; i < 5; i++) await ann.post("/api/models", { name: `m${i}` });
  await viewer.post("/api/models", { name: "denied" });
  await request(app).post("/api/auth/login").send({ username: "ann", password: "wrong-password-1" });
});
afterAll(async () => {
  await t.close();
});

describe("reading the audit log", () => {
  it("is for administrators only", async () => {
    expect((await ann.get("/api/audit")).status).toBe(403);
    expect((await viewer.get("/api/audit")).status).toBe(403);
    expect((await request(app).get("/api/audit")).status).toBe(401);
    expect((await ann.get("/api/audit/verify")).status).toBe(403);
    expect((await request(app).get("/api/audit/verify")).status).toBe(401);
    expect((await admin.get("/api/audit")).status).toBe(200);
  });

  it("lists newest first with the actor's username and parsed details", async () => {
    const res = await admin.get("/api/audit?limit=200");
    const events = res.body.events as Array<{ id: number; actor: string | null; action: string; details: Record<string, unknown>; hash: string }>;
    expect(events.length).toBeGreaterThan(8);
    expect(events.map((e) => e.id)).toEqual([...events.map((e) => e.id)].sort((a, b) => b - a));
    const created = events.find((e) => e.action === "model_change");
    expect(created).toMatchObject({ actor: "ann", details: { op: "create" } });
    expect(created?.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("never exposes secrets, hashes of passwords or user ids", async () => {
    const text = JSON.stringify((await admin.get("/api/audit?limit=200")).body);
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toContain("wrong-password-1");
    expect(text).not.toMatch(/argon2/i);
    const users = await t.db.query<{ id: string }>("SELECT id FROM users");
    for (const u of users.rows) expect(text).not.toContain(u.id);
  });

  it("pages backwards with a cursor and covers every event exactly once", async () => {
    const all = (await admin.get("/api/audit?limit=200")).body.events.map((e: { id: number }) => e.id) as number[];
    const seen: number[] = [];
    let before: number | null = null;
    for (let guard = 0; guard < 50; guard++) {
      const page: { body: { events: Array<{ id: number }>; nextBefore: number | null } } = await admin.get(`/api/audit?limit=4${before ? `&before=${before}` : ""}`);
      seen.push(...page.body.events.map((e) => e.id));
      before = page.body.nextBefore;
      if (before === null) break;
    }
    expect(seen).toEqual(all);
    expect(new Set(seen).size).toBe(seen.length);
  });

  it("filters by action, outcome and actor", async () => {
    const denied = (await admin.get("/api/audit?outcome=denied&limit=200")).body.events as Array<{ outcome: string }>;
    expect(denied.length).toBeGreaterThanOrEqual(2);
    expect(denied.every((e) => e.outcome === "denied")).toBe(true);

    const changes = (await admin.get("/api/audit?action=model_change&limit=200")).body.events as Array<{ action: string; actor: string }>;
    expect(changes.length).toBe(5);
    expect(changes.every((e) => e.action === "model_change" && e.actor === "ann")).toBe(true);

    const byActor = (await admin.get("/api/audit?actor=ANN&limit=200")).body.events as Array<{ actor: string }>;
    expect(byActor.length).toBeGreaterThan(0);
    expect(byActor.every((e) => e.actor === "ann")).toBe(true);
    expect((await admin.get("/api/audit?actor=nobody-here")).body.events).toEqual([]);
  });

  it("validates its parameters", async () => {
    for (const q of ["limit=0", "limit=201", "limit=abc", "before=0", "before=x", "action=bogus", "outcome=maybe", "actor=a%27%3BDROP", "actor="]) {
      expect((await admin.get(`/api/audit?${q}`)).status, q).toBe(400);
    }
  });
});

describe("verifying the chain", () => {
  it("reports an intact chain and records that the check happened", async () => {
    const res = await admin.get("/api/audit/verify");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ intact: true, brokenAt: null });
    expect(res.body.events).toBeGreaterThan(8);
    const events = (await admin.get("/api/audit?action=admin_action")).body.events as Array<{ details: Record<string, unknown>; actor: string }>;
    expect(events[0]).toMatchObject({ actor: "boss", details: { action: "audit_verify", intact: true } });
  });

  it("detects an edited event and names the first broken one", async () => {
    const fresh = await makeTestDb();
    try {
      const freshApp = makeApp(fresh);
      const boss = await makeClient(freshApp, fresh, "boss", "admin");
      for (let i = 0; i < 4; i++) await boss.post("/api/users", { username: `person${i}`, password: PASSWORD, role: "viewer" });
      expect((await boss.get("/api/audit/verify")).body.intact).toBe(true);

      // Tampering needs the database triggers switched off, which is exactly what an attacker with
      // database access could do. The chain must still reveal it.
      const target = await fresh.db.query<{ id: number }>("SELECT id FROM audit_events WHERE action = 'user_change' ORDER BY id LIMIT 1 OFFSET 1");
      const id = target.rows[0]?.id as number;
      await fresh.db.query("ALTER TABLE audit_events DISABLE TRIGGER audit_no_mod");
      await fresh.db.query("UPDATE audit_events SET outcome = 'failure' WHERE id = $1", [id]);
      await fresh.db.query("ALTER TABLE audit_events ENABLE TRIGGER audit_no_mod");

      const res = await boss.get("/api/audit/verify");
      expect(res.body).toMatchObject({ intact: false, brokenAt: id });
    } finally {
      await fresh.close();
    }
  });

  it("detects a deleted event", async () => {
    const fresh = await makeTestDb();
    try {
      const freshApp = makeApp(fresh);
      const boss = await makeClient(freshApp, fresh, "boss", "admin");
      for (let i = 0; i < 4; i++) await boss.post("/api/users", { username: `person${i}`, password: PASSWORD, role: "viewer" });

      const target = await fresh.db.query<{ id: number }>("SELECT id FROM audit_events WHERE action = 'user_change' ORDER BY id LIMIT 1 OFFSET 1");
      const id = target.rows[0]?.id as number;
      await fresh.db.query("ALTER TABLE audit_events DISABLE TRIGGER audit_no_mod");
      await fresh.db.query("DELETE FROM audit_events WHERE id = $1", [id]);
      await fresh.db.query("ALTER TABLE audit_events ENABLE TRIGGER audit_no_mod");

      const res = await boss.get("/api/audit/verify");
      expect(res.body.intact).toBe(false);
      expect(res.body.brokenAt).toBeGreaterThan(id); // the event after the gap no longer links to its predecessor
    } finally {
      await fresh.close();
    }
  });
});
