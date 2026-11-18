import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ArchitectureModelSchema, type RiskThresholds, type Threat } from "@policytwin/shared";
import { CONTROL_EFFECT, DEFAULT_THRESHOLDS, MAX_REDUCTION, computeResidual, generateThreats, summarizeResidual } from "../src";
import { build } from "./helpers";

const fixture = (file: string) => ArchitectureModelSchema.parse(JSON.parse(readFileSync(join(__dirname, "../../../fixtures", file), "utf8")));

/** One spoofing threat (likelihood 4, impact 4) on component "svc", so effects are easy to compute by hand. */
const onComponent = (controls: string[]) => {
  const model = build([{ id: "svc", controls }]);
  const threat: Threat = { id: "T001", category: "Spoofing", subjectId: "svc", title: "t", likelihood: 4, impact: 4, evidence: { ruleId: "R", ruleVersion: "1", reason: "r", subjectId: "svc" } };
  return computeResidual(model, [threat])[0];
};

describe("computeResidual", () => {
  it("leaves the risk unchanged when there are no controls", () => {
    expect(onComponent([])).toMatchObject({ inherentScore: 16, residualScore: 16, reduction: 0, residualLikelihood: 4, appliedControls: [] });
  });

  it("lowers the likelihood but never the impact", () => {
    const r = onComponent(["mfa"]); // spoofing -50%
    expect(r).toMatchObject({ reduction: 0.5, residualLikelihood: 2, residualScore: 8, inherentScore: 16 });
    expect(r?.residualScore).toBe((r?.residualLikelihood ?? 0) * 4);
  });

  it("combines independent controls multiplicatively", () => {
    // mfa 0.5 and rbac 0.2 -> 1 - 0.5 * 0.8 = 0.6
    expect(onComponent(["mfa", "rbac"])?.reduction).toBe(0.6);
    expect(onComponent(["mfa", "rbac", "mtls"])?.reduction).toBe(0.8); // 1 - 0.5*0.8*0.5 = 0.8
  });

  it("caps the combined reduction so nothing is ever risk-free", () => {
    const r = onComponent(["mfa", "rbac", "mtls", "api-gateway"]); // 1 - 0.5*0.8*0.5*0.8 = 0.84 -> capped
    expect(r?.reduction).toBe(MAX_REDUCTION);
    expect(r?.residualLikelihood).toBeGreaterThanOrEqual(1);
    expect(r?.residualScore).toBeGreaterThanOrEqual(4); // likelihood floor of 1 x impact 4
  });

  it("only counts controls that address the threat's category", () => {
    expect(onComponent(["audit-logging", "backup", "tls"])?.reduction).toBe(0); // none help against spoofing
    expect(onComponent(["audit-logging", "mfa"])?.appliedControls).toEqual([{ controlId: "mfa", componentId: "svc", reduction: 0.5 }]);
  });

  it("ignores unknown controls and counts a repeated control once", () => {
    expect(onComponent(["made-up-control", "also-unknown"])?.reduction).toBe(0);
    expect(onComponent(["mfa", "mfa", "mfa"])?.reduction).toBe(0.5);
  });

  it("never lets the residual likelihood drop below 1", () => {
    const model = build([{ id: "svc", controls: ["mfa", "rbac", "mtls"] }]);
    const t: Threat = { id: "T", category: "Spoofing", subjectId: "svc", title: "t", likelihood: 1, impact: 5, evidence: { ruleId: "R", ruleVersion: "1", reason: "r", subjectId: "svc" } };
    expect(computeResidual(model, [t])[0]).toMatchObject({ residualLikelihood: 1, residualScore: 5 });
  });

  it("uses the controls on both ends of a flow", () => {
    const model = build([{ id: "a", controls: ["mfa"] }, { id: "b", boundaryId: "z2", controls: ["mtls"] }], [{ id: "f", from: "a", to: "b", authenticated: false }]);
    const spoof = generateThreats(model).find((t) => t.evidence.ruleId === "STRIDE-S-001");
    const r = computeResidual(model, spoof ? [spoof] : [])[0];
    expect(r?.appliedControls.map((c) => `${c.componentId}:${c.controlId}`).sort()).toEqual(["a:mfa", "b:mtls"]);
    expect(r?.reduction).toBe(0.75); // 1 - 0.5 * 0.5
  });

  it("copes with subjects that do not exist", () => {
    const model = build([{ id: "svc", controls: ["mfa"] }]);
    const t: Threat = { id: "T", category: "Spoofing", subjectId: "ghost", title: "t", likelihood: 3, impact: 3, evidence: { ruleId: "R", ruleVersion: "1", reason: "r", subjectId: "ghost" } };
    expect(computeResidual(model, [t])[0]).toMatchObject({ reduction: 0, residualScore: 9 });
  });

  it("applies the thresholds to both the inherent and the residual severity", () => {
    const strict: RiskThresholds = { medium: 2, high: 3, critical: 4 };
    const r = computeResidual(build([{ id: "svc", controls: ["mfa"] }]), [{ id: "T", category: "Spoofing", subjectId: "svc", title: "t", likelihood: 4, impact: 4, evidence: { ruleId: "R", ruleVersion: "1", reason: "r", subjectId: "svc" } }], strict)[0];
    expect(r).toMatchObject({ inherentSeverity: "critical", residualSeverity: "critical" });
    expect(computeResidual(build([{ id: "svc", controls: ["mfa"] }]), [{ id: "T", category: "Spoofing", subjectId: "svc", title: "t", likelihood: 4, impact: 4, evidence: { ruleId: "R", ruleVersion: "1", reason: "r", subjectId: "svc" } }], DEFAULT_THRESHOLDS)[0]).toMatchObject({ inherentSeverity: "high", residualSeverity: "medium" });
  });

  it("is deterministic", () => {
    const m = fixture("adverse-weak-process.json");
    const threats = generateThreats(m);
    expect(computeResidual(m, threats)).toEqual(computeResidual(m, threats));
  });
});

describe("on real models", () => {
  it("never makes a threat worse than its inherent risk", () => {
    for (const f of ["missing-boundary.json", "adverse-weak-process.json", "adverse-exposed-datastore.json", "adverse-no-authentication.json", "adverse-unencrypted-pii.json"]) {
      const m = fixture(f);
      for (const r of computeResidual(m, generateThreats(m))) {
        expect(r.residualScore, `${f} ${r.threatId}`).toBeLessThanOrEqual(r.inherentScore);
        expect(r.reduction).toBeGreaterThanOrEqual(0);
        expect(r.reduction).toBeLessThanOrEqual(MAX_REDUCTION);
      }
    }
  });

  it("does not change a model that has no controls at all", () => {
    const m = fixture("missing-boundary.json");
    const summary = summarizeResidual(computeResidual(m, generateThreats(m)));
    expect(summary.reductionPercent).toBe(0);
    expect(summary.residual).toEqual(summary.inherent);
  });

  it("shows the effect of the controls that are present", () => {
    const m = fixture("adverse-unencrypted-pii.json"); // api and db both have least-privilege, which helps against disclosure
    const results = computeResidual(m, generateThreats(m));
    expect(results.some((r) => r.reduction > 0)).toBe(true);
    expect(summarizeResidual(results).residualTotal).toBeLessThan(summarizeResidual(results).inherentTotal);
  });

  it("leaves threats untouched when the controls present address something else", () => {
    const m = fixture("adverse-weak-process.json"); // api only has tls, which does not help against DoS, repudiation or privilege threats
    const apiThreats = computeResidual(m, generateThreats(m).filter((t) => t.subjectId === "api"));
    expect(apiThreats.length).toBeGreaterThan(0);
    expect(apiThreats.every((r) => r.reduction === 0)).toBe(true);
  });
});

describe("summarizeResidual", () => {
  it("counts severities and totals before and after", () => {
    const s = summarizeResidual([
      { threatId: "A", inherentScore: 20, inherentSeverity: "critical", residualLikelihood: 2, residualScore: 10, residualSeverity: "medium", reduction: 0.5, appliedControls: [] },
      { threatId: "B", inherentScore: 5, inherentSeverity: "low", residualLikelihood: 1, residualScore: 5, residualSeverity: "low", reduction: 0, appliedControls: [] },
    ]);
    expect(s).toEqual({
      threats: 2,
      inherent: { low: 1, medium: 0, high: 0, critical: 1 },
      residual: { low: 1, medium: 1, high: 0, critical: 0 },
      inherentTotal: 25,
      residualTotal: 15,
      reductionPercent: 40,
    });
  });

  it("is all zeros for no threats", () => {
    expect(summarizeResidual([])).toEqual({ threats: 0, inherent: { low: 0, medium: 0, high: 0, critical: 0 }, residual: { low: 0, medium: 0, high: 0, critical: 0 }, inherentTotal: 0, residualTotal: 0, reductionPercent: 0 });
  });
});

describe("control effects table", () => {
  it("only holds reductions between 0 and 1 for real STRIDE categories", () => {
    const categories = new Set(["Spoofing", "Tampering", "Repudiation", "InformationDisclosure", "DenialOfService", "ElevatedPrivilege"]);
    for (const [control, effects] of Object.entries(CONTROL_EFFECT)) {
      expect(control).toMatch(/^[a-z][a-z0-9-]*$/);
      for (const [category, value] of Object.entries(effects)) {
        expect(categories.has(category), `${control} ${category}`).toBe(true);
        expect(value).toBeGreaterThan(0);
        expect(value).toBeLessThan(1);
      }
    }
  });
});
