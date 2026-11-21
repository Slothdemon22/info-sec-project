import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { dedupe, latencyRow, quantile, readRecords, renderResults, roleMatrix, summarizeSuites, type ResultsInput, type StoredRecord } from "./helpers/evidenceReport";

const rec = (over: Partial<StoredRecord> = {}): StoredRecord => ({ id: "X-1", suite: "T1", input: "in", expected: "exp", actual: "act", evidence: "ev", pass: true, ...over });

describe("quantile and latency rows", () => {
  it("uses the nearest-rank method", () => {
    const v = [5, 1, 4, 2, 3, 10, 9, 8, 7, 6];
    expect(quantile(v, 0.5)).toBe(5);
    expect(quantile(v, 0.95)).toBe(10);
    expect(quantile(v, 0)).toBe(1);
    expect(quantile([7], 0.95)).toBe(7);
    expect(quantile([], 0.5)).toBe(0);
  });
  it("rounds to two decimals and reports the maximum", () => {
    expect(latencyRow("op", [1.2345, 2, 3])).toEqual({ operation: "op", samples: 3, p50: 2, p95: 3, max: 3 });
    expect(latencyRow("none", [])).toEqual({ operation: "none", samples: 0, p50: 0, p95: 0, max: 0 });
  });
});

describe("records", () => {
  it("keeps the last record for an id, so a re-run does not count twice", () => {
    const rows = dedupe([rec({ pass: false }), rec({ pass: true }), rec({ id: "X-2" })]);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.id === "X-1")!.pass).toBe(true);
  });
  it("counts passes and failures per suite, in natural order", () => {
    const s = summarizeSuites([rec({ suite: "T10" }), rec({ suite: "T2", pass: false }), rec({ suite: "T2" })]);
    expect(s.map((x) => x.suite)).toEqual(["T2", "T10"]);
    expect(s[0]).toEqual({ suite: "T2", total: 2, passed: 1, failed: 1 });
  });
  it("reads every .jsonl file in a folder and ignores the rest", () => {
    const dir = mkdtempSync(join(tmpdir(), "ev-"));
    writeFileSync(join(dir, "a.jsonl"), `${JSON.stringify(rec())}\n\n${JSON.stringify(rec({ id: "X-2" }))}\n`);
    writeFileSync(join(dir, "note.txt"), "not evidence");
    expect(readRecords(dir).map((r) => r.id)).toEqual(["X-1", "X-2"]);
    expect(readRecords(join(dir, "missing"))).toEqual([]);
    rmSync(dir, { recursive: true });
  });
  it("lays the role matrix out as one row per endpoint", () => {
    const m = roleMatrix([
      rec({ suite: "T4", id: "T4-anon-GET-/api/users", actual: "401" }),
      rec({ suite: "T4", id: "T4-viewer-GET-/api/users", actual: "403" }),
      rec({ suite: "T4", id: "T4-admin-GET-/api/users", actual: "200" }),
      rec({ suite: "T4", id: "T4-analyst-GET-/api/users", actual: "403", pass: false }),
    ]);
    expect(m.header).toEqual(["Endpoint", "anon", "admin", "analyst", "viewer"]);
    expect(m.rows).toEqual([["GET /api/users", "401", "200", "403 ✗", "403"]]);
  });
});

const input = (records: StoredRecord[]): ResultsInput => ({
  meta: { generatedAt: "2026-11-28T10:00:00Z", commit: "abc1234", node: "v22.0.0", rulesetVersion: "1.1.0" },
  tests: { files: 3, total: 10, passed: 10, failed: 0 },
  records,
  evaluation: { cases: 12, expected: 31, tp: 30, fp: 2, fn: 1, precision: 0.9375, recall: 0.9677, f1: 0.952, goodModels: 4, falsePositivesOnGoodModels: 0, misses: ["E api in conflicting-controls.json"], extras: [] },
  latency: [latencyRow("GET /api/health", [1, 2, 3])],
  engineLatency: [latencyRow("10 components", [0.1, 0.2])],
  coverage: [{ area: "Engine", lines: 100, statements: 100, functions: 100, branches: 93.9 }],
});

describe("renderResults", () => {
  it("has every required section and the figures it was given", () => {
    const text = renderResults(input([rec(), rec({ suite: "T4", id: "T4-admin-GET-/x", actual: "200" })]));
    for (const h of ["# Test results and evidence", "## Summary", "## Required tests", "## Evidence records", "## T4 role permission matrix", "## False positives and false negatives", "## Latency", "## Coverage"]) expect(text).toContain(h);
    expect(text).toContain("10 of 10 passed in 3 files");
    expect(text).toContain("93.8%");
    expect(text).toContain("E api in conflicting-controls.json");
    expect(text).toContain("`abc1234`");
    expect(text).not.toContain("### Failures");
  });
  it("lists a failed record by name and says so in the summary", () => {
    const text = renderResults(input([rec({ id: "BAD-1", pass: false })]));
    expect(text).toContain("### Failures");
    expect(text).toContain("BAD-1");
    expect(text).toContain("**1 failed**");
  });
  it("cannot break the table with a pipe or a new line in a value", () => {
    const text = renderResults(input([rec({ input: "a | b\nc" })]));
    const row = text.split("\n").find((l) => l.startsWith("| X-1"))!;
    expect(row.split(/(?<!\\)\|/).length).toBe(9);
    expect(row).toContain("a \\| b c");
  });
});

describe("the committed results", () => {
  const path = resolve(import.meta.dirname, "../docs/evidence/RESULTS.md");
  const json = resolve(import.meta.dirname, "../docs/evidence/results.json");

  it("exist, name the suites the project requires and show no failures", () => {
    expect(existsSync(path)).toBe(true);
    const text = readFileSync(path, "utf8");
    for (const suite of ["T1", "T2", "T3", "T4", "T5", "T6", "T-final"]) expect(text, suite).toMatch(new RegExp(`\\| ${suite} \\|`));
    expect(text).not.toContain("### Failures");
    const data = JSON.parse(readFileSync(json, "utf8")) as { tests: { failed: number }; records: Array<{ pass: boolean }>; evaluation: { precision: number; recall: number } };
    expect(data.tests.failed).toBe(0);
    expect(data.records.every((r) => r.pass)).toBe(true);
    expect(data.evaluation.recall).toBeGreaterThan(0.9);
    expect(data.evaluation.precision).toBeGreaterThan(0.85);
  });

  it("keep no personal or secret data", () => {
    const text = readFileSync(path, "utf8") + readFileSync(json, "utf8");
    expect(text).not.toMatch(/@[a-z0-9-]+\.[a-z]{2,}/i);
    expect(text).not.toMatch(/ghp_|github_pat_|sid=[A-Za-z0-9_-]{20,}/);
  });
});
