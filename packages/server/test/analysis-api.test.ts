import { RULESET_VERSION } from "@policytwin/engine";
import request from "supertest";
import type { Express } from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import good from "../../../fixtures/good-architecture.json";
import missingBoundary from "../../../fixtures/missing-boundary.json";
import conflicting from "../../../fixtures/conflicting-controls.json";
import { canonicalJson, hashOf } from "../src/canonical";
import { auditSince, lastAuditId, makeApp, makeClient, type Client } from "./apiHelpers";
import { makeTestDb, type TestDb } from "./helpers";

let t: TestDb;
let app: Express;
let ann: Client;
let admin: Client;
let viewer: Client;

beforeAll(async () => {
  t = await makeTestDb();
  app = makeApp(t);
  admin = await makeClient(app, t, "boss", "admin");
  ann = await makeClient(app, t, "ann", "analyst");
  viewer = await makeClient(app, t, "view", "viewer");
});
afterAll(async () => {
  await t.close();
});

async function newModel(body: unknown, name = "Model"): Promise<string> {
  const res = await ann.post("/api/models", { name, body });
  return res.body.id as string;
}
const setConfig = (key: string, value: unknown) =>
  t.db.query("UPDATE config SET value = $2::jsonb WHERE key = $1", [key, JSON.stringify(value)]);

describe("canonical hashing", () => {
  it("ignores key order and distinguishes real differences", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3, { z: 1, y: 2 }] } })).toBe('{"a":{"c":[3,{"y":2,"z":1}],"d":2},"b":1}');
    expect(hashOf({ a: 1, b: 2 })).toBe(hashOf({ b: 2, a: 1 }));
    expect(hashOf({ a: 1 })).not.toBe(hashOf({ a: 2 }));
    expect(hashOf([1, 2])).not.toBe(hashOf([2, 1]));
    expect(hashOf({ a: undefined, b: 1 })).toBe(hashOf({ b: 1 }));
  });
});

describe("running an analysis", () => {
  it("finds nothing critical in the well-formed architecture", async () => {
    const id = await newModel(good, "good");
    const res = await ann.post(`/api/models/${id}/analysis`, {});
    expect(res.status).toBe(201);
    expect(res.body.summary).toMatchObject({ threats: 0, issues: 0, conflicts: 0, maxScore: 0 });
    expect(res.body.summary.bySeverity.critical).toBe(0);
  });

  it("explains each finding in the seeded adverse architecture", async () => {
    const id = await newModel(missingBoundary, "adverse");
    const res = await ann.post(`/api/models/${id}/analysis`);
    expect(res.status).toBe(201);
    const run = res.body;
    expect(run.threats.length).toBeGreaterThan(0);
    for (const th of run.threats) {
      expect(th.evidence.ruleId).toMatch(/^STRIDE-/);
      expect(th.evidence.ruleVersion).toBeTruthy();
      expect(th.evidence.reason.length).toBeGreaterThan(5);
    }
    expect(run.scores).toHaveLength(run.threats.length);
    expect(run.summary.bySeverity.critical).toBeGreaterThan(0);
    expect(run.issues.map((i: { code: string }) => i.code)).toContain("NO_TRUST_BOUNDARY");
  });

  it("detects conflicting controls and names the component", async () => {
    const id = await newModel(conflicting, "conflicts");
    const res = await ann.post(`/api/models/${id}/analysis`, {});
    expect(res.body.summary.conflicts).toBe(2);
    expect(res.body.conflicts[0]).toMatchObject({ componentId: "api", controlA: "allow-all", controlB: "deny-all" });
  });

  it("stores what is needed to reproduce the decision", async () => {
    const id = await newModel(missingBoundary, "evidence");
    const run = (await ann.post(`/api/models/${id}/analysis`, {})).body;
    expect(run.rulesetVersion).toBe(RULESET_VERSION);
    expect(run.thresholds).toEqual({ medium: 6, high: 12, critical: 20 });
    expect(run.disabledRules).toEqual([]);
    expect(run.inputHash).toMatch(/^[0-9a-f]{64}$/);
    expect(run.durationMs).toBeGreaterThanOrEqual(0);
    expect(run).toMatchObject({ modelId: id, version: 1, runBy: "ann" });
    expect(run.scores[0]).not.toHaveProperty("thresholds");
  });

  it("is deterministic: the same input gives the same result and hash", async () => {
    const id = await newModel(missingBoundary, "determinism");
    const a = (await ann.post(`/api/models/${id}/analysis`, {})).body;
    const b = (await ann.post(`/api/models/${id}/analysis`, {})).body;
    expect(a.id).not.toBe(b.id);
    expect(b.inputHash).toBe(a.inputHash);
    expect(b.threats).toEqual(a.threats);
    expect(b.scores).toEqual(a.scores);
    expect(b.summary).toEqual(a.summary);
  });

  it("runs a chosen version and rejects unknown ones", async () => {
    const id = await newModel(good, "versions");
    expect((await ann.post(`/api/models/${id}/analysis`, { version: 1 })).status).toBe(201);
    expect((await ann.post(`/api/models/${id}/analysis`, { version: 2 })).status).toBe(404);
    expect((await ann.post(`/api/models/${id}/analysis`, { version: "x" })).status).toBe(400);
    expect((await ann.post(`/api/models/${id}/analysis`, { version: 0 })).status).toBe(400);
    expect((await ann.post(`/api/models/00000000-0000-4000-8000-000000000000/analysis`, {})).status).toBe(404);
    expect((await ann.post(`/api/models/not-an-id/analysis`, {})).status).toBe(404);
  });
});

describe("thresholds and rules are configuration, and each run keeps its own", () => {
  it("a changed threshold changes new results but never old ones", async () => {
    const id = await newModel(missingBoundary, "thresholds");
    const before = (await ann.post(`/api/models/${id}/analysis`, {})).body;
    await setConfig("risk.thresholds", { medium: 2, high: 3, critical: 4 });
    try {
      const after = (await ann.post(`/api/models/${id}/analysis`, {})).body;
      expect(after.thresholds).toEqual({ medium: 2, high: 3, critical: 4 });
      expect(after.summary.bySeverity.critical).toBeGreaterThan(before.summary.bySeverity.critical);
      expect(after.threats).toEqual(before.threats); // the threats are the same, only the severity changed

      const reread = (await ann.get(`/api/analyses/${before.id}`)).body;
      expect(reread.thresholds).toEqual({ medium: 6, high: 12, critical: 20 });
      expect(reread.summary).toEqual(before.summary);
    } finally {
      await setConfig("risk.thresholds", { medium: 6, high: 12, critical: 20 });
    }
  });

  it("disabled rules produce no threats and are recorded on the run", async () => {
    const id = await newModel(missingBoundary, "rules");
    const base = (await ann.post(`/api/models/${id}/analysis`, {})).body;
    await setConfig("rules.disabled", ["STRIDE-ID-001"]);
    try {
      const run = (await ann.post(`/api/models/${id}/analysis`, {})).body;
      expect(run.disabledRules).toEqual(["STRIDE-ID-001"]);
      expect(run.threats.some((x: { evidence: { ruleId: string } }) => x.evidence.ruleId === "STRIDE-ID-001")).toBe(false);
      expect(run.summary.threats).toBeLessThan(base.summary.threats);
    } finally {
      await setConfig("rules.disabled", []);
    }
  });

  it("falls back to safe defaults when stored configuration is invalid", async () => {
    const id = await newModel(missingBoundary, "bad config");
    await setConfig("risk.thresholds", { medium: 20, high: 10, critical: 5 });
    await setConfig("rules.disabled", "not-a-list");
    try {
      const run = (await ann.post(`/api/models/${id}/analysis`, {})).body;
      expect(run.thresholds).toEqual({ medium: 6, high: 12, critical: 20 });
      expect(run.disabledRules).toEqual([]);
    } finally {
      await setConfig("risk.thresholds", { medium: 6, high: 12, critical: 20 });
      await setConfig("rules.disabled", []);
    }
  });
});

describe("reading results", () => {
  it("lists runs newest first, filters by version and pages", async () => {
    const id = await newModel(missingBoundary, "listing");
    const first = (await ann.post(`/api/models/${id}/analysis`, {})).body;
    const second = (await ann.post(`/api/models/${id}/analysis`, {})).body;
    const list = await viewer.get(`/api/models/${id}/analyses`);
    expect(list.status).toBe(200);
    expect(list.body.analyses.map((a: { id: string }) => a.id)).toEqual([second.id, first.id]);
    expect(list.body.analyses[0]).not.toHaveProperty("threats");
    expect((await viewer.get(`/api/models/${id}/analyses?limit=1`)).body.analyses).toHaveLength(1);
    expect((await viewer.get(`/api/models/${id}/analyses?version=2`)).body.analyses).toHaveLength(0);
    expect((await viewer.get(`/api/models/${id}/analyses?limit=0`)).status).toBe(400);
    expect((await viewer.get(`/api/models/00000000-0000-4000-8000-000000000000/analyses`)).status).toBe(404);
  });

  it("returns a full run and 404 for unknown or malformed ids", async () => {
    const id = await newModel(missingBoundary, "detail");
    const run = (await ann.post(`/api/models/${id}/analysis`, {})).body;
    const detail = await viewer.get(`/api/analyses/${run.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.threats).toEqual(run.threats);
    for (const bad of ["00000000-0000-4000-8000-000000000000", "nope", "1;DROP"]) {
      expect((await viewer.get(`/api/analyses/${encodeURIComponent(bad)}`)).status).toBe(404);
    }
  });

  it("confirms a run is reproducible, and says so when the model changed", async () => {
    const id = await newModel(missingBoundary, "repro");
    const run = (await ann.post(`/api/models/${id}/analysis`, {})).body;
    expect((await viewer.get(`/api/analyses/${run.id}/reproduce`)).body).toEqual({ reproducible: true, reason: "Identical result." });

    await ann.put(`/api/models/${id}/body`, { body: good });
    const changed = await viewer.get(`/api/analyses/${run.id}/reproduce`);
    expect(changed.body).toEqual({ reproducible: false, reason: "The model changed after this run." });
  });

  it("reproduces a run even after the live thresholds were changed", async () => {
    const id = await newModel(missingBoundary, "repro-thresholds");
    const run = (await ann.post(`/api/models/${id}/analysis`, {})).body;
    await setConfig("risk.thresholds", { medium: 2, high: 3, critical: 4 });
    try {
      expect((await viewer.get(`/api/analyses/${run.id}/reproduce`)).body.reproducible).toBe(true);
    } finally {
      await setConfig("risk.thresholds", { medium: 6, high: 12, critical: 20 });
    }
  });
});

describe("access and audit", () => {
  it("only roles with analysis:run can start a run, but anyone signed in can read", async () => {
    const id = await newModel(good, "perm");
    expect((await viewer.post(`/api/models/${id}/analysis`, {})).status).toBe(403);
    expect((await admin.post(`/api/models/${id}/analysis`, {})).status).toBe(201);
    expect((await request(app).post(`/api/models/${id}/analysis`).send({})).status).toBe(401);
    expect((await request(app).post(`/api/models/${id}/analysis`).set("Cookie", ann.cookie).send({})).status).toBe(403);
    expect((await request(app).get(`/api/models/${id}/analyses`)).status).toBe(401);
  });

  it("records each run with counts but no model content", async () => {
    const id = await newModel(missingBoundary, "audited-analysis-name");
    const before = await lastAuditId(t);
    const run = (await ann.post(`/api/models/${id}/analysis`, {})).body;
    const events = await auditSince(t, before);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ action: "analysis_run", outcome: "success", target: `model:${id}` });
    const details = JSON.parse(events[0]?.details ?? "{}");
    expect(details).toMatchObject({ runId: run.id, version: 1, threats: run.summary.threats });
    expect(events[0]?.details).not.toContain("Customer DB");
  });
});
