import request from "supertest";
import type { Express } from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import missingBoundary from "../../../fixtures/missing-boundary.json";
import { auditSince, lastAuditId, makeApp, makeClient, type Client } from "./apiHelpers";
import { makeTestDb, type TestDb } from "./helpers";

let t: TestDb;
let app: Express;
let admin: Client;
let admin2: Client;
let ann: Client;
let viewer: Client;

const DEFAULTS = { medium: 6, high: 12, critical: 20 };

beforeAll(async () => {
  t = await makeTestDb();
  app = makeApp(t);
  admin = await makeClient(app, t, "boss", "admin");
  admin2 = await makeClient(app, t, "boss2", "admin");
  ann = await makeClient(app, t, "ann", "analyst");
  viewer = await makeClient(app, t, "view", "viewer");
});
afterAll(async () => {
  await t.close();
});

const reset = async () => {
  await t.db.query("UPDATE config SET value = $1::jsonb WHERE key = 'risk.thresholds'", [JSON.stringify(DEFAULTS)]);
  await t.db.query("UPDATE config SET value = '[]'::jsonb WHERE key = 'rules.disabled'");
};

describe("reading settings", () => {
  it("shows the defaults to every signed-in role", async () => {
    for (const client of [admin, ann, viewer]) {
      const res = await client.get("/api/config");
      expect(res.status).toBe(200);
      expect(res.body.thresholds).toEqual(DEFAULTS);
      expect(res.body.disabledRules).toEqual([]);
    }
    expect((await request(app).get("/api/config")).status).toBe(401);
  });
});

describe("thresholds", () => {
  it("lets an administrator change them, and everyone then sees the new values", async () => {
    const res = await admin.put("/api/config/risk-thresholds", { medium: 5, high: 10, critical: 15 });
    expect(res.status).toBe(200);
    expect(res.body.changed).toBe(true);
    expect(res.body.thresholds).toEqual({ medium: 5, high: 10, critical: 15 });
    expect(res.body.updated.thresholds.updatedBy).toBe("boss");
    expect((await viewer.get("/api/config")).body.thresholds).toEqual({ medium: 5, high: 10, critical: 15 });
    await reset();
  });

  it("is refused for analysts and viewers, and the attempt is logged", async () => {
    const before = await lastAuditId(t);
    for (const client of [ann, viewer]) {
      expect((await client.put("/api/config/risk-thresholds", { medium: 1, high: 2, critical: 3 })).status).toBe(403);
    }
    expect((await request(app).put("/api/config/risk-thresholds").send(DEFAULTS)).status).toBe(401);
    expect((await request(app).put("/api/config/risk-thresholds").set("Cookie", admin.cookie).send(DEFAULTS)).status).toBe(403); // no CSRF token
    expect((await viewer.get("/api/config")).body.thresholds).toEqual(DEFAULTS);
    const events = await auditSince(t, before);
    expect(events.filter((e) => e.action === "access_denied").length).toBeGreaterThanOrEqual(3);
    expect(events.some((e) => e.action === "config_change")).toBe(false);
  });

  it("validates the values", async () => {
    const bad = [
      {},
      { medium: 6, high: 12 },
      { medium: 12, high: 12, critical: 20 },
      { medium: 20, high: 12, critical: 6 },
      { medium: 0, high: 12, critical: 20 },
      { medium: 6, high: 12, critical: 26 },
      { medium: 6.5, high: 12, critical: 20 },
      { medium: "6", high: 12, critical: 20 },
      { medium: 6, high: 12, critical: 20, extra: 1 },
      { medium: null, high: 12, critical: 20 },
    ];
    for (const body of bad) {
      const res = await admin.put("/api/config/risk-thresholds", body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_FAILED");
    }
    expect((await viewer.get("/api/config")).body.thresholds).toEqual(DEFAULTS);
  });

  it("records the old and new value in the audit log", async () => {
    const before = await lastAuditId(t);
    await admin.put("/api/config/risk-thresholds", { medium: 4, high: 8, critical: 16 });
    const events = await auditSince(t, before);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ action: "config_change", outcome: "success", target: "config:risk.thresholds" });
    expect(events[0]?.actor_id).not.toBeNull();
    const details = JSON.parse(events[0]?.details ?? "{}");
    expect(JSON.parse(details.from)).toEqual(DEFAULTS);
    expect(JSON.parse(details.to)).toEqual({ medium: 4, high: 8, critical: 16 });
    expect(details.to).toBe('{"critical":16,"high":8,"medium":4}'); // canonical, sorted form
    await reset();
  });

  it("writing the same value again changes and logs nothing", async () => {
    const before = await lastAuditId(t);
    const res = await admin.put("/api/config/risk-thresholds", DEFAULTS);
    expect(res.status).toBe(200);
    expect(res.body.changed).toBe(false);
    expect(await auditSince(t, before)).toHaveLength(0);
  });

  it("applies concurrent updates one after the other, each logging what it replaced", async () => {
    const before = await lastAuditId(t);
    const a = { medium: 3, high: 6, critical: 9 };
    const b = { medium: 7, high: 14, critical: 21 };
    const results = await Promise.all([admin.put("/api/config/risk-thresholds", a), admin2.put("/api/config/risk-thresholds", b)]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);

    const events = (await auditSince(t, before)).map((e) => JSON.parse(e.details));
    expect(events).toHaveLength(2);
    const startedFromDefaults = (e: { from: string }) => JSON.parse(e.from).medium === DEFAULTS.medium;
    const [first, second] = startedFromDefaults(events[0]) ? [events[0], events[1]] : [events[1], events[0]];
    expect(JSON.parse(first.from)).toEqual(DEFAULTS); // one started from the defaults ...
    expect(second.from).toBe(first.to); // ... and the other replaced exactly what the first one wrote
    expect((await viewer.get("/api/config")).body.thresholds).toEqual(JSON.parse(second.to));
    await reset();
  });
});

describe("disabled rules", () => {
  it("stores a sorted, de-duplicated list", async () => {
    const res = await admin.put("/api/config/disabled-rules", { rules: ["STRIDE-T-001", "STRIDE-ID-001", "STRIDE-T-001"] });
    expect(res.status).toBe(200);
    expect(res.body.disabledRules).toEqual(["STRIDE-ID-001", "STRIDE-T-001"]);
    await reset();
  });

  it("validates the list", async () => {
    for (const body of [{}, { rules: "STRIDE-ID-001" }, { rules: [1] }, { rules: ["has space"] }, { rules: ["x"] }, { rules: ["a'; DROP TABLE config;--"] }, { rules: ["STRIDE-ID-001"], extra: true }, { rules: Array.from({ length: 101 }, (_, i) => `RULE-${i}00`) }]) {
      expect((await admin.put("/api/config/disabled-rules", body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await ann.put("/api/config/disabled-rules", { rules: ["STRIDE-ID-001"] })).status).toBe(403);
    expect((await viewer.get("/api/config")).body.disabledRules).toEqual([]);
  });

  it("is audited with the previous and new list", async () => {
    const before = await lastAuditId(t);
    await admin.put("/api/config/disabled-rules", { rules: ["STRIDE-S-001"] });
    const events = await auditSince(t, before);
    expect(events).toHaveLength(1);
    const details = JSON.parse(events[0]?.details ?? "{}");
    expect(details.key).toBe("rules.disabled");
    expect(JSON.parse(details.from)).toEqual([]);
    expect(JSON.parse(details.to)).toEqual(["STRIDE-S-001"]);
    await reset();
  });
});

describe("the change shows up in results, and both are traceable", () => {
  it("repeating an analysis after a threshold change gives a new result while the old run is untouched", async () => {
    const id = (await ann.post("/api/models", { name: "Traceable", body: missingBoundary })).body.id as string;
    const first = (await ann.post(`/api/models/${id}/analysis`, {})).body;

    const before = await lastAuditId(t);
    expect((await admin.put("/api/config/risk-thresholds", { medium: 2, high: 3, critical: 4 })).status).toBe(200);
    const second = (await ann.post(`/api/models/${id}/analysis`, {})).body;

    expect(first.thresholds).toEqual(DEFAULTS);
    expect(second.thresholds).toEqual({ medium: 2, high: 3, critical: 4 });
    expect(second.summary.bySeverity.critical).toBeGreaterThan(first.summary.bySeverity.critical);
    expect(second.inputHash).toBe(first.inputHash); // same model: only the configuration differs

    // The audit log names the administrator and the change; the run records the thresholds it used.
    const events = await auditSince(t, before);
    expect(events.map((e) => e.action)).toEqual(["config_change", "analysis_run"]);
    expect((await viewer.get(`/api/analyses/${first.id}`)).body.thresholds).toEqual(DEFAULTS);
    await reset();
  });

  it("disabling a rule removes its findings from the next run only", async () => {
    const id = (await ann.post("/api/models", { name: "Rule off", body: missingBoundary })).body.id as string;
    const first = (await ann.post(`/api/models/${id}/analysis`, {})).body;
    await admin.put("/api/config/disabled-rules", { rules: ["STRIDE-ID-001"] });
    const second = (await ann.post(`/api/models/${id}/analysis`, {})).body;
    expect(second.disabledRules).toEqual(["STRIDE-ID-001"]);
    expect(second.summary.threats).toBeLessThan(first.summary.threats);
    await admin.put("/api/config/disabled-rules", { rules: [] });
    expect((await ann.post(`/api/models/${id}/analysis`, {})).body.summary.threats).toBe(first.summary.threats);
  });
});
