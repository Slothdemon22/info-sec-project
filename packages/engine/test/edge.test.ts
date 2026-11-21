import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ArchitectureModelSchema, type ArchitectureModel } from "@policytwin/shared";
import {
  DEFAULT_THRESHOLDS, RULESET_VERSION, analyzeModel, describeSubject, diffModels, explainModel, generateThreats, riskDelta,
  validateModel, worstSeverity,
} from "../src";
import { build } from "./helpers";
import { deepFreeze, syntheticModel } from "./synthetic";

const fixture = (file: string) => ArchitectureModelSchema.parse(JSON.parse(readFileSync(join(__dirname, "../../../fixtures", file), "utf8")));

describe("analyzeModel", () => {
  it("runs the whole pipeline and reports the rule set it used", () => {
    const a = analyzeModel(fixture("missing-boundary.json"));
    expect(a.rulesetVersion).toBe(RULESET_VERSION);
    expect(a.thresholds).toEqual(DEFAULT_THRESHOLDS);
    expect(a.issues.length).toBeGreaterThan(0);
    expect(a.threats.length).toBeGreaterThan(0);
    expect(a.scores).toHaveLength(a.threats.length);
    expect(a.residual).toHaveLength(a.threats.length);
    expect(a.residualSummary.threats).toBe(a.threats.length);
    expect(a.maxScore).toBe(Math.max(...a.scores.map((s) => s.score)));
    expect(worstSeverity(a)).toBe("critical");
  });

  it("is clean for a good architecture", () => {
    const a = analyzeModel(fixture("good-microservices.json"));
    expect(a).toMatchObject({ issues: [], threats: [], conflicts: [], maxScore: 0 });
    expect(worstSeverity(a)).toBeNull();
  });

  it("leaves out disabled rules everywhere, including residual risk", () => {
    const m = fixture("missing-boundary.json");
    const all = analyzeModel(m);
    const without = analyzeModel(m, { disabledRules: ["STRIDE-ID-001", "STRIDE-T-001"] });
    expect(without.threats.length).toBeLessThan(all.threats.length);
    expect(without.threats.some((t) => ["STRIDE-ID-001", "STRIDE-T-001"].includes(t.evidence.ruleId))).toBe(false);
    expect(without.residual).toHaveLength(without.threats.length);
  });

  it("uses the thresholds it is given and refuses invalid ones", () => {
    const m = fixture("adverse-unencrypted-pii.json");
    expect(analyzeModel(m, { thresholds: { medium: 2, high: 3, critical: 4 } }).scores.every((s) => s.severity === "critical")).toBe(true);
    expect(() => analyzeModel(m, { thresholds: { medium: 9, high: 3, critical: 1 } })).toThrow(/Invalid risk thresholds/);
  });

  it("reports conflicts with the component they are on", () => {
    expect(analyzeModel(fixture("conflicting-controls.json")).conflicts.map((c) => c.componentId)).toEqual(["api", "logs"]);
  });
});

describe("odd but valid input", () => {
  it("handles an empty model", () => {
    const empty = build([], [], []);
    expect(analyzeModel(empty)).toMatchObject({ threats: [], scores: [], maxScore: 0 });
    expect(explainModel(empty)).toEqual([]);
    expect(diffModels(empty, empty).identical).toBe(true);
    expect(riskDelta(empty, empty).verdict).toBe("unchanged");
  });

  it("handles a single component with no flows", () => {
    const one = build([{ id: "only", controls: [] }], [], ["z1"]);
    expect(validateModel(one).map((i) => i.code)).toEqual(["ORPHAN_COMPONENT"]);
    expect(generateThreats(one).map((t) => t.evidence.ruleId)).toEqual(["STRIDE-E-001"]);
  });

  it("keeps names with markup, quotes and non-latin characters exactly as given", () => {
    const names = ['<script>alert("x")</script>', "名前 – Ünïcödé 🔒", "a'; DROP TABLE models;--", "line\nbreak", "x".repeat(120)];
    const m = ArchitectureModelSchema.parse({
      name: "weird",
      boundaries: [{ id: "z", name: names[0] }],
      components: names.map((name, i) => ({ id: `c${i}`, name: name.slice(0, 120), type: "datastore", boundaryId: "z", classification: "restricted", controls: [] })),
      flows: [],
    });
    const text = JSON.stringify(explainModel(m));
    expect(text).toContain("名前 – Ünïcödé 🔒");
    expect(describeSubject(m, "c0")).toContain('<script>alert("x")</script>'); // returned as data; the UI escapes it
    expect(generateThreats(m).length).toBeGreaterThan(0);
  });

  it("treats a model that mixes valid and dangling references without throwing", () => {
    const m = build([{ id: "a", boundaryId: "gone" }], [{ id: "f", from: "a", to: "nobody", encrypted: false }, { id: "g", from: "ghost", to: "a", authenticated: false }]);
    expect(() => analyzeModel(m)).not.toThrow();
    expect(() => explainModel(m)).not.toThrow();
    expect(validateModel(m).map((i) => i.code)).toEqual(expect.arrayContaining(["UNKNOWN_BOUNDARY", "FLOW_DANGLING"]));
  });

  it("does not choke on duplicate ids: it reports them and still analyses", () => {
    const comp = { id: "a", name: "A", type: "process" as const, boundaryId: "z1", classification: "internal" as const, controls: [] };
    const m: ArchitectureModel = { name: "dup", boundaries: [{ id: "z1", name: "Z" }], components: [comp, comp], flows: [] };
    expect(validateModel(m).map((i) => i.code)).toContain("DUPLICATE_ID");
    expect(() => analyzeModel(m)).not.toThrow();
  });
});

describe("input safety", () => {
  it("never modifies the model it is given", () => {
    const m = deepFreeze(structuredClone(fixture("adverse-weak-process.json")));
    expect(() => {
      analyzeModel(m);
      explainModel(m);
      validateModel(m);
      diffModels(m, m);
      riskDelta(m, m);
    }).not.toThrow(); // writing to a frozen object throws in strict mode
  });

  it("gives equal results for equal models, whatever their object key order", () => {
    const a = fixture("adverse-exposed-datastore.json");
    const reordered = JSON.parse(JSON.stringify(a, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v)));
    expect(generateThreats(ArchitectureModelSchema.parse(reordered))).toEqual(generateThreats(a));
  });
});

describe("size limits of the schema", () => {
  it("analyses a model at the limit (500 components, 2000 flows) without trouble", () => {
    const big = syntheticModel(7, { components: 500, flows: 2000, boundaries: 10 });
    expect(big.components).toHaveLength(500);
    const a = analyzeModel(big);
    expect(a.threats.length).toBeGreaterThan(0);
    expect(explainModel(big).length).toBe(a.threats.length);
  });
});
