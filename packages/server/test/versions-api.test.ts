import request from "supertest";
import type { Express } from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import good from "../../../fixtures/good-architecture.json";
import missingBoundary from "../../../fixtures/missing-boundary.json";
import { auditSince, lastAuditId, makeApp, makeClient, type Client } from "./apiHelpers";
import { makeTestDb, type TestDb } from "./helpers";

let t: TestDb;
let app: Express;
let ann: Client;
let bob: Client;
let admin: Client;
let viewer: Client;

beforeAll(async () => {
  t = await makeTestDb();
  app = makeApp(t);
  admin = await makeClient(app, t, "boss", "admin");
  ann = await makeClient(app, t, "ann", "analyst");
  bob = await makeClient(app, t, "bob", "analyst");
  viewer = await makeClient(app, t, "view", "viewer");
});
afterAll(async () => {
  await t.close();
});

async function newModel(body: unknown = missingBoundary, name = "Model"): Promise<string> {
  return (await ann.post("/api/models", { name, body })).body.id as string;
}
const setStatus = (id: string, status: string) =>
  t.db.query("UPDATE model_versions SET status = $2 WHERE model_id = $1", [id, status]);

describe("listing and reading versions", () => {
  it("starts with one draft version", async () => {
    const id = await newModel(good);
    const res = await viewer.get(`/api/models/${id}/versions`);
    expect(res.status).toBe(200);
    expect(res.body.versions).toEqual([
      expect.objectContaining({ version: 1, status: "draft", createdBy: "ann", components: 3, flows: 2, analyses: 0 }),
    ]);
  });

  it("counts analyses per version", async () => {
    const id = await newModel();
    await ann.post(`/api/models/${id}/analysis`, {});
    await ann.post(`/api/models/${id}/analysis`, {});
    expect((await viewer.get(`/api/models/${id}/versions`)).body.versions[0].analyses).toBe(2);
  });

  it("returns a version's body and 404 for anything else", async () => {
    const id = await newModel(good);
    const res = await viewer.get(`/api/models/${id}/versions/1`);
    expect(res.status).toBe(200);
    expect(res.body.body.components).toHaveLength(3);
    for (const n of ["2", "0", "-1", "abc", "1.5", "1e3", "9999999", "1;DROP"]) {
      expect((await viewer.get(`/api/models/${id}/versions/${encodeURIComponent(n)}`)).status, n).toBe(404);
    }
    expect((await viewer.get("/api/models/not-an-id/versions")).status).toBe(404);
    expect((await viewer.get("/api/models/00000000-0000-4000-8000-000000000000/versions")).status).toBe(404);
    expect((await request(app).get(`/api/models/${id}/versions`)).status).toBe(401);
  });
});

describe("creating a version", () => {
  it("is refused while the latest version is a draft or under review", async () => {
    const id = await newModel();
    for (const status of ["draft", "submitted"]) {
      await setStatus(id, status);
      const res = await ann.post(`/api/models/${id}/versions`, {});
      expect(res.status, status).toBe(409);
      expect(res.body.error.code).toBe("CONFLICT");
    }
    expect((await ann.get(`/api/models/${id}/versions`)).body.versions).toHaveLength(1);
  });

  it("copies the reviewed version into a new draft", async () => {
    const id = await newModel(good);
    await setStatus(id, "approved");
    const res = await ann.post(`/api/models/${id}/versions`, {});
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ version: 2, status: "draft", createdBy: "ann", components: 3 });
    const list = (await ann.get(`/api/models/${id}/versions`)).body.versions;
    expect(list.map((v: { version: number; status: string }) => `${v.version}:${v.status}`)).toEqual(["2:draft", "1:approved"]);
  });

  it("works after a rejection too, and can start from a new body", async () => {
    const id = await newModel(missingBoundary);
    await setStatus(id, "rejected");
    const res = await ann.post(`/api/models/${id}/versions`, { body: good });
    expect(res.status).toBe(201);
    expect((await ann.get(`/api/models/${id}/versions/2`)).body.body.components).toHaveLength(3);
    expect((await ann.get(`/api/models/${id}/versions/1`)).body.body.components).toHaveLength(3); // fixture has 3 too
  });

  it("validates a supplied body", async () => {
    const id = await newModel();
    await setStatus(id, "approved");
    expect((await ann.post(`/api/models/${id}/versions`, { body: { name: "x", components: "no" } })).status).toBe(400);
    const dup = { name: "x", boundaries: [], flows: [], components: [{ id: "a", name: "A", type: "process" }, { id: "a", name: "B", type: "process" }] };
    expect((await ann.post(`/api/models/${id}/versions`, { body: dup })).status).toBe(400);
    expect((await ann.get(`/api/models/${id}/versions`)).body.versions).toHaveLength(1);
  });

  it("edits to the new draft never touch the earlier version", async () => {
    const id = await newModel(missingBoundary);
    await setStatus(id, "approved");
    await ann.post(`/api/models/${id}/versions`, {});
    expect((await ann.put(`/api/models/${id}/body`, { body: good })).status).toBe(200);
    const v1 = (await ann.get(`/api/models/${id}/versions/1`)).body.body;
    const v2 = (await ann.get(`/api/models/${id}/versions/2`)).body.body;
    expect(v1.boundaries).toHaveLength(0);
    expect(v2.boundaries).toHaveLength(3);
  });

  it("gives exactly one winner when two requests race", async () => {
    const id = await newModel();
    await setStatus(id, "approved");
    const results = await Promise.all([ann.post(`/api/models/${id}/versions`, {}), ann.post(`/api/models/${id}/versions`, {})]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await ann.get(`/api/models/${id}/versions`)).body.versions).toHaveLength(2);
  });

  it("is limited to the owner or an administrator", async () => {
    const id = await newModel();
    await setStatus(id, "approved");
    expect((await viewer.post(`/api/models/${id}/versions`, {})).status).toBe(403);
    expect((await bob.post(`/api/models/${id}/versions`, {})).status).toBe(403);
    expect((await request(app).post(`/api/models/${id}/versions`).set("Cookie", ann.cookie).send({})).status).toBe(403);
    expect((await admin.post(`/api/models/${id}/versions`, {})).status).toBe(201);
  });

  it("is audited", async () => {
    const id = await newModel();
    await setStatus(id, "approved");
    const before = await lastAuditId(t);
    await ann.post(`/api/models/${id}/versions`, {});
    const events = await auditSince(t, before);
    expect(events).toHaveLength(1);
    expect(JSON.parse(events[0]?.details ?? "{}")).toMatchObject({ op: "version_create", version: 2 });
    expect(events[0]).toMatchObject({ action: "model_change", target: `model:${id}` });
  });
});

describe("comparing versions", () => {
  async function twoVersions() {
    const id = await newModel(missingBoundary, "compare");
    await setStatus(id, "approved");
    await ann.post(`/api/models/${id}/versions`, { body: good });
    return id;
  }

  it("shows what changed and how risk moved", async () => {
    const id = await twoVersions();
    const res = await viewer.get(`/api/models/${id}/compare?from=1&to=2`);
    expect(res.status).toBe(200);
    expect(res.body.from).toMatchObject({ version: 1, status: "approved" });
    expect(res.body.to).toMatchObject({ version: 2, status: "draft" });
    expect(res.body.thresholds).toEqual({ medium: 6, high: 12, critical: 20 });
    expect(res.body.structure).toHaveProperty("addedComponents");
    expect(res.body.risk.delta.threats).toBeLessThan(0);
    expect(res.body.risk.delta.critical).toBeLessThan(0);
    expect(res.body.risk.removed.length).toBeGreaterThan(0);
    expect(res.body.risk.added).toEqual([]);
    expect(res.body.risk.removed[0]).toMatchObject({ ruleId: expect.stringMatching(/^STRIDE-/), subjectId: expect.any(String) });
  });

  it("is symmetric: the reverse comparison adds what the forward one removed", async () => {
    const id = await twoVersions();
    const forward = (await viewer.get(`/api/models/${id}/compare?from=1&to=2`)).body;
    const reverse = (await viewer.get(`/api/models/${id}/compare?from=2&to=1`)).body;
    expect(reverse.risk.added.map((x: { key: string }) => x.key).sort()).toEqual(forward.risk.removed.map((x: { key: string }) => x.key).sort());
    expect(reverse.risk.delta.threats).toBe(-forward.risk.delta.threats);
  });

  it("reports no change when comparing a version with itself", async () => {
    const id = await twoVersions();
    const res = await viewer.get(`/api/models/${id}/compare?from=1&to=1`);
    expect(res.status).toBe(200);
    expect(res.body.risk).toMatchObject({ added: [], removed: [], changedSeverity: [] });
    expect(res.body.risk.delta.threats).toBe(0);
  });

  it("uses the current thresholds and flags severity changes", async () => {
    const id = await newModel(missingBoundary, "sev");
    await setStatus(id, "approved");
    await ann.post(`/api/models/${id}/versions`, {});
    await t.db.query("UPDATE config SET value = $1::jsonb WHERE key = 'risk.thresholds'", [JSON.stringify({ medium: 2, high: 3, critical: 4 })]);
    try {
      const res = await viewer.get(`/api/models/${id}/compare?from=1&to=2`);
      expect(res.body.thresholds).toEqual({ medium: 2, high: 3, critical: 4 });
      expect(res.body.risk.changedSeverity).toEqual([]); // same body, same thresholds on both sides
    } finally {
      await t.db.query("UPDATE config SET value = $1::jsonb WHERE key = 'risk.thresholds'", [JSON.stringify({ medium: 6, high: 12, critical: 20 })]);
    }
  });

  it("stores nothing", async () => {
    const id = await twoVersions();
    const before = await t.db.query<{ n: number }>("SELECT count(*)::int AS n FROM analysis_runs");
    await viewer.get(`/api/models/${id}/compare?from=1&to=2`);
    const after = await t.db.query<{ n: number }>("SELECT count(*)::int AS n FROM analysis_runs");
    expect(after.rows[0]?.n).toBe(before.rows[0]?.n);
  });

  it("validates its parameters and returns 404 for missing versions", async () => {
    const id = await twoVersions();
    for (const q of ["", "?from=1", "?to=2", "?from=a&to=2", "?from=0&to=1", "?from=1&to=-2", "?from=1.5&to=2"]) {
      expect((await viewer.get(`/api/models/${id}/compare${q}`)).status, q).toBe(400);
    }
    expect((await viewer.get(`/api/models/${id}/compare?from=1&to=9`)).status).toBe(404);
    expect((await viewer.get(`/api/models/00000000-0000-4000-8000-000000000000/compare?from=1&to=2`)).status).toBe(404);
    expect((await request(app).get(`/api/models/${id}/compare?from=1&to=2`)).status).toBe(401);
  });
});
