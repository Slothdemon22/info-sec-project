import request from "supertest";
import type { Express } from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import good from "../../../fixtures/good-architecture.json";
import missingBoundary from "../../../fixtures/missing-boundary.json";
import malformed from "../../../fixtures/malformed.json";
import conflicting from "../../../fixtures/conflicting-controls.json";
import { findHostileContent } from "../src/routes/models";
import { auditSince, lastAuditId, makeApp, makeClient, type Client } from "./apiHelpers";
import { makeTestDb, type TestDb } from "./helpers";

let t: TestDb;
let app: Express;
let ann: Client;
let viewer: Client;

beforeAll(async () => {
  t = await makeTestDb();
  app = makeApp(t);
  ann = await makeClient(app, t, "ann", "analyst");
  viewer = await makeClient(app, t, "view", "viewer");
});
afterAll(async () => {
  await t.close();
});

const importRaw = (client: Client, raw: string, query = "", type = "application/json") =>
  request(app)
    .post(`/api/models/import${query}`)
    .set("Cookie", client.cookie)
    .set("X-CSRF-Token", client.csrf)
    .set("Content-Type", type)
    .send(raw);

describe("valid files", () => {
  it("imports a well-formed architecture as a new draft", async () => {
    const res = await ann.post("/api/models/import", good);
    expect(res.status).toBe(201);
    expect(res.body.model).toMatchObject({ name: "Sample web app (good)", owner: "ann", latestVersion: 1, latestStatus: "draft" });
    expect(res.body.warnings).toEqual([]);
    const detail = await ann.get(`/api/models/${res.body.model.id}`);
    expect(detail.body.body.components).toHaveLength(3);
  });

  it("reports structural warnings without rejecting the file", async () => {
    const res = await ann.post("/api/models/import", missingBoundary);
    expect(res.status).toBe(201);
    const codes = res.body.warnings.map((w: { code: string }) => w.code);
    expect(codes).toContain("NO_TRUST_BOUNDARY");
    expect(codes).toContain("COMPONENT_NO_BOUNDARY");
  });

  it("accepts a charset parameter and an explicit name and file name", async () => {
    const res = await importRaw(ann, JSON.stringify(conflicting), "?name=Renamed%20import&filename=my%20model%20(1).json", "application/json; charset=utf-8");
    expect(res.status).toBe(201);
    expect(res.body.model.name).toBe("Renamed import");
  });
});

describe("file type", () => {
  it("rejects anything that is not JSON with 415", async () => {
    for (const type of ["text/plain", "application/xml", "multipart/form-data; boundary=x", "text/csv"]) {
      const res = await importRaw(ann, JSON.stringify(good), "", type);
      expect(res.status).toBe(415);
      expect(res.body.error.code).toBe("UNSUPPORTED_MEDIA");
    }
  });

  it("only accepts plain .json file names", async () => {
    for (const filename of ["model.exe", "../../etc/passwd.json", "model.json.sh", "a/b.json", ".json", "x".repeat(200) + ".json"]) {
      const res = await importRaw(ann, JSON.stringify(good), `?filename=${encodeURIComponent(filename)}`);
      expect(res.status, filename).toBe(400);
    }
  });
});

describe("size and structure", () => {
  it("rejects an oversized file with 413", async () => {
    const res = await importRaw(ann, JSON.stringify({ ...good, padding: "x".repeat(300_000) }));
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("rejects malformed JSON and non-object JSON", async () => {
    expect((await importRaw(ann, "{ not json")).status).toBe(400);
    expect((await importRaw(ann, "")).status).toBe(400);
    expect((await importRaw(ann, "[1,2,3]")).status).toBe(400);
    expect((await importRaw(ann, '"just a string"')).status).toBe(400);
    expect((await importRaw(ann, "null")).status).toBe(400);
  });

  it("rejects the wrong structure with paths but without echoing content", async () => {
    const res = await ann.post("/api/models/import", malformed);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_FAILED");
    expect(res.body.error.details.length).toBeGreaterThan(0);
    expect(JSON.stringify(res.body)).not.toContain("bad id with spaces");
    expect(JSON.stringify(res.body)).not.toContain("wizard");
  });

  it("rejects duplicate ids and out-of-range sizes", async () => {
    const dup = { ...good, components: [good.components[0], good.components[0]] };
    const res = await ann.post("/api/models/import", dup);
    expect(res.status).toBe(400);
    expect(res.body.error.details.some((d: string) => d.includes("duplicate id"))).toBe(true);
  });

  it("rejects prototype-pollution keys and extreme nesting", async () => {
    const raw = JSON.stringify(good).replace('"name":"Sample web app (good)"', '"name":"x","__proto__":{"admin":true}');
    const res = await importRaw(ann, raw);
    expect(res.status).toBe(400);
    expect(res.body.error.details[0]).toContain("__proto__");
    expect(({} as Record<string, unknown>).admin).toBeUndefined();

    let deep: unknown = "leaf";
    for (let i = 0; i < 20; i++) deep = { next: deep };
    expect((await ann.post("/api/models/import", { ...good, extra: deep })).status).toBe(400);
  });

  it("finds hostile content at any depth", () => {
    expect(findHostileContent({ a: [{ b: { constructor: 1 } }] })).toContain("constructor");
    expect(findHostileContent(JSON.parse('{"x":{"__proto__":1}}'))).toContain("__proto__");
    expect(findHostileContent({ a: { b: { c: 1 } } })).toBeNull();
  });

  it("ignores unknown fields instead of storing them", async () => {
    const res = await ann.post("/api/models/import", { ...good, secretField: "hunter2", components: good.components.map((c) => ({ ...c, extra: "x" })) });
    expect(res.status).toBe(201);
    const stored = await t.db.query<{ body: string }>("SELECT body::text AS body FROM model_versions WHERE model_id = $1", [res.body.model.id]);
    expect(stored.rows[0]?.body).not.toContain("hunter2");
    expect(stored.rows[0]?.body).not.toContain('"extra"');
  });
});

describe("access and audit", () => {
  it("requires write permission, a session and the CSRF token", async () => {
    expect((await viewer.post("/api/models/import", good)).status).toBe(403);
    expect((await request(app).post("/api/models/import").send(good)).status).toBe(401);
    expect((await request(app).post("/api/models/import").set("Cookie", ann.cookie).send(good)).status).toBe(403);
  });

  it("does not create anything when the file is rejected", async () => {
    const before = await t.db.query<{ n: number }>("SELECT count(*)::int AS n FROM models");
    await ann.post("/api/models/import", malformed);
    await importRaw(ann, "{ not json");
    const after = await t.db.query<{ n: number }>("SELECT count(*)::int AS n FROM models");
    expect(after.rows[0]?.n).toBe(before.rows[0]?.n);
  });

  it("records an import with counts but no content", async () => {
    const before = await lastAuditId(t);
    await ann.post("/api/models/import", good);
    const events = await auditSince(t, before);
    expect(events).toHaveLength(1);
    expect(events[0]?.action).toBe("model_change");
    const details = JSON.parse(events[0]?.details ?? "{}");
    expect(details).toMatchObject({ op: "import", components: 3, flows: 2, warnings: 0 });
    expect(events[0]?.details).not.toContain("Customer DB");
  });
});
