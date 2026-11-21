// Owner: account 4. Usage: npm run evidence
// Runs every test with coverage, collects the evidence the tests recorded, measures false
// positives and negatives and latency, and writes docs/evidence/RESULTS.md and results.json.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { analyzeModel, evaluate, RULESET_VERSION, type LabeledCase } from "@policytwin/engine";
import { ArchitectureModelSchema } from "@policytwin/shared";
import { riskyModel, ringModel, goodModel } from "../tests/helpers/factories";
import { startHarness } from "../tests/helpers/harness";
import { latencyRow, readRecords, renderResults, type CoverageRow, type LatencyRow, type ResultsInput } from "../tests/helpers/evidenceReport";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = resolve(ROOT, "tests/evidence/out");
const DOCS = resolve(ROOT, "docs/evidence");
const FIXTURES = resolve(ROOT, "fixtures");

function runTests(): { tests: ResultsInput["tests"]; coverage: CoverageRow[] } {
  rmSync(OUT, { recursive: true, force: true });
  const report = resolve(ROOT, "coverage/results.json");
  mkdirSync(dirname(report), { recursive: true });
  const r = spawnSync("npx", [
    "vitest", "run", "--reporter=json", `--outputFile=${report}`, "--coverage", "--coverage.reporter=json-summary", "--coverage.reportsDirectory=coverage",
    "--coverage.include=packages/engine/src/**", "--coverage.include=packages/server/src/**", "--coverage.include=packages/shared/src/**",
  ], { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"], encoding: "utf8" });
  if (r.error) throw r.error;
  const json = JSON.parse(readFileSync(report, "utf8")) as { numTotalTests: number; numPassedTests: number; numFailedTests: number; testResults: unknown[] };
  const summary = JSON.parse(readFileSync(resolve(ROOT, "coverage/coverage-summary.json"), "utf8")) as Record<string, Record<"lines" | "statements" | "functions" | "branches", { total: number; covered: number }>>;
  const area = (prefix: string, name: string): CoverageRow => {
    const files = Object.entries(summary).filter(([f]) => f.includes(prefix));
    // Add up covered and total counts over the files, so a big file weighs more than a tiny one.
    const sum = (k: "lines" | "statements" | "functions" | "branches") => {
      const covered = files.reduce((n, [, v]) => n + v[k].covered, 0);
      const total = files.reduce((n, [, v]) => n + v[k].total, 0);
      return total === 0 ? 100 : Math.round((covered / total) * 1000) / 10;
    };
    return { area: name, lines: sum("lines"), statements: sum("statements"), functions: sum("functions"), branches: sum("branches") };
  };
  return {
    tests: { files: json.testResults.length, total: json.numTotalTests, passed: json.numPassedTests, failed: json.numFailedTests },
    coverage: [area("/packages/engine/src/", "Engine (packages/engine/src)"), area("/packages/server/src/", "Server (packages/server/src)"), area("/packages/shared/src/", "Shared (packages/shared/src)")],
  };
}

function measureEvaluation(): ResultsInput["evaluation"] {
  const truth = JSON.parse(readFileSync(resolve(FIXTURES, "labels/ground-truth.json"), "utf8")) as Record<string, string[] | string>;
  const files = Object.keys(truth).filter((k) => k.endsWith(".json"));
  const cases: LabeledCase[] = files.map((name) => ({ name, expected: truth[name] as string[], model: ArchitectureModelSchema.parse(JSON.parse(readFileSync(resolve(FIXTURES, name), "utf8"))) }));
  const ev = evaluate(cases);
  return {
    cases: cases.length,
    expected: ev.overall.tp + ev.overall.fn,
    tp: ev.overall.tp, fp: ev.overall.fp, fn: ev.overall.fn,
    precision: ev.overall.precision, recall: ev.overall.recall, f1: ev.overall.f1,
    goodModels: ev.goodModels, falsePositivesOnGoodModels: ev.falsePositivesOnGoodModels,
    misses: ev.cases.flatMap((c) => c.falseNegatives.map((x) => `${x} in ${c.name}`)),
    extras: ev.cases.flatMap((c) => c.falsePositives.map((x) => `${x} in ${c.name}`)),
  };
}

const time = async (fn: () => unknown | Promise<unknown>, n: number): Promise<number[]> => {
  const out: number[] = [];
  await fn(); // warm up
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    await fn();
    out.push(performance.now() - t0);
  }
  return out;
};

async function measureLatency(): Promise<{ api: LatencyRow[]; engine: LatencyRow[] }> {
  const engine: LatencyRow[] = [];
  for (const n of [10, 100, 500]) {
    const m = ringModel(n);
    engine.push(latencyRow(`${n} components, ${n} flows`, await time(() => analyzeModel(m), 30)));
  }
  const h = await startHarness();
  try {
    const small = (await h.analyst.post("/api/models", { name: "lat-small", body: goodModel() })).body.id as string;
    const big = (await h.analyst.post("/api/models", { name: "lat-big", body: ringModel(200) })).body.id as string;
    const risky = (await h.analyst.post("/api/models", { name: "lat-risky", body: riskyModel() })).body.id as string;
    await h.analyst.post(`/api/models/${risky}/analysis`, {});
    const api: LatencyRow[] = [
      latencyRow("GET /api/health", await time(() => h.analyst.get("/api/health"), 40)),
      latencyRow("GET /api/models", await time(() => h.analyst.get("/api/models"), 40)),
      latencyRow("POST analysis, 3 components", await time(() => h.analyst.post(`/api/models/${small}/analysis`, {}), 25)),
      latencyRow("POST analysis, 200 components", await time(() => h.analyst.post(`/api/models/${big}/analysis`, {}), 15)),
      latencyRow("GET report (Markdown)", await time(() => h.analyst.get(`/api/models/${risky}/versions/1/report?format=md`), 25)),
    ];
    return { api, engine };
  } finally {
    await h.close();
  }
}

const tests = runTests();
const records = readRecords(OUT);
const { api, engine } = await measureLatency();
const input: ResultsInput = {
  meta: { generatedAt: new Date().toISOString().replace(/\.\d+Z$/, "Z"), commit: execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim(), node: process.version, rulesetVersion: RULESET_VERSION },
  tests: tests.tests, records, evaluation: measureEvaluation(), latency: api, engineLatency: engine, coverage: tests.coverage,
};
mkdirSync(DOCS, { recursive: true });
writeFileSync(resolve(DOCS, "RESULTS.md"), renderResults(input));
writeFileSync(resolve(DOCS, "results.json"), `${JSON.stringify({ meta: input.meta, tests: input.tests, evaluation: input.evaluation, latency: input.latency, engineLatency: input.engineLatency, coverage: input.coverage, records: input.records.map(({ at, ...r }) => (void at, r)) }, null, 2)}\n`);
console.log(`Wrote docs/evidence/RESULTS.md: ${input.tests.passed}/${input.tests.total} tests, ${input.records.length} evidence records, precision ${(input.evaluation.precision * 100).toFixed(1)}%, recall ${(input.evaluation.recall * 100).toFixed(1)}%.`);
process.exit(input.tests.failed > 0 || input.records.some((r) => !r.pass) ? 1 : 0);
