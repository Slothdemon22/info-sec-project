import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ArchitectureModelSchema } from "@policytwin/shared";
import { DEFAULT_THRESHOLDS, RULESET_VERSION, RULES, RULE_GUIDANCE, describeSubject, explainModel, explainThreats, generateThreats } from "../src";
import { build } from "./helpers";

const fixture = (file: string) => ArchitectureModelSchema.parse(JSON.parse(readFileSync(join(__dirname, "../../../fixtures", file), "utf8")));
const ADVERSE = ["missing-boundary.json", "adverse-unencrypted-pii.json", "adverse-no-authentication.json", "adverse-exposed-datastore.json", "adverse-weak-process.json"];

describe("rule guidance", () => {
  it("covers every rule and no rule that does not exist", () => {
    for (const r of RULES) expect(RULE_GUIDANCE[r.id], r.id).toBeDefined();
    for (const id of Object.keys(RULE_GUIDANCE)) expect(RULES.map((r) => r.id), id).toContain(id);
  });
  it("says what could go wrong and what to do, in full sentences", () => {
    for (const [id, g] of Object.entries(RULE_GUIDANCE)) {
      expect(g.risk.length, id).toBeGreaterThan(30);
      expect(g.risk.endsWith("."), id).toBe(true);
      expect(g.actions.length, id).toBeGreaterThan(0);
      for (const a of g.actions) expect(a.endsWith("."), `${id}: ${a}`).toBe(true);
    }
  });
});

describe("describeSubject", () => {
  const model = fixture("adverse-unencrypted-pii.json");
  it("describes a flow with its ends, protocol, data and protections", () => {
    expect(describeSubject(model, "f1")).toBe('Flow f1 goes from "Customer browser" (Internet) to "Portal API" (Internal network) over http, carries internal data, is not encrypted and authenticated.');
  });
  it("describes a component with its boundary, data and controls", () => {
    expect(describeSubject(model, "db")).toBe('Datastore "Customer records" (db) is in Internal network and handles restricted data. Controls: least-privilege.');
  });
  it("says so when there are no controls or no boundary", () => {
    const m = build([{ id: "a", boundaryId: undefined, controls: [] }]);
    expect(describeSubject(m, "a")).toBe('Process "a" (a) is in no trust boundary and handles internal data. Controls: none.');
  });
  it("copes with unknown elements, unknown boundaries and dangling flows", () => {
    expect(describeSubject(model, "ghost")).toBe('The element "ghost" is not in the model.');
    const m = build([{ id: "a", boundaryId: "gone" }], [{ id: "f", from: "a", to: "nobody" }]);
    expect(describeSubject(m, "a")).toContain('unknown boundary "gone"');
    expect(describeSubject(m, "f")).toContain('unknown component "nobody"');
  });
});

describe("explainModel", () => {
  it("explains nothing for the good fixtures", () => {
    for (const f of ["good-architecture.json", "good-microservices.json", "good-iot.json"]) expect(explainModel(fixture(f)), f).toEqual([]);
  });

  it("gives one explanation per threat, in the same order", () => {
    for (const f of ADVERSE) {
      const m = fixture(f);
      expect(explainModel(m).map((e) => e.threatId), f).toEqual(generateThreats(m).map((t) => t.id));
    }
  });

  it("builds the evidence chain a reviewer follows: element, rule, score, threshold", () => {
    const e = explainModel(fixture("adverse-unencrypted-pii.json")).find((x) => x.ruleId === "STRIDE-ID-001");
    expect(e?.evidenceChain.map((s) => s.kind).slice(0, 4)).toEqual(["element", "rule", "score", "threshold"]);
    expect(e?.evidenceChain[0]?.text).toContain("Flow f1");
    expect(e?.evidenceChain[1]?.text).toContain(`Rule STRIDE-ID-001 (version ${RULESET_VERSION}) matched: A flow crosses a trust boundary without encryption.`);
    expect(e?.evidenceChain[2]?.text).toBe("Likelihood 4 × impact 3 = 12 out of 25.");
    expect(e?.evidenceChain[3]?.text).toBe("With the thresholds medium 6, high 12 and critical 20, a score of 12 is high (high covers 12 to 19).");
  });

  it("states the plain-language risk and concrete actions", () => {
    const e = explainModel(fixture("adverse-unencrypted-pii.json")).find((x) => x.ruleId === "STRIDE-ID-001");
    expect(e?.risk).toBe("Anyone on the network path between the two ends could read this data.");
    expect(e?.actions[0]).toBe("Encrypt the flow (TLS, or mutual TLS between services).");
    expect(e?.actions.at(-1)).toContain("Controls that would help: Transport encryption (TLS); Mutual TLS.");
    expect(e?.references).toEqual(expect.arrayContaining(["NIST SP 800-53 SC-8", "OWASP ASVS V9"]));
  });

  it("lists the controls that already help and the ones still missing", () => {
    const e = explainModel(fixture("adverse-unencrypted-pii.json")).find((x) => x.ruleId === "STRIDE-ID-001");
    expect(e?.controls.present.map((c) => c.id)).toEqual(["least-privilege"]);
    expect(e?.controls.recommended.map((c) => c.id)).toEqual(["tls", "mtls"]);
  });

  it("adds a residual step only when controls already in place reduce the risk", () => {
    const withControls = explainModel(fixture("adverse-unencrypted-pii.json")).find((x) => x.ruleId === "STRIDE-ID-001");
    const step = withControls?.evidenceChain.find((s) => s.kind === "residual");
    expect(step?.text).toBe("Controls already in place (least-privilege on api) lower the likelihood by 20%, leaving a residual score of 9 (medium).");
    const without = explainModel(fixture("missing-boundary.json"));
    expect(without.every((e) => e.evidenceChain.every((s) => s.kind !== "residual"))).toBe(true);
  });

  it("reflects the thresholds in use", () => {
    const m = fixture("adverse-unencrypted-pii.json");
    const strict = explainModel(m, { medium: 2, high: 3, critical: 4 }).find((x) => x.ruleId === "STRIDE-ID-001");
    expect(strict?.severity).toBe("critical");
    expect(strict?.evidenceChain[3]?.text).toContain("medium 2, high 3 and critical 4");
    expect(explainModel(m).find((x) => x.ruleId === "STRIDE-ID-001")?.severity).toBe("high");
  });

  it("matches the score and severity of the threat itself", () => {
    const m = fixture("missing-boundary.json");
    const threats = generateThreats(m);
    explainThreats(m, threats).forEach((e, i) => expect(e.score).toBe((threats[i]?.likelihood ?? 0) * (threats[i]?.impact ?? 0)));
  });

  it("never leaks template placeholders or empty text", () => {
    for (const f of [...ADVERSE, "conflicting-controls.json", "adverse-dangling.json"]) {
      for (const e of explainModel(fixture(f))) {
        const strings = [e.headline, e.risk, ...e.actions, ...e.references, ...e.evidenceChain.map((s) => s.text)];
        for (const s of strings) {
          expect(s.length, `${f} ${e.threatId}`).toBeGreaterThan(0);
          expect(s, `${f} ${e.threatId}`).not.toMatch(/undefined|\[object|\$\{|NaN|null/);
        }
      }
    }
  });

  it("is deterministic and does not change its input", () => {
    const m = fixture("adverse-weak-process.json");
    const before = JSON.stringify(m);
    expect(explainModel(m)).toEqual(explainModel(m));
    expect(JSON.stringify(m)).toBe(before);
  });

  it("falls back to the rule's own reason for a rule it has no guidance for", () => {
    const m = build([{ id: "a" }]);
    const [e] = explainThreats(m, [{ id: "T1", category: "Spoofing", subjectId: "a", title: "Something new", likelihood: 2, impact: 2, evidence: { ruleId: "STRIDE-NEW-001", ruleVersion: "9", reason: "A brand new reason.", subjectId: "a" } }], DEFAULT_THRESHOLDS);
    expect(e?.risk).toBe("A brand new reason.");
    expect(e?.actions).toEqual(["Review this finding and decide how to address it."]);
    expect(e?.evidenceChain[1]?.text).toBe("Rule STRIDE-NEW-001 (version 9) matched. A brand new reason.");
  });
});
