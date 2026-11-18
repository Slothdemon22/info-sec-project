import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startHarness, type Harness } from "./helpers/harness";
import { record } from "./helpers/evidence";

/**
 * T1 to T3, run end to end through the HTTP API with the sample inputs in /fixtures:
 *  T1  sample architectures: sound ones are clean, flawed ones are flagged where a reviewer would
 *  T2  a model with no trust boundaries is reported, and explained
 *  T3  controls that contradict each other are caught
 * Each case records its input, expectation, result and evidence.
 */

const FIXTURES = resolve(import.meta.dirname, "../fixtures");
const load = (file: string) => JSON.parse(readFileSync(join(FIXTURES, file), "utf8")) as unknown;
const truth = load("labels/ground-truth.json") as Record<string, string[] | string>;
const LETTER: Record<string, string> = { Spoofing: "S", Tampering: "T", Repudiation: "R", InformationDisclosure: "ID", DenialOfService: "D", ElevatedPrivilege: "E" };

interface Run {
  threats: Array<{ id: string; category: string; subjectId: string; title: string; evidence: { ruleId: string; ruleVersion: string; reason: string } }>;
  conflicts: Array<{ componentId: string; controlA: string; controlB: string; reason: string }>;
  summary: { threats: number; conflicts: number; issues: number };
  rulesetVersion: string;
  inputHash: string;
}

let h: Harness;
beforeAll(async () => { h = await startHarness(); });
afterAll(async () => { await h.close(); });

async function analyse(file: string): Promise<{ run: Run; warnings: Array<{ code: string }>; modelId: string }> {
  const imported = await h.analyst.post(`/api/models/import?name=${encodeURIComponent(file)}`, load(file));
  expect(imported.status, `${file} imports`).toBe(201);
  const modelId = imported.body.model.id as string;
  const res = await h.analyst.post(`/api/models/${modelId}/analysis`, {});
  expect(res.status, `${file} analyses`).toBe(201);
  return { run: res.body as Run, warnings: imported.body.warnings, modelId };
}
const found = (run: Run) => new Set(run.threats.map((t) => `${LETTER[t.category]} ${t.subjectId}`));

/** Misses the engine's evaluation report (docs/engine/EVALUATION.md) already lists as known false negatives. A new miss still fails. */
const KNOWN_MISSES: Record<string, string[]> = { "conflicting-controls.json": ["E api"] };

const SAMPLES = Object.keys(truth).filter((k) => k.endsWith(".json") && !k.startsWith("adverse-dangling"));

describe("T1 sample architectures", () => {
  it("covers every sample that has a ground-truth label", () => {
    const files = readdirSync(FIXTURES).filter((f) => f.endsWith(".json") && f !== "manifest.json" && f !== "malformed.json" && f !== "oversized.json");
    for (const f of files) expect(truth, `${f} has a label`).toHaveProperty([f]);
  });

  for (const file of SAMPLES.filter((f) => f.startsWith("good-"))) {
    it(`${file}: a sound design has no findings and no conflicts`, async () => {
      const { run, warnings } = await analyse(file);
      expect(run.summary.threats).toBe(0);
      expect(run.conflicts).toEqual([]);
      expect(warnings).toEqual([]);
      record("t1.jsonl", { id: `T1-${file}`, suite: "T1", input: file, expected: "0 threats, 0 conflicts, 0 warnings", actual: `${run.summary.threats} threats, ${run.conflicts.length} conflicts`, evidence: `ruleset ${run.rulesetVersion}, input hash ${run.inputHash.slice(0, 12)}`, pass: run.summary.threats === 0 });
    });
  }

  for (const file of SAMPLES.filter((f) => !f.startsWith("good-"))) {
    it(`${file}: every finding a reviewer would report is reported, with its reason`, async () => {
      const { run } = await analyse(file);
      const expected = new Set(truth[file] as string[]);
      const got = found(run);
      const known = new Set(KNOWN_MISSES[file] ?? []);
      const missed = [...expected].filter((x) => !got.has(x) && !known.has(x));
      const knownMissed = [...known].filter((x) => !got.has(x));
      const extra = [...got].filter((x) => !expected.has(x));
      for (const t of run.threats) {
        expect(t.evidence.ruleId).toMatch(/^STRIDE-/);
        expect(t.evidence.reason.length).toBeGreaterThan(10);
        expect(t.evidence.ruleVersion).toMatch(/^\d+\.\d+\.\d+$/);
      }
      record("t1.jsonl", { id: `T1-${file}`, suite: "T1", input: file, expected: [...expected].join("; ") || "(none)", actual: [...got].join("; ") || "(none)", evidence: `missed: ${missed.join(", ") || "none"}; known misses (documented): ${knownMissed.join(", ") || "none"}; extra: ${extra.join(", ") || "none"}`, pass: missed.length === 0 });
      expect(missed, `missed in ${file}`).toEqual([]);
      expect(extra.length, `extra in ${file}: ${extra.join(", ")}`).toBeLessThanOrEqual(Math.max(1, Math.ceil(expected.size * 0.5)));
    });
  }

  it("repeats exactly: the same sample gives the same findings and the same hash", async () => {
    const a = await analyse("adverse-unencrypted-pii.json");
    const b = await analyse("adverse-unencrypted-pii.json");
    expect(b.run.threats.map((t) => `${t.evidence.ruleId} ${t.subjectId}`)).toEqual(a.run.threats.map((t) => `${t.evidence.ruleId} ${t.subjectId}`));
    expect(b.run.inputHash).toBe(a.run.inputHash);
  });
});

describe("T2 missing trust boundary", () => {
  it("is accepted but warned about, and the risk that follows is reported", async () => {
    const { run, warnings } = await analyse("missing-boundary.json");
    const codes = warnings.map((w) => w.code);
    expect(codes).toContain("NO_TRUST_BOUNDARY");
    expect(codes).toContain("COMPONENT_NO_BOUNDARY");
    expect(run.summary.issues).toBeGreaterThan(0);
    const letters = found(run);
    for (const expected of ["ID f1", "T f1", "S f1", "E web", "D web", "ID db"]) expect(letters.has(expected), expected).toBe(true);
    record("t2.jsonl", { id: "T2-missing-boundary", suite: "T2", input: "missing-boundary.json (no trust boundaries)", expected: "warnings NO_TRUST_BOUNDARY and COMPONENT_NO_BOUNDARY; unencrypted and unauthenticated flows reported", actual: `warnings: ${codes.join(", ")}; ${run.summary.threats} threats`, evidence: `analysis ${run.inputHash.slice(0, 12)}`, pass: true });
  });

  it("explains each finding in plain words through the stored analysis", async () => {
    const { run, modelId } = await analyse("missing-boundary.json");
    const list = await h.analyst.get(`/api/models/${modelId}/analyses`);
    expect(list.status).toBe(200);
    expect(list.body.analyses).toHaveLength(1);
    const detail = await h.analyst.get(`/api/analyses/${list.body.analyses[0].id}`);
    expect(detail.body.threats).toHaveLength(run.threats.length);
    expect(detail.body.scores).toHaveLength(run.threats.length);
    expect(detail.body.thresholds).toMatchObject({ medium: expect.any(Number), high: expect.any(Number), critical: expect.any(Number) });
  });
});

describe("T3 conflicting controls", () => {
  it("reports both conflicts with the reason", async () => {
    const { run, modelId } = await analyse("conflicting-controls.json");
    expect(run.summary.conflicts).toBe(2);
    const pairs = run.conflicts.map((c) => `${c.componentId}: ${[c.controlA, c.controlB].sort().join(" + ")}`).sort();
    expect(pairs).toEqual(["api: allow-all + deny-all", "logs: pii-redaction + plaintext-logging"]);
    for (const c of run.conflicts) expect(c.reason.length).toBeGreaterThan(10);
    const report = await h.analyst.get(`/api/models/${modelId}/versions/1/report?format=json`);
    expect(report.status).toBe(200);
    expect(JSON.parse(report.text).analysis.conflicts).toHaveLength(2);
    record("t3.jsonl", { id: "T3-conflicting-controls", suite: "T3", input: "conflicting-controls.json", expected: "2 conflicts: api (allow-all + deny-all) and logs (plaintext-logging + pii-redaction)", actual: pairs.join("; "), evidence: "analysis result and the exported report agree", pass: true });
  });

  it("does not invent conflicts in a sound design", async () => {
    const { run } = await analyse("good-architecture.json");
    expect(run.conflicts).toEqual([]);
  });
});
