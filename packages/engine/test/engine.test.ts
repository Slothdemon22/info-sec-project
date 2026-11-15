import { describe, expect, it } from "vitest";
import { ArchitectureModelSchema } from "@policytwin/shared";
import { diffModels, findConflicts, generateThreats, scoreThreats, validateModel } from "../src";
import good from "../../../fixtures/good-architecture.json";
import noBoundary from "../../../fixtures/missing-boundary.json";

const parse = (x: unknown) => ArchitectureModelSchema.parse(x);

describe("engine", () => {
  it("T1: a well-formed model has no validation issues", () => {
    expect(validateModel(parse(good))).toEqual([]);
  });

  it("T2: reports a missing trust boundary with a specific code", () => {
    const codes = validateModel(parse(noBoundary)).map((i) => i.code);
    expect(codes).toContain("NO_TRUST_BOUNDARY");
  });

  it("generates threats that carry rule, version and reason", () => {
    const threats = generateThreats(parse(noBoundary));
    for (const t of threats) {
      expect(t.evidence.ruleId).toBeTruthy();
      expect(t.evidence.ruleVersion).toBeTruthy();
      expect(t.evidence.reason).toBeTruthy();
    }
  });

  it("flags unencrypted flows even when boundaries are missing (conservative)", () => {
    const rules = generateThreats(parse(noBoundary)).map((t) => t.evidence.ruleId);
    expect(rules).toContain("STRIDE-ID-001");
    expect(rules).toContain("STRIDE-S-001");
  });

  it("raises no flow threats for encrypted, authenticated cross-boundary flows", () => {
    const flowRules = generateThreats(parse(good)).filter((t) => t.subjectId.startsWith("f"));
    expect(flowRules).toEqual([]);
  });

  it("scores deterministically and stores thresholds", () => {
    const threats = generateThreats(parse(noBoundary));
    const a = scoreThreats(threats);
    const b = scoreThreats(threats);
    expect(a).toEqual(b);
    expect(a[0]?.thresholds.critical).toBe(20);
  });

  it("T3: detects conflicting controls", () => {
    expect(findConflicts(["allow-all", "deny-all"])).toHaveLength(1);
    expect(findConflicts(["mfa"])).toHaveLength(0);
  });

  it("T5: diffs two model versions", () => {
    const before = parse(good);
    const after = parse({ ...good, components: good.components.slice(1) });
    expect(diffModels(before, after).removedComponents).toHaveLength(1);
  });
});
