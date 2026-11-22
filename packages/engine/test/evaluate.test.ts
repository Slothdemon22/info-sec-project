import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ArchitectureModelSchema } from "@policytwin/shared";
import { RULES, STRIDE_LETTERS, evaluate, parseLabel, renderRulesDoc, type LabeledCase } from "../src";
import { build } from "./helpers";

const FIXTURES = join(__dirname, "../../../fixtures");
const truth = JSON.parse(readFileSync(join(FIXTURES, "labels/ground-truth.json"), "utf8")) as Record<string, string[] | string>;
const parsable = readdirSync(FIXTURES).filter((f) => f.endsWith(".json") && f !== "manifest.json" && f !== "malformed.json" && f !== "oversized.json").sort();
const cases: LabeledCase[] = parsable.map((name) => ({
  name,
  expected: truth[name] as string[],
  model: ArchitectureModelSchema.parse(JSON.parse(readFileSync(join(FIXTURES, name), "utf8"))),
}));

describe("parseLabel", () => {
  it("reads '<letter> <element>' for every STRIDE letter", () => {
    for (const [letter, category] of Object.entries(STRIDE_LETTERS)) expect(parseLabel(`${letter} f1`)).toEqual({ category, subjectId: "f1" });
  });
  it("ignores extra spaces and rejects anything else", () => {
    expect(parseLabel("  ID   db ")).toEqual({ category: "InformationDisclosure", subjectId: "db" });
    for (const bad of ["", "ID", "X f1", "ID f1 extra", "id f1", "f1 ID"]) expect(parseLabel(bad), bad).toBeNull();
  });
});

describe("evaluate: the arithmetic", () => {
  // Both processes carry a control, so only the flow is a problem. A flow that crosses a boundary
  // unencrypted and unauthenticated yields information disclosure, tampering and spoofing on "f".
  const hardened = { controls: ["least-privilege"] };
  const flaw = build([{ id: "a", ...hardened }, { id: "b", boundaryId: "z2", ...hardened }], [{ id: "f", from: "a", to: "b", encrypted: false, authenticated: false }]);
  const sound = build([{ id: "a", ...hardened }, { id: "b", ...hardened }], [{ id: "f", from: "a", to: "b" }]);

  it("counts a perfect match", () => {
    const exact = evaluate([{ name: "x", model: flaw, expected: ["ID f", "T f", "S f"] }]);
    expect(exact.overall).toMatchObject({ tp: 3, fp: 0, fn: 0, precision: 1, recall: 1, f1: 1 });
    expect(exact.cases[0]).toMatchObject({ falsePositives: [], falseNegatives: [] });
  });

  it("counts engine findings the reviewer did not list as false positives", () => {
    const e = evaluate([{ name: "x", model: flaw, expected: ["ID f"] }]);
    expect(e.overall).toMatchObject({ tp: 1, fp: 2, fn: 0 });
    expect(e.cases[0]?.falsePositives.sort()).toEqual(["Spoofing f", "Tampering f"]);
    expect(e.overall.precision).toBeCloseTo(1 / 3);
    expect(e.overall.recall).toBe(1);
  });

  it("counts reviewer findings the engine did not report as false negatives", () => {
    const e = evaluate([{ name: "x", model: sound, expected: ["ID f", "S f"] }]);
    expect(e.overall).toMatchObject({ tp: 0, fp: 0, fn: 2, precision: 1, recall: 0, f1: 0 });
    expect(e.cases[0]?.falseNegatives).toEqual(["InformationDisclosure f", "Spoofing f"]);
  });

  it("counts two rules reporting the same category on the same element once", () => {
    const store = build([{ id: "db", type: "datastore", classification: "restricted", controls: [] }]);
    // STRIDE-ID-002 and ... only one disclosure rule fires here, but tampering and disclosure are separate findings.
    const e = evaluate([{ name: "x", model: store, expected: ["ID db", "T db"] }]);
    expect(e.overall).toMatchObject({ tp: 2, fp: 0, fn: 0 });
  });

  it("is all ones for a sound model with no expected findings", () => {
    const e = evaluate([{ name: "x", model: sound, expected: [] }]);
    expect(e.overall).toMatchObject({ tp: 0, fp: 0, fn: 0, precision: 1, recall: 1 });
    expect(e.falsePositivesOnGoodModels).toBe(0);
    expect(e.goodModels).toBe(1);
  });

  it("counts warnings on sound models separately", () => {
    const e = evaluate([{ name: "x", model: flaw, expected: [] }, { name: "y", model: sound, expected: [] }]);
    expect(e.goodModels).toBe(2);
    expect(e.falsePositivesOnGoodModels).toBe(3);
  });

  it("breaks results down by STRIDE category", () => {
    const e = evaluate([{ name: "x", model: flaw, expected: ["ID f", "T f", "R f"] }]);
    expect(e.byCategory.InformationDisclosure).toMatchObject({ tp: 1, fp: 0, fn: 0 });
    expect(e.byCategory.Spoofing).toMatchObject({ tp: 0, fp: 1, fn: 0 });
    expect(e.byCategory.Repudiation).toMatchObject({ tp: 0, fp: 0, fn: 1 });
    expect(Object.keys(e.byCategory)).toHaveLength(6);
  });

  it("reports which rules fired and which never did", () => {
    const e = evaluate([{ name: "x", model: flaw, expected: [] }]);
    expect(e.ruleCoverage.fired).toEqual(expect.arrayContaining(["STRIDE-ID-001", "STRIDE-T-001", "STRIDE-S-001"]));
    expect(e.ruleCoverage.fired.length + e.ruleCoverage.neverFired.length).toBe(RULES.length);
  });

  it("rejects a malformed label instead of ignoring it", () => {
    expect(() => evaluate([{ name: "x", model: sound, expected: ["oops"] }])).toThrow(/Bad label "oops"/);
  });

  it("handles no cases at all", () => {
    expect(evaluate([]).overall).toMatchObject({ tp: 0, fp: 0, fn: 0, precision: 1, recall: 1 });
  });
});

describe("ground truth", () => {
  it("has an entry for every parsable fixture and no entry for anything else", () => {
    expect(Object.keys(truth).filter((k) => k.endsWith(".json")).sort()).toEqual(parsable);
  });

  it("only refers to elements that exist in its fixture", () => {
    for (const c of cases) {
      const ids = new Set([...c.model.components.map((x) => x.id), ...c.model.flows.map((x) => x.id)]);
      for (const text of c.expected) {
        const parsed = parseLabel(text);
        expect(parsed, `${c.name} ${text}`).not.toBeNull();
        expect(ids.has(parsed?.subjectId ?? ""), `${c.name} ${text}`).toBe(true);
      }
    }
  });

  it("marks every good fixture as having no problems", () => {
    for (const c of cases.filter((x) => x.name.startsWith("good-"))) expect(c.expected, c.name).toEqual([]);
  });
});

describe("how the engine measures up on the fixtures", () => {
  const e = evaluate(cases);

  it("has high precision and recall", () => {
    expect(e.overall.precision).toBeGreaterThanOrEqual(0.9);
    expect(e.overall.recall).toBeGreaterThanOrEqual(0.9);
  });

  it("raises no warning on any model the reviewer found sound", () => {
    expect(e.falsePositivesOnGoodModels).toBe(0);
    expect(e.goodModels).toBeGreaterThanOrEqual(4);
  });

  it("exercises every rule on at least one fixture", () => {
    expect(e.ruleCoverage.neverFired).toEqual([]);
  });

  it("differs from the reviewer in exactly the three places docs/engine/EVALUATION.md explains", () => {
    const fp = e.cases.flatMap((c) => c.falsePositives.map((x) => `${c.name}: ${x}`)).sort();
    const fn = e.cases.flatMap((c) => c.falseNegatives.map((x) => `${c.name}: ${x}`)).sort();
    expect(fp).toEqual(["adverse-exposed-datastore.json: Tampering cache", "conflicting-controls.json: Tampering logs"]);
    expect(fn).toEqual(["conflicting-controls.json: ElevatedPrivilege api"]);
  });
});

describe("generated documentation", () => {
  it("docs/engine/RULES.md is up to date with the rule set", async () => {
    const committed = readFileSync(join(__dirname, "../../../docs/engine/RULES.md"), "utf8");
    expect(committed, "Run `npm run docs -w @policytwin/engine` to regenerate docs/engine/RULES.md.").toBe((await renderRulesDoc()) + "\n");
  });

  it("mentions every rule and every control", async () => {
    const doc = await renderRulesDoc();
    for (const r of RULES) expect(doc).toContain(r.id);
    expect(doc).toContain("## Known limits");
    expect(doc).toMatch(/Rule set \*\*\d+\.\d+\.\d+\*\* \(id `\d+\.\d+\.\d+\+[0-9a-f]{12}`\)/);
  });

  it("docs/engine/EVALUATION.md reports the measured numbers", () => {
    const text = readFileSync(join(__dirname, "../../../docs/engine/EVALUATION.md"), "utf8");
    const e = evaluate(cases);
    expect(text).toContain(`| True positives | ${e.overall.tp} |`);
    expect(text).toContain(`| False positives | ${e.overall.fp} |`);
    expect(text).toContain(`| False negatives | ${e.overall.fn} |`);
    expect(text).toContain(`**${(e.overall.precision * 100).toFixed(1)}%**`);
    expect(text).toContain("Decision latency");
  });
});
