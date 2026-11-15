import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../src/app";
import { appendAudit, verifyAuditChain } from "../src/audit";
import { makeTestDb, type TestDb } from "./helpers";

let t: TestDb;
let app: Express;

beforeAll(async () => {
  t = await makeTestDb();
  app = createApp(t.db, t.redis);
});
afterAll(async () => {
  await t.close();
});

describe("server", () => {
  it("health endpoint works and hides framework header", async () => {
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok", database: true, cache: true });
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });

  it("T-final: unknown route returns a generic stable error", async () => {
    const res = await request(app).get("/nope");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
    expect(JSON.stringify(res.body)).not.toMatch(/at .*\.ts/);
  });

  it("T-final: oversized body is rejected with 413", async () => {
    const res = await request(app).post("/api/anything").send({ blob: "x".repeat(300_000) });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("T-final: malformed JSON is rejected safely", async () => {
    const res = await request(app).post("/api/anything").set("Content-Type", "application/json").send("{bad");
    expect(res.status).toBe(400);
  });

  it("audit log is hash-chained, redacts secrets and is append-only", async () => {
    await appendAudit(t.db, { actorId: "u1", action: "login", outcome: "success", details: { password: "hunter2", ip: "127.0.0.1" } });
    await appendAudit(t.db, { actorId: "u1", action: "export", outcome: "success" });
    const { rows } = await t.db.query<{ details: string }>("SELECT details FROM audit_events WHERE action = $1", ["login"]);
    expect(rows[0]?.details).not.toContain("hunter2");
    expect(await verifyAuditChain(t.db)).toBeNull();
    await expect(t.db.query("DELETE FROM audit_events")).rejects.toThrow(/append-only/);
    await expect(t.db.query("UPDATE audit_events SET outcome = 'x'")).rejects.toThrow(/append-only/);
    await expect(t.db.query("TRUNCATE audit_events")).rejects.toThrow(/append-only/);
  });

  it("audit chain stays valid under concurrent appends", async () => {
    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        appendAudit(t.db, { actorId: `u${i}`, action: "submission", outcome: "success" }),
      ),
    );
    expect(await verifyAuditChain(t.db)).toBeNull();
  });
});
