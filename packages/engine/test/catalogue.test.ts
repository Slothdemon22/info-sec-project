import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ArchitectureModelSchema, STRIDE, type ArchitectureModel } from "@policytwin/shared";
import {
  AT_REST_CONTROLS, AUDIT_CONTROLS, AVAILABILITY_CONTROLS, CONTROLS, CONTROL_EFFECT, DOS_CONTROLS, INTEGRITY_CONTROLS,
  PRIVILEGE_CONTROLS, RULES, RULE_CONTROLS, describeControl, generateThreats, isKnownControl, mapControls, unknownControls,
} from "../src";
import { build } from "./helpers";

const fixture = (file: string) => ArchitectureModelSchema.parse(JSON.parse(readFileSync(join(__dirname, "../../../fixtures", file), "utf8")));
const FIXTURES = ["missing-boundary.json", "conflicting-controls.json", "adverse-unencrypted-pii.json", "adverse-no-authentication.json", "adverse-exposed-datastore.json", "adverse-weak-process.json"];

describe("catalogue contents", () => {
  it("has unique, lowercase-hyphenated ids", () => {
    const ids = CONTROLS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/);
  });

  it("describes every control and points to where to read more", () => {
    for (const c of CONTROLS) {
      expect(c.name.length, c.id).toBeGreaterThan(3);
      expect(c.description.length, c.id).toBeGreaterThan(30);
      expect(c.references.length, c.id).toBeGreaterThan(0);
      expect(Object.keys(c.effect).length, c.id).toBeGreaterThan(0);
    }
  });

  it("uses real STRIDE categories and reductions strictly between 0 and 1", () => {
    for (const c of CONTROLS) {
      for (const [category, value] of Object.entries(c.effect)) {
        expect(STRIDE as readonly string[], `${c.id} ${category}`).toContain(category);
        expect(value).toBeGreaterThan(0);
        expect(value).toBeLessThan(1);
      }
    }
  });

  it("covers every STRIDE category with at least two controls", () => {
    for (const category of STRIDE) expect(CONTROLS.filter((c) => c.effect[category]).length, category).toBeGreaterThanOrEqual(2);
  });

  it("derives the effect table from the catalogue", () => {
    expect(Object.keys(CONTROL_EFFECT).sort()).toEqual(CONTROLS.map((c) => c.id).sort());
    expect(CONTROL_EFFECT.mfa).toEqual({ Spoofing: 0.5, ElevatedPrivilege: 0.2 });
  });

  it("recognizes its own ids and nothing else", () => {
    expect(isKnownControl("mfa")).toBe(true);
    expect(isKnownControl("made-up")).toBe(false);
    expect(describeControl("waf")?.name).toBe("Web application firewall");
    expect(describeControl("nope")).toBeUndefined();
  });

  it("knows every control the rules look for", () => {
    for (const list of [AT_REST_CONTROLS, AUDIT_CONTROLS, AVAILABILITY_CONTROLS, DOS_CONTROLS, INTEGRITY_CONTROLS, PRIVILEGE_CONTROLS]) {
      for (const id of list) expect(isKnownControl(id), id).toBe(true);
    }
  });

  it("knows every control used in the good fixtures", () => {
    for (const f of ["good-architecture.json", "good-microservices.json", "good-iot.json"]) expect(unknownControls(fixture(f)), f).toEqual([]);
  });
});

describe("unknownControls", () => {
  it("lists unknown ids once, sorted", () => {
    const m = build([{ id: "a", controls: ["zzz", "mfa", "aaa"] }, { id: "b", controls: ["zzz"] }]);
    expect(unknownControls(m)).toEqual(["aaa", "zzz"]);
  });
});

describe("rule to control mapping", () => {
  it("has a recommendation for every rule and none for a rule that does not exist", () => {
    for (const r of RULES) expect(RULE_CONTROLS[r.id]?.length, r.id).toBeGreaterThan(0);
    for (const id of Object.keys(RULE_CONTROLS)) expect(RULES.map((r) => r.id), id).toContain(id);
  });

  it("recommends only known controls", () => {
    for (const [rule, ids] of Object.entries(RULE_CONTROLS)) for (const id of ids) expect(isKnownControl(id), `${rule} ${id}`).toBe(true);
  });

  it("recommends controls that really lower that kind of threat", () => {
    for (const r of RULES) {
      for (const id of RULE_CONTROLS[r.id] ?? []) {
        // Every recommendation must help against the rule's STRIDE category, except the structural rule E-003.
        if (r.id === "STRIDE-E-003") continue;
        expect(describeControl(id)?.effect[r.category], `${r.id} ${id}`).toBeGreaterThan(0);
      }
    }
  });

  it("closes the gap: adding any recommended control removes the threat, for rules that read controls", () => {
    const controlRules = ["STRIDE-ID-002", "STRIDE-ID-004", "STRIDE-T-002", "STRIDE-R-001", "STRIDE-D-001", "STRIDE-D-002", "STRIDE-E-001", "STRIDE-E-002"];
    let checked = 0;
    for (const f of FIXTURES) {
      const model = fixture(f);
      for (const threat of generateThreats(model).filter((t) => controlRules.includes(t.evidence.ruleId))) {
        for (const control of RULE_CONTROLS[threat.evidence.ruleId] ?? []) {
          const fixed: ArchitectureModel = { ...model, components: model.components.map((c) => (c.id === threat.subjectId ? { ...c, controls: [...c.controls, control] } : c)) };
          const again = generateThreats(fixed).some((t) => t.evidence.ruleId === threat.evidence.ruleId && t.subjectId === threat.subjectId);
          expect(again, `${f} ${threat.evidence.ruleId} ${threat.subjectId} + ${control}`).toBe(false);
          checked += 1;
        }
      }
    }
    expect(checked).toBeGreaterThan(10);
  });
});

describe("mapControls", () => {
  it("separates what already helps from what is missing", () => {
    const m = build([{ id: "a", controls: ["tls"] }, { id: "b", boundaryId: "z2", controls: [] }], [{ id: "f", from: "a", to: "b", encrypted: false }]);
    const threats = generateThreats(m);
    const mapping = mapControls(m, threats);
    const disclosure = mapping.find((x) => x.ruleId === "STRIDE-ID-001");
    expect(disclosure).toBeDefined();
    expect(disclosure?.present).toEqual([{ id: "tls", name: "Transport encryption (TLS)" }]); // tls is on one end, so it counts
    expect(disclosure?.recommended).toEqual([{ id: "mtls", name: "Mutual TLS" }]); // tls is there, mtls is not
    expect(mapping).toHaveLength(threats.length);
  });

  it("recommends nothing that is already in place", () => {
    for (const f of FIXTURES) {
      const m = fixture(f);
      for (const x of mapControls(m, generateThreats(m))) {
        const presentIds = new Set(x.present.map((p) => p.id));
        for (const r of x.recommended) expect(presentIds.has(r.id), `${f} ${x.ruleId}`).toBe(false);
      }
    }
  });

  it("gives one entry per threat, in the same order", () => {
    const m = fixture("adverse-weak-process.json");
    const threats = generateThreats(m);
    expect(mapControls(m, threats).map((x) => x.threatId)).toEqual(threats.map((t) => t.id));
  });

  it("copes with a subject that does not exist and with unknown rules", () => {
    const m = build([{ id: "a" }]);
    const [x] = mapControls(m, [{ id: "T1", category: "Spoofing", subjectId: "ghost", title: "t", likelihood: 1, impact: 1, evidence: { ruleId: "NOPE", ruleVersion: "1", reason: "r", subjectId: "ghost" } }]);
    expect(x).toMatchObject({ present: [], recommended: [] });
  });

  it("is deterministic", () => {
    const m = fixture("adverse-exposed-datastore.json");
    const t = generateThreats(m);
    expect(mapControls(m, t)).toEqual(mapControls(m, t));
  });
});
