import request from "supertest";
import type { Express } from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import good from "../../../fixtures/good-architecture.json";
import { PASSWORD, auditSince, lastAuditId, makeApp, makeClient, type Client } from "./apiHelpers";
import { makeTestDb, type TestDb } from "./helpers";

void PASSWORD;
let t: TestDb;
let app: Express;
let admin: Client;
let ann: Client;
let bob: Client;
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

describe("create and read", () => {
  it("creates an empty draft model owned by the caller", async () => {
    const res = await ann.post("/api/models", { name: "  My system  " });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ name: "My system", owner: "ann", latestVersion: 1, latestStatus: "draft" });
    expect(res.body.id).toMatch(/^[0-9a-f-]{36}$/);

    const detail = await ann.get(`/api/models/${res.body.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.body).toEqual({ name: "My system", components: [], boundaries: [], flows: [] });
  });

  it("creates a model from a full architecture body", async () => {
    const res = await ann.post("/api/models", { name: "Web app", body: good });
    expect(res.status).toBe(201);
    const detail = await ann.get(`/api/models/${res.body.id}`);
    expect(detail.body.body.components).toHaveLength(3);
    expect(detail.body.body.flows).toHaveLength(2);
    expect(detail.body.body.name).toBe("Web app");
  });

  it("generates the id on the server and ignores a client-supplied one", async () => {
    const res = await ann.post("/api/models", { name: "id test", id: "11111111-1111-4111-8111-111111111111" });
    expect(res.body.id).not.toBe("11111111-1111-4111-8111-111111111111");
  });

  it("lists models with paging and rejects bad paging values", async () => {
    const all = await viewer.get("/api/models");
    expect(all.status).toBe(200);
    expect(all.body.models.length).toBeGreaterThanOrEqual(3);
    expect((await viewer.get("/api/models?limit=1")).body.models).toHaveLength(1);
    expect((await viewer.get("/api/models?limit=0")).status).toBe(400);
    expect((await viewer.get("/api/models?limit=101")).status).toBe(400);
    expect((await viewer.get("/api/models?offset=-1")).status).toBe(400);
    expect((await viewer.get("/api/models?limit=abc")).status).toBe(400);
  });

  it("returns 404 for unknown and malformed ids alike", async () => {
    for (const id of ["00000000-0000-4000-8000-000000000000", "nope", "1; DROP TABLE models", "%00"]) {
      const res = await ann.get(`/api/models/${encodeURIComponent(id)}`);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("NOT_FOUND");
    }
  });
});

describe("validation", () => {
  it("rejects bad names and bodies with field-level hints", async () => {
    expect((await ann.post("/api/models", { name: "" })).status).toBe(400);
    expect((await ann.post("/api/models", { name: "   " })).status).toBe(400);
    expect((await ann.post("/api/models", { name: "x".repeat(121) })).status).toBe(400);
    expect((await ann.post("/api/models", {})).status).toBe(400);
    expect((await ann.post("/api/models", { name: ["a"] })).status).toBe(400);

    const bad = await ann.post("/api/models", {
      name: "bad body",
      body: { name: "x", components: [{ id: "has space", name: "c", type: "wizard" }], boundaries: [], flows: [] },
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.length).toBeGreaterThan(0);
    expect(bad.body.error.details.some((d: string) => d.startsWith("body.components.0"))).toBe(true);
  });

  it("rejects duplicate ids inside a model", async () => {
    const dup = {
      name: "dup",
      boundaries: [],
      flows: [],
      components: [
        { id: "a", name: "A", type: "process" },
        { id: "a", name: "A again", type: "datastore" },
      ],
    };
    const res = await ann.post("/api/models", { name: "dup", body: dup });
    expect(res.status).toBe(400);
    expect(res.body.error.details).toContain('components: duplicate id "a"');
  });

  it("enforces size limits on a model", async () => {
    const many = Array.from({ length: 501 }, (_, i) => ({ id: `c${i}`, name: "c", type: "process" }));
    const res = await ann.post("/api/models", { name: "huge", body: { name: "huge", components: many, boundaries: [], flows: [] } });
    expect(res.status).toBe(400);
  });

  it("stores SQL metacharacters in a name as plain text", async () => {
    const evil = "x'); DROP TABLE models;--";
    const res = await ann.post("/api/models", { name: evil });
    expect(res.status).toBe(201);
    expect(res.body.name).toBe(evil);
    expect((await ann.get("/api/models")).status).toBe(200);
  });
});

describe("permissions", () => {
  it("lets viewers read but not write", async () => {
    const created = await ann.post("/api/models", { name: "ro test" });
    expect((await viewer.get(`/api/models/${created.body.id}`)).status).toBe(200);
    expect((await viewer.post("/api/models", { name: "nope" })).status).toBe(403);
    expect((await viewer.patch(`/api/models/${created.body.id}`, { name: "nope" })).status).toBe(403);
    expect((await viewer.put(`/api/models/${created.body.id}/body`, { body: good })).status).toBe(403);
    expect((await viewer.del(`/api/models/${created.body.id}`)).status).toBe(403);
  });

  it("requires a session and a CSRF token", async () => {
    expect((await request(app).get("/api/models")).status).toBe(401);
    expect((await request(app).post("/api/models").set("Cookie", ann.cookie).send({ name: "no token" })).status).toBe(403);
  });

  it("lets only the owner or an administrator change or delete a model", async () => {
    const created = await ann.post("/api/models", { name: "ann's model" });
    const id = created.body.id;

    const before = await lastAuditId(t);
    expect((await bob.patch(`/api/models/${id}`, { name: "hijacked" })).status).toBe(403);
    expect((await bob.put(`/api/models/${id}/body`, { body: good })).status).toBe(403);
    expect((await bob.del(`/api/models/${id}`)).status).toBe(403);
    const denied = await auditSince(t, before);
    expect(denied).toHaveLength(3);
    expect(denied.every((e) => e.action === "access_denied" && e.details.includes("not_owner"))).toBe(true);
    expect((await ann.get(`/api/models/${id}`)).body.name).toBe("ann's model");

    expect((await admin.patch(`/api/models/${id}`, { name: "renamed by admin" })).status).toBe(200);
    expect((await ann.patch(`/api/models/${id}`, { name: "renamed by owner" })).body.name).toBe("renamed by owner");
  });

  it("other analysts can still read a model", async () => {
    const created = await ann.post("/api/models", { name: "shared read" });
    expect((await bob.get(`/api/models/${created.body.id}`)).status).toBe(200);
  });
});

describe("update and delete", () => {
  it("replaces the draft body and keeps the model's own name", async () => {
    const created = await ann.post("/api/models", { name: "editable" });
    const res = await ann.put(`/api/models/${created.body.id}/body`, { body: { ...good, name: "sneaky rename" } });
    expect(res.status).toBe(200);
    expect(res.body.body.components).toHaveLength(3);
    expect(res.body.body.name).toBe("editable");
    expect(res.body.name).toBe("editable");
  });

  it("refuses edits once the latest version is no longer a draft", async () => {
    const created = await ann.post("/api/models", { name: "frozen" });
    await t.db.query("UPDATE model_versions SET status = 'submitted' WHERE model_id = $1", [created.body.id]);
    const res = await ann.put(`/api/models/${created.body.id}/body`, { body: good });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("CONFLICT");
  });

  it("deletes a model with its versions", async () => {
    const created = await ann.post("/api/models", { name: "to delete" });
    expect((await ann.del(`/api/models/${created.body.id}`)).status).toBe(200);
    expect((await ann.get(`/api/models/${created.body.id}`)).status).toBe(404);
    const left = await t.db.query("SELECT 1 FROM model_versions WHERE model_id = $1", [created.body.id]);
    expect(left.rows).toHaveLength(0);
    expect((await ann.del(`/api/models/${created.body.id}`)).status).toBe(404);
  });
});

describe("audit trail", () => {
  it("records each change with the actor and no model content", async () => {
    const before = await lastAuditId(t);
    const created = await ann.post("/api/models", { name: "audited secret-name-123" });
    await ann.patch(`/api/models/${created.body.id}`, { name: "audited renamed" });
    await ann.put(`/api/models/${created.body.id}/body`, { body: good });
    await ann.del(`/api/models/${created.body.id}`);

    const events = await auditSince(t, before);
    expect(events.map((e) => e.action)).toEqual(["model_change", "model_change", "model_change", "model_change"]);
    expect(events.map((e) => JSON.parse(e.details).op)).toEqual(["create", "rename", "edit", "delete"]);
    expect(events.every((e) => e.actor_id !== null && e.target === `model:${created.body.id}`)).toBe(true);
    expect(JSON.stringify(events)).not.toContain("secret-name-123");
  });
});
