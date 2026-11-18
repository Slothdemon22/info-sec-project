import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startHarness, type Harness } from "./helpers/harness";
import { goodModel, riskyModel, randomName } from "./helpers/factories";
import { record } from "./helpers/evidence";
import { reportHashMatches, type Report } from "../packages/server/src/report";
import { auditSince, lastAuditId } from "../packages/server/test/apiHelpers";

/**
 * T5: comparing two versions of a model. T6: the exported report is complete, checkable and safe.
 * Both go through the real API with a real review in between, as a person would use it.
 */

let h: Harness;
beforeAll(async () => { h = await startHarness(); });
afterAll(async () => { await h.close(); });

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

async function createAnalysed(body = riskyModel()): Promise<string> {
  const res = await h.analyst.post("/api/models", { name: randomName("t5"), body });
  expect(res.status).toBe(201);
  const id = res.body.id as string;
  expect((await h.analyst.post(`/api/models/${id}/analysis`, {})).status).toBe(201);
  return id;
}

/** Submits version 1, has the administrator approve it, then starts and returns version 2. */
async function approveAndStartV2(id: string, comment = "Reviewed and fine."): Promise<void> {
  const sub = await h.analyst.post(`/api/models/${id}/versions/1/submit`, { confirm: true });
  expect(sub.status).toBe(201);
  const dec = await h.admin.post(`/api/reviews/${sub.body.id}/decision`, { decision: "approve", comment, confirm: true });
  expect(dec.status).toBe(200);
  expect((await h.analyst.post(`/api/models/${id}/versions`, {})).status).toBe(201);
}

describe("T5 version comparison", () => {
  let id: string;
  beforeAll(async () => {
    id = await createAnalysed();
    await approveAndStartV2(id);
    // Version 2 fixes the problem: the flow from the user is now encrypted and authenticated, and a cache is added.
    const fixed = riskyModel();
    fixed.flows = fixed.flows.map((f) => (f.id === "f1" ? { ...f, protocol: "https", encrypted: true, authenticated: true } : f));
    fixed.components = [...fixed.components, { id: "cache", name: "Cache", type: "datastore", boundaryId: "internal", classification: "internal", controls: [] }];
    expect((await h.analyst.put(`/api/models/${id}/body`, { body: fixed })).status).toBe(200);
    expect((await h.analyst.post(`/api/models/${id}/analysis`, {})).status).toBe(201);
  });

  it("lists what changed in the design, down to the property and its old and new value", async () => {
    const res = await h.viewer.get(`/api/models/${id}/compare?from=1&to=2`);
    expect(res.status).toBe(200);
    const { structure } = res.body;
    expect(structure.identical).toBe(false);
    expect(structure.addedComponents).toEqual(["cache"]);
    expect(structure.removedComponents).toEqual([]);
    const f1 = structure.changedFlows.find((c: { id: string }) => c.id === "f1");
    const fields = Object.fromEntries(f1.changes.map((c: { field: string; from: unknown; to: unknown }) => [c.field, [c.from, c.to]]));
    expect(fields.encrypted).toEqual([false, true]);
    expect(fields.authenticated).toEqual([false, true]);
    expect(fields.protocol).toEqual(["http", "https"]);
    record("t5.jsonl", { id: "T5-structure", suite: "T5", input: "compare version 1 with version 2 after encrypting flow f1 and adding a cache", expected: "added cache; f1 encrypted false to true, authenticated false to true, protocol http to https", actual: `added ${structure.addedComponents.join(",")}; f1 changed ${Object.keys(fields).join(",")}`, evidence: "GET /compare", pass: true });
  });

  it("shows the risk getting better: threats that went away, none new, severity counts down", async () => {
    const res = await h.analyst.get(`/api/models/${id}/compare?from=1&to=2`);
    const { risk, from, to } = res.body;
    expect(from.summary.threats).toBeGreaterThan(to.summary.threats);
    expect(risk.removed.length).toBeGreaterThan(0);
    expect(risk.added).toEqual([]);
    expect(Object.values(risk.delta as Record<string, number>).every((n) => n <= 0)).toBe(true);
    expect(Object.values(risk.delta as Record<string, number>).some((n) => n < 0)).toBe(true);
    for (const t of risk.removed) {
      expect(t.ruleId).toMatch(/^STRIDE-/);
      expect(typeof t.title).toBe("string");
    }
    record("t5.jsonl", { id: "T5-risk", suite: "T5", input: "same comparison, risk part", expected: "fewer threats, none added, severity deltas not positive", actual: `${from.summary.threats} to ${to.summary.threats} threats; removed ${risk.removed.length}; delta ${JSON.stringify(risk.delta)}`, evidence: "GET /compare", pass: true });
  });

  it("reports the reverse as risk getting worse", async () => {
    const res = await h.analyst.get(`/api/models/${id}/compare?from=2&to=1`);
    expect(res.body.risk.added.length).toBeGreaterThan(0);
    expect(res.body.risk.removed).toEqual([]);
    expect(Object.values(res.body.risk.delta as Record<string, number>).some((n) => n > 0)).toBe(true);
  });

  it("says nothing changed when nothing did", async () => {
    const same = await createAnalysed(goodModel());
    await approveAndStartV2(same);
    expect((await h.analyst.post(`/api/models/${same}/analysis`, {})).status).toBe(201);
    const res = await h.analyst.get(`/api/models/${same}/compare?from=1&to=2`);
    expect(res.body.structure.identical).toBe(true);
    expect(res.body.risk.added).toEqual([]);
    expect(res.body.risk.removed).toEqual([]);
    expect(res.body.risk.changedSeverity).toEqual([]);
  });

  it("does not change anything by looking: no new analysis, no new version", async () => {
    const versions = await h.analyst.get(`/api/models/${id}/versions`);
    const runs = await h.analyst.get(`/api/models/${id}/analyses`);
    await h.analyst.get(`/api/models/${id}/compare?from=1&to=2`);
    expect((await h.analyst.get(`/api/models/${id}/versions`)).body).toEqual(versions.body);
    expect((await h.analyst.get(`/api/models/${id}/analyses`)).body.analyses).toHaveLength(runs.body.analyses.length);
  });

  it("refuses bad or unknown versions without leaking anything", async () => {
    for (const q of ["from=1&to=99", "from=0&to=1", "from=a&to=b", "from=1", "", "from=-1&to=2", "from=1&to=2&to=3"]) {
      const res = await h.analyst.get(`/api/models/${id}/compare?${q}`);
      expect([400, 404], q).toContain(res.status);
      expect(res.body).toMatchObject({ error: { code: expect.stringMatching(/VALIDATION_FAILED|NOT_FOUND/) } });
    }
  });
});

describe("T6 report completeness", () => {
  let id: string;
  let report: Report;
  let markdown: string;
  beforeAll(async () => {
    id = await createAnalysed();
    const sub = await h.analyst.post(`/api/models/${id}/versions/1/submit`, { confirm: true });
    await h.admin.post(`/api/reviews/${sub.body.id}/decision`, { decision: "reject", comment: "Encrypt the public flow first.", confirm: true });
    const json = await h.analyst.get(`/api/models/${id}/versions/1/report?format=json`);
    expect(json.status).toBe(200);
    report = JSON.parse(json.text) as Report;
    markdown = (await h.analyst.get(`/api/models/${id}/versions/1/report?format=md`)).text;
  });

  it("is refused until the version has been analysed", async () => {
    const bare = (await h.analyst.post("/api/models", { name: randomName("bare"), body: goodModel() })).body.id as string;
    const res = await h.analyst.get(`/api/models/${bare}/versions/1/report?format=json`);
    expect(res.status).toBe(409);
  });

  it("holds the whole architecture", () => {
    const m = report.model;
    expect(m.components.length).toBe(3);
    expect(m.boundaries.length).toBe(3);
    expect(m.flows.length).toBe(2);
    expect(m.status).toBe("rejected");
    expect(m.version).toBe(1);
  });

  it("holds every threat with the rule, version and reason behind it", () => {
    const a = report.analysis;
    expect(a.threats.length).toBeGreaterThan(0);
    expect(a.summary.threats).toBe(a.threats.length);
    for (const t of a.threats) {
      expect(t.evidence.ruleId).toMatch(/^STRIDE-/);
      expect(t.evidence.ruleVersion).toMatch(/^\d+\.\d+\.\d+$/);
      expect(t.evidence.reason.length).toBeGreaterThan(10);
      expect(t.score).toBe(t.likelihood * t.impact);
      expect(["low", "medium", "high", "critical"]).toContain(t.severity);
    }
    expect(report.completeness).toMatchObject({ hasModel: true, hasAnalysis: true, hasReview: true, analysisCurrent: true, threatCount: a.threats.length, threatsWithEvidence: a.threats.length });
  });

  it("holds the review outcome, who decided and why", () => {
    expect(report.review).toMatchObject({ status: "rejected", submittedBy: "h-analyst", decidedBy: "h-admin", comment: "Encrypt the public flow first." });
  });

  it("holds what is needed to repeat the analysis", () => {
    const r = report.reproducibility;
    expect(r.rulesetVersion).toBe(report.analysis.rulesetVersion);
    expect(r.inputHash).toMatch(/^[0-9a-f]{64}$/);
    expect(r.thresholds).toMatchObject({ medium: expect.any(Number), high: expect.any(Number), critical: expect.any(Number) });
    expect(Array.isArray(r.disabledRules)).toBe(true);
  });

  it("carries a hash that anyone can recompute, and exporting twice gives the same one", async () => {
    expect(report.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(reportHashMatches(report)).toBe(true);
    const again = JSON.parse((await h.analyst.get(`/api/models/${id}/versions/1/report?format=json`)).text) as Report;
    expect(again.contentHash).toBe(report.contentHash);
    const tampered = JSON.parse(JSON.stringify(report)) as Report;
    tampered.analysis.threats[0]!.severity = "low";
    expect(reportHashMatches(tampered)).toBe(false);
    record("t6.jsonl", { id: "T6-hash", suite: "T6", input: "export twice, then change one severity by hand", expected: "same hash twice; the hash no longer matches after the edit", actual: `hash ${report.contentHash.slice(0, 16)}…; tampered check false`, evidence: "reportHashMatches", pass: true });
  });

  it("changes its hash when the content changes", async () => {
    const other = await createAnalysed(goodModel());
    const r2 = JSON.parse((await h.analyst.get(`/api/models/${other}/versions/1/report?format=json`)).text) as Report;
    expect(r2.contentHash).not.toBe(report.contentHash);
  });

  it("leaves out internal ids, user ids, e-mail addresses and anything about passwords", () => {
    const text = JSON.stringify(report);
    expect(text).not.toMatch(UUID);
    expect(text).not.toMatch(/@[a-z0-9-]+\.[a-z]{2,}/i);
    expect(text).not.toMatch(/password|passwordHash|argon2|csrf|session|cookie|userId|ownerId/i);
    record("t6.jsonl", { id: "T6-no-internals", suite: "T6", input: "the exported JSON as text", expected: "no UUIDs, e-mail addresses or credential words", actual: "none found", evidence: `${text.length} characters scanned`, pass: true });
  });

  it("has the same content in the Markdown version", () => {
    for (const heading of ["# Security report", "## Summary", "## Review", "## Threats", "## Structural issues", "## Conflicting controls", "## Reproducibility"]) expect(markdown).toContain(heading);
    for (const t of report.analysis.threats) expect(markdown).toContain(t.evidence.ruleId);
    expect(markdown).toContain(report.contentHash);
    expect(markdown).toContain("Encrypt the public flow first.");
    expect(markdown).not.toMatch(UUID);
  });

  it("records every export in the audit log", async () => {
    const before = await lastAuditId(h.t);
    await h.analyst.get(`/api/models/${id}/versions/1/report?format=md`);
    const events = (await auditSince(h.t, before)).filter((e) => e.action === "export");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ outcome: "success" });
  });

  it("is limited to people who may export", async () => {
    expect((await h.viewer.get(`/api/models/${id}/versions/1/report?format=json`)).status).toBe(403);
  });
});
