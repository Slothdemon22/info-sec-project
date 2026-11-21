import { RULESET_VERSION } from "@policytwin/engine";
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
let admin2: Client;
let viewer: Client;

beforeAll(async () => {
  t = await makeTestDb();
  app = makeApp(t);
  admin = await makeClient(app, t, "boss", "admin");
  admin2 = await makeClient(app, t, "boss2", "admin");
  ann = await makeClient(app, t, "ann", "analyst");
  bob = await makeClient(app, t, "bob", "analyst");
  viewer = await makeClient(app, t, "view", "viewer");
});
afterAll(async () => {
  await t.close();
});

/** A model with an up-to-date analysis, ready to submit. */
async function readyModel(body: unknown = missingBoundary): Promise<string> {
  const id = (await ann.post("/api/models", { name: "Reviewed", body })).body.id as string;
  expect((await ann.post(`/api/models/${id}/analysis`, {})).status).toBe(201);
  return id;
}
const submit = (client: Client, id: string, body: unknown = { confirm: true }, n = 1) =>
  client.post(`/api/models/${id}/versions/${n}/submit`, body);
const decide = (client: Client, reviewId: string, body: unknown) => client.post(`/api/reviews/${reviewId}/decision`, body);
const versionStatus = async (id: string, n = 1) =>
  (await viewer.get(`/api/models/${id}/versions/${n}`)).body.status as string;

describe("submitting", () => {
  it("moves a analysed draft to 'submitted' and opens a review", async () => {
    const id = await readyModel();
    const res = await submit(ann, id);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: "submitted", modelId: id, version: 1, submittedBy: "ann", decidedBy: null, decidedAt: null });
    expect(await versionStatus(id)).toBe("submitted");
  });

  it("freezes the version: it can no longer be edited", async () => {
    const id = await readyModel();
    await submit(ann, id);
    expect((await ann.put(`/api/models/${id}/body`, { body: good })).status).toBe(409);
  });

  it("needs an explicit confirmation", async () => {
    const id = await readyModel();
    for (const body of [{}, { confirm: false }, { confirm: "true" }, { confirm: 1 }]) {
      const res = await submit(ann, id, body);
      expect(res.status).toBe(400);
    }
    expect((await ann.post(`/api/models/${id}/versions/1/submit`)).status).toBe(400); // no body at all
    expect(await versionStatus(id)).toBe("draft");
  });

  it("requires an analysis of exactly this content", async () => {
    const noRun = (await ann.post("/api/models", { name: "No analysis", body: good })).body.id as string;
    const missing = await submit(ann, noRun);
    expect(missing.status).toBe(409);
    expect(missing.body.error.details[0]).toContain("run an analysis");

    const stale = await readyModel();
    await ann.put(`/api/models/${stale}/body`, { body: good }); // content changed after the analysis
    const outdated = await submit(ann, stale);
    expect(outdated.status).toBe(409);
    expect(outdated.body.error.details[0]).toContain("changed since");
    expect(await versionStatus(stale)).toBe("draft");

    await ann.post(`/api/models/${stale}/analysis`, {});
    expect((await submit(ann, stale)).status).toBe(201);
  });

  it("cannot be done twice", async () => {
    const id = await readyModel();
    expect((await submit(ann, id)).status).toBe(201);
    expect((await submit(ann, id)).status).toBe(409);
    const open = await t.db.query<{ n: number }>("SELECT count(*)::int AS n FROM reviews r JOIN model_versions v ON v.id = r.model_version_id WHERE v.model_id = $1", [id]);
    expect(open.rows[0]?.n).toBe(1);
  });

  it("gives exactly one winner when submitted twice at once", async () => {
    const id = await readyModel();
    const results = await Promise.all([submit(ann, id), submit(ann, id)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it("only the owner may submit, and only roles with review:submit", async () => {
    const id = await readyModel();
    expect((await submit(bob, id)).status).toBe(403); // another analyst
    expect((await submit(admin, id)).status).toBe(403); // administrators decide, they do not submit
    expect((await submit(viewer, id)).status).toBe(403);
    expect((await request(app).post(`/api/models/${id}/versions/1/submit`).send({ confirm: true })).status).toBe(401);
    expect((await request(app).post(`/api/models/${id}/versions/1/submit`).set("Cookie", ann.cookie).send({ confirm: true })).status).toBe(403);
    expect(await versionStatus(id)).toBe("draft");
  });

  it("returns 404 for unknown models and versions", async () => {
    const id = await readyModel();
    expect((await submit(ann, id, { confirm: true }, 2)).status).toBe(404);
    expect((await submit(ann, "00000000-0000-4000-8000-000000000000")).status).toBe(404);
    expect((await ann.post(`/api/models/${id}/versions/abc/submit`, { confirm: true })).status).toBe(404);
  });
});

describe("deciding", () => {
  it("approves: the review and the version both become 'approved'", async () => {
    const id = await readyModel();
    const review = (await submit(ann, id)).body;
    const res = await decide(admin, review.id, { decision: "approve", confirm: true });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "approved", decidedBy: "boss", submittedBy: "ann" });
    expect(res.body.decidedAt).toBeTruthy();
    expect(await versionStatus(id)).toBe("approved");
    // An approved version can be followed by a new draft.
    expect((await ann.post(`/api/models/${id}/versions`, {})).status).toBe(201);
  });

  it("rejects with a mandatory comment", async () => {
    const id = await readyModel();
    const review = (await submit(ann, id)).body;
    expect((await decide(admin, review.id, { decision: "reject", confirm: true })).status).toBe(400);
    expect((await decide(admin, review.id, { decision: "reject", comment: "   ", confirm: true })).status).toBe(400);
    const res = await decide(admin, review.id, { decision: "reject", comment: "Add a trust boundary around the database.", confirm: true });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "rejected", comment: "Add a trust boundary around the database." });
    expect(await versionStatus(id)).toBe("rejected");
    expect((await ann.post(`/api/models/${id}/versions`, {})).status).toBe(201);
  });

  it("needs an explicit confirmation and a valid decision", async () => {
    const id = await readyModel();
    const review = (await submit(ann, id)).body;
    for (const body of [{ decision: "approve" }, { decision: "approve", confirm: false }, { decision: "maybe", confirm: true }, { confirm: true }, {}]) {
      expect((await decide(admin, review.id, body)).status).toBe(400);
    }
    expect(await versionStatus(id)).toBe("submitted");
  });

  it("cannot be repeated or changed afterwards", async () => {
    const id = await readyModel();
    const review = (await submit(ann, id)).body;
    expect((await decide(admin, review.id, { decision: "approve", confirm: true })).status).toBe(200);
    expect((await decide(admin, review.id, { decision: "approve", confirm: true })).status).toBe(409);
    expect((await decide(admin, review.id, { decision: "reject", comment: "changed my mind", confirm: true })).status).toBe(409);
    expect(await versionStatus(id)).toBe("approved");
  });

  it("gives exactly one winner when two administrators decide at once", async () => {
    const id = await readyModel();
    const review = (await submit(ann, id)).body;
    const results = await Promise.all([
      decide(admin, review.id, { decision: "approve", confirm: true }),
      decide(admin2, review.id, { decision: "reject", comment: "no", confirm: true }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const final = (await viewer.get(`/api/reviews/${review.id}`)).body.status;
    expect(await versionStatus(id)).toBe(final);
  });

  it("is limited to administrators", async () => {
    const id = await readyModel();
    const review = (await submit(ann, id)).body;
    for (const client of [ann, bob, viewer]) {
      expect((await decide(client, review.id, { decision: "approve", confirm: true })).status).toBe(403);
    }
    expect((await request(app).post(`/api/reviews/${review.id}/decision`).send({ decision: "approve", confirm: true })).status).toBe(401);
    expect(await versionStatus(id)).toBe("submitted");
  });

  it("never lets the submitter decide their own submission", async () => {
    const id = await readyModel();
    const review = (await submit(ann, id)).body;
    await t.db.query("UPDATE users SET role = 'admin' WHERE username = 'ann'"); // even if ann became an admin
    try {
      const before = await lastAuditId(t);
      expect((await decide(ann, review.id, { decision: "approve", confirm: true })).status).toBe(403);
      const events = await auditSince(t, before);
      expect(events[0]).toMatchObject({ action: "access_denied" });
      expect(events[0]?.details).toContain("self_review");
      expect(await versionStatus(id)).toBe("submitted");
    } finally {
      await t.db.query("UPDATE users SET role = 'analyst' WHERE username = 'ann'");
    }
  });

  it("returns 404 for unknown or malformed review ids", async () => {
    for (const bad of ["00000000-0000-4000-8000-000000000000", "nope", "1;DROP"]) {
      expect((await decide(admin, encodeURIComponent(bad), { decision: "approve", confirm: true })).status).toBe(404);
    }
  });
});

describe("reading reviews", () => {
  it("lists reviews, filters by status and pages", async () => {
    const a = (await submit(ann, await readyModel())).body;
    const b = (await submit(ann, await readyModel())).body;
    await decide(admin, b.id, { decision: "approve", confirm: true });

    const open = (await viewer.get("/api/reviews?status=submitted")).body.reviews.map((r: { id: string }) => r.id);
    expect(open).toContain(a.id);
    expect(open).not.toContain(b.id);
    const approved = (await viewer.get("/api/reviews?status=approved")).body.reviews.map((r: { id: string }) => r.id);
    expect(approved).toContain(b.id);
    expect((await viewer.get("/api/reviews?limit=1")).body.reviews).toHaveLength(1);
    for (const q of ["?status=bogus", "?limit=0", "?limit=101", "?offset=-1"]) {
      expect((await viewer.get(`/api/reviews${q}`)).status, q).toBe(400);
    }
    expect((await request(app).get("/api/reviews")).status).toBe(401);
  });

  it("shows a review with the analysis the reviewer should rely on", async () => {
    const id = await readyModel();
    const review = (await submit(ann, id)).body;
    const res = await viewer.get(`/api/reviews/${review.id}`);
    expect(res.status).toBe(200);
    expect(res.body.analysis).toMatchObject({ rulesetVersion: RULESET_VERSION });
    expect(res.body.analysis.inputHash).toMatch(/^[0-9a-f]{64}$/);
    expect(res.body.analysis.summary.threats).toBeGreaterThan(0);
    expect((await viewer.get("/api/reviews/00000000-0000-4000-8000-000000000000")).status).toBe(404);
    expect((await viewer.get("/api/reviews/not-an-id")).status).toBe(404);
  });
});

describe("audit trail", () => {
  it("records submissions and decisions with the actor, without comment text", async () => {
    const id = await readyModel();
    const before = await lastAuditId(t);
    const review = (await submit(ann, id)).body;
    await decide(admin, review.id, { decision: "reject", comment: "confidential-reviewer-note", confirm: true });

    const events = await auditSince(t, before);
    expect(events.map((e) => e.action)).toEqual(["submission", "decision"]);
    expect(events.every((e) => e.outcome === "success" && e.actor_id !== null && e.target === `model:${id}`)).toBe(true);
    expect(JSON.parse(events[1]?.details ?? "{}")).toMatchObject({ decision: "reject", hasComment: true, reviewId: review.id });
    expect(JSON.stringify(events)).not.toContain("confidential-reviewer-note");
  });

  it("logs denied attempts", async () => {
    const id = await readyModel();
    const before = await lastAuditId(t);
    await submit(viewer, id);
    await submit(bob, id);
    const events = await auditSince(t, before);
    expect(events.map((e) => e.action)).toEqual(["access_denied", "access_denied"]);
  });
});
