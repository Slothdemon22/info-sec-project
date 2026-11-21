import { RULESET_VERSION } from "@policytwin/engine";
import request from "supertest";
import type { Express } from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import good from "../../../fixtures/good-architecture.json";
import missingBoundary from "../../../fixtures/missing-boundary.json";
import { reportHashMatches, md, type Report } from "../src/report";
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

async function analysed(body: unknown = missingBoundary, name = "Exported"): Promise<string> {
  const id = (await ann.post("/api/models", { name, body })).body.id as string;
  await ann.post(`/api/models/${id}/analysis`, {});
  return id;
}
const exportJson = async (client: Client, id: string, n = 1): Promise<Report> => {
  const res = await client.get(`/api/models/${id}/versions/${n}/report`);
  expect(res.status).toBe(200);
  return JSON.parse(res.text) as Report;
};

describe("json report", () => {
  it("contains every section a reviewer needs", async () => {
    const report = await exportJson(ann, await analysed());
    expect(report).toMatchObject({ reportVersion: 1, model: { name: "Exported", version: 1, status: "draft" }, review: null });
    expect(report.model.components.length).toBe(3);
    expect(report.model.flows.length).toBe(2);
    expect(report.analysis.rulesetVersion).toBe(RULESET_VERSION);
    expect(report.analysis.thresholds).toEqual({ medium: 6, high: 12, critical: 20 });
    expect(report.analysis.summary.threats).toBe(report.analysis.threats.length);
    expect(report.analysis.issues.length).toBeGreaterThan(0);
    expect(report.reproducibility.inputHash).toBe(report.analysis.inputHash);
    expect(report.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(new Date(report.generatedAt).getTime()).toBeGreaterThan(0);
  });

  it("links every claim to its evidence", async () => {
    const report = await exportJson(ann, await analysed());
    expect(report.analysis.threats.length).toBeGreaterThan(0);
    for (const th of report.analysis.threats) {
      expect(th.evidence.ruleId).toMatch(/^STRIDE-/);
      expect(th.evidence.ruleVersion).toBeTruthy();
      expect(th.evidence.reason.length).toBeGreaterThan(5);
      expect(["low", "medium", "high", "critical"]).toContain(th.severity);
      expect(th.score).toBe(th.likelihood * th.impact);
    }
    expect(report.completeness).toMatchObject({
      hasModel: true, hasAnalysis: true, hasReview: false, analysisCurrent: true,
      threatCount: report.analysis.threats.length, threatsWithEvidence: report.analysis.threats.length,
    });
  });

  it("has a content hash that anyone can recompute", async () => {
    const report = await exportJson(ann, await analysed());
    expect(reportHashMatches(report)).toBe(true);
    const tampered = { ...report, analysis: { ...report.analysis, summary: { ...report.analysis.summary, threats: 0 } } };
    expect(reportHashMatches(tampered)).toBe(false);
  });

  it("exporting twice gives the same hash and differs only in the export time", async () => {
    const id = await analysed();
    const a = await exportJson(ann, id);
    await new Promise((r) => setTimeout(r, 20));
    const b = await exportJson(ann, id);
    expect(b.contentHash).toBe(a.contentHash);
    expect(b.generatedAt).not.toBe(a.generatedAt);
  });

  it("includes the review outcome once decided", async () => {
    const id = await analysed();
    const review = (await ann.post(`/api/models/${id}/versions/1/submit`, { confirm: true })).body;
    await admin.post(`/api/reviews/${review.id}/decision`, { decision: "approve", comment: "Looks fine.", confirm: true });
    const report = await exportJson(admin, id);
    expect(report.model.status).toBe("approved");
    expect(report.review).toMatchObject({ status: "approved", submittedBy: "ann", decidedBy: "boss", comment: "Looks fine." });
    expect(report.completeness.hasReview).toBe(true);
  });

  it("flags an analysis that no longer matches the content", async () => {
    const id = await analysed();
    await ann.put(`/api/models/${id}/body`, { body: good });
    const report = await exportJson(ann, id);
    expect(report.completeness.analysisCurrent).toBe(false);
  });
});

describe("sanitizing", () => {
  it("carries no internal ids, user ids or password data", async () => {
    const id = await analysed();
    const review = (await ann.post(`/api/models/${id}/versions/1/submit`, { confirm: true })).body;
    await admin.post(`/api/reviews/${review.id}/decision`, { decision: "approve", confirm: true });
    const res = await admin.get(`/api/models/${id}/versions/1/report`);
    const text = res.text;

    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i); // no UUIDs
    expect(text).not.toMatch(/argon2|password|passwordHash|password_hash|csrf|session/i);
    const users = await t.db.query<{ id: string }>("SELECT id FROM users");
    for (const u of users.rows) expect(text).not.toContain(u.id);
    expect(text).not.toContain(id);
    expect(text).toContain("ann"); // usernames of submitter and decider are the accountability trail
  });

  it("escapes model-supplied text in the Markdown export", async () => {
    const hostile = "evil | name <script>alert(1)</script> `tick`\n# injected heading";
    const id = (await ann.post("/api/models", { name: hostile, body: missingBoundary })).body.id as string;
    await ann.post(`/api/models/${id}/analysis`, {});
    const res = await ann.get(`/api/models/${id}/versions/1/report?format=md`);
    expect(res.status).toBe(200);
    expect(res.text).not.toContain("<script>");
    expect(res.text).not.toMatch(/^# injected/m);
    expect(res.text.split("\n")[0]).toMatch(/^# Security report: evil \\\| name/);
    expect(res.text).not.toContain("alert(1)</script>");
  });

  it("escapes markdown control characters", () => {
    expect(md("a|b")).toBe("a\\|b");
    expect(md("<b>x</b>")).toBe("\\<b\\>x\\</b\\>");
    expect(md("line1\nline2\r\nline3")).toBe("line1 line2 line3");
    expect(md(null)).toBe("");
    expect(md(42)).toBe("42");
  });
});

describe("markdown report", () => {
  it("has the main sections and the evidence for each threat", async () => {
    const id = await analysed();
    const res = await ann.get(`/api/models/${id}/versions/1/report?format=md`);
    expect(res.headers["content-type"]).toContain("text/markdown");
    for (const heading of ["## Summary", "## Review", "## Threats", "## Structural issues", "## Conflicting controls", "## Reproducibility"]) {
      expect(res.text).toContain(heading);
    }
    expect(res.text).toContain("STRIDE-");
    expect(res.text).toMatch(/Content hash: `[0-9a-f]{64}`/);
  });

  it("says plainly when there are no threats", async () => {
    const id = await analysed(good, "clean");
    const res = await ann.get(`/api/models/${id}/versions/1/report?format=md`);
    expect(res.text).toContain("No threats were found.");
  });
});

describe("download headers", () => {
  it("sends an attachment with a safe file name and no caching", async () => {
    const id = await analysed();
    const json = await ann.get(`/api/models/${id}/versions/1/report`);
    expect(json.headers["content-type"]).toContain("application/json");
    expect(json.headers["content-disposition"]).toBe(`attachment; filename="policytwin-report-${id.slice(0, 8)}-v1.json"`);
    expect(json.headers["cache-control"]).toBe("no-store");
    expect(json.headers["x-content-type-options"]).toBe("nosniff");
    const md = await ann.get(`/api/models/${id}/versions/1/report?format=md`);
    expect(md.headers["content-disposition"]).toBe(`attachment; filename="policytwin-report-${id.slice(0, 8)}-v1.md"`);
  });
});

describe("access, errors and audit", () => {
  it("is limited to roles with report:export", async () => {
    const id = await analysed();
    expect((await viewer.get(`/api/models/${id}/versions/1/report`)).status).toBe(403);
    expect((await admin.get(`/api/models/${id}/versions/1/report`)).status).toBe(200);
    expect((await request(app).get(`/api/models/${id}/versions/1/report`)).status).toBe(401);
  });

  it("needs an analysis first", async () => {
    const id = (await ann.post("/api/models", { name: "No run", body: good })).body.id as string;
    const res = await ann.get(`/api/models/${id}/versions/1/report`);
    expect(res.status).toBe(409);
    expect(res.body.error.details[0]).toContain("run an analysis");
  });

  it("rejects bad formats and unknown targets", async () => {
    const id = await analysed();
    for (const f of ["pdf", "html", "JSON", "../x", ""]) {
      expect((await ann.get(`/api/models/${id}/versions/1/report?format=${encodeURIComponent(f)}`)).status, f).toBe(400);
    }
    expect((await ann.get(`/api/models/${id}/versions/2/report`)).status).toBe(404);
    expect((await ann.get(`/api/models/${id}/versions/abc/report`)).status).toBe(404);
    expect((await ann.get(`/api/models/not-an-id/versions/1/report`)).status).toBe(404);
    expect((await ann.get(`/api/models/00000000-0000-4000-8000-000000000000/versions/1/report`)).status).toBe(404);
  });

  it("records each export with its hash but not its content", async () => {
    const id = await analysed(missingBoundary, "audited-export-name");
    const before = await lastAuditId(t);
    const report = await exportJson(ann, id);
    const events = await auditSince(t, before);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ action: "export", outcome: "success", target: `model:${id}` });
    expect(JSON.parse(events[0]?.details ?? "{}")).toMatchObject({ version: 1, format: "json", contentHash: report.contentHash });
    expect(events[0]?.details).not.toContain("audited-export-name");
  });

  it("does not log a refused export as a success", async () => {
    const id = await analysed();
    const before = await lastAuditId(t);
    await viewer.get(`/api/models/${id}/versions/1/report`);
    const events = await auditSince(t, before);
    expect(events.map((e) => e.action)).toEqual(["access_denied"]);
  });
});
