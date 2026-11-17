import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ArchitectureModelSchema } from "@policytwin/shared";
import { AT_REST_CONTROLS, PRIVILEGE_CONTROLS, RULES, atLeastMedium, generateThreats } from "../src";
import { build, hits } from "./helpers";

const fixture = (file: string) => ArchitectureModelSchema.parse(JSON.parse(readFileSync(join(__dirname, "../../../fixtures", file), "utf8")));
type Class = "public" | "internal" | "confidential" | "restricted";
const CLASSES: Class[] = ["public", "internal", "confidential", "restricted"];
const impactOf = (model: ReturnType<typeof build>, ruleId: string) => generateThreats(model).find((t) => t.evidence.ruleId === ruleId)?.impact;

describe("STRIDE-ID-003: unencrypted sensitive flow inside a boundary", () => {
  const flow = (classification: Class, encrypted: boolean, zone = "z1") =>
    build([{ id: "a" }, { id: "b", boundaryId: zone }], [{ id: "f", from: "a", to: "b", classification, encrypted }]);
  it("fires for confidential and restricted data", () => {
    expect(hits(flow("confidential", false))).toContain("STRIDE-ID-003 f");
    expect(hits(flow("restricted", false))).toContain("STRIDE-ID-003 f");
  });
  it("ignores encrypted flows and non-sensitive data", () => {
    expect(hits(flow("restricted", true))).not.toContain("STRIDE-ID-003 f");
    expect(hits(flow("internal", false))).not.toContain("STRIDE-ID-003 f");
    expect(hits(flow("public", false))).not.toContain("STRIDE-ID-003 f");
  });
  it("leaves boundary crossings to STRIDE-ID-001", () => {
    const found = hits(flow("restricted", false, "z2"));
    expect(found).toContain("STRIDE-ID-001 f");
    expect(found).not.toContain("STRIDE-ID-003 f");
  });
});

describe("STRIDE-ID-004: sensitive datastore with controls but none at rest", () => {
  const store = (classification: Class, controls: string[]) => build([{ id: "db", type: "datastore", classification, controls }]);
  it("fires when controls exist but none protect data at rest", () => {
    expect(hits(store("confidential", ["backup"]))).toContain("STRIDE-ID-004 db");
  });
  it("accepts any at-rest control", () => {
    for (const c of AT_REST_CONTROLS) expect(hits(store("restricted", [c])), c).not.toContain("STRIDE-ID-004 db");
  });
  it("leaves a datastore with no controls at all to STRIDE-ID-002", () => {
    const found = hits(store("restricted", []));
    expect(found).toContain("STRIDE-ID-002 db");
    expect(found).not.toContain("STRIDE-ID-004 db");
  });
  it("ignores non-sensitive data and processes", () => {
    expect(hits(store("internal", ["backup"]))).not.toContain("STRIDE-ID-004 db");
    expect(hits(build([{ id: "p", classification: "restricted", controls: ["tls"] }]))).not.toContain("STRIDE-ID-004 p");
  });
});

describe("STRIDE-E-002: sensitive process without privilege limits", () => {
  const proc = (classification: Class, controls: string[]) => build([{ id: "p", classification, controls }]);
  it("fires for sensitive processes", () => {
    expect(hits(proc("confidential", ["tls"]))).toContain("STRIDE-E-002 p");
    expect(hits(proc("restricted", ["audit-logging"]))).toContain("STRIDE-E-002 p");
  });
  it("accepts any privilege control", () => {
    for (const c of PRIVILEGE_CONTROLS) expect(hits(proc("restricted", [c])), c).not.toContain("STRIDE-E-002 p");
  });
  it("ignores internal data", () => expect(hits(proc("internal", ["tls"]))).not.toContain("STRIDE-E-002 p"));
});

describe("STRIDE-E-003: external party straight into a datastore", () => {
  it("fires for external-to-datastore flows only", () => {
    const direct = build([{ id: "x", type: "external" }, { id: "d", type: "datastore", boundaryId: "z2", classification: "restricted" }], [{ id: "f", from: "x", to: "d" }]);
    const viaProcess = build([{ id: "x", type: "external" }, { id: "p", boundaryId: "z2" }, { id: "d", type: "datastore", boundaryId: "z2" }], [{ id: "f1", from: "x", to: "p" }, { id: "f2", from: "p", to: "d" }]);
    expect(hits(direct)).toContain("STRIDE-E-003 f");
    expect(hits(viaProcess).filter((h) => h.startsWith("STRIDE-E-003"))).toEqual([]);
  });
  it("takes its impact from the datastore", () => {
    const m = (c: Class) => build([{ id: "x", type: "external" }, { id: "d", type: "datastore", classification: c }], [{ id: "f", from: "x", to: "d" }]);
    expect([impactOf(m("internal"), "STRIDE-E-003"), impactOf(m("restricted"), "STRIDE-E-003")]).toEqual([3, 5]);
  });
});

describe("classification-aware impact", () => {
  it("never rates an attack on the system below medium", () => {
    expect(CLASSES.map(atLeastMedium)).toEqual([3, 3, 4, 5]);
  });

  it("scales disclosure impact with the data: public 2, internal 3, confidential 4, restricted 5", () => {
    const crossing = (c: Class) => build([{ id: "a" }, { id: "b", boundaryId: "z2" }], [{ id: "f", from: "a", to: "b", classification: c, encrypted: false }]);
    expect(CLASSES.map((c) => impactOf(crossing(c), "STRIDE-ID-001"))).toEqual([2, 3, 4, 5]);
  });

  it("scales tampering and spoofing impact with a floor of 3", () => {
    const crossing = (c: Class) => build([{ id: "a" }, { id: "b", boundaryId: "z2" }], [{ id: "f", from: "a", to: "b", classification: c, encrypted: false, authenticated: false }]);
    expect(CLASSES.map((c) => impactOf(crossing(c), "STRIDE-T-001"))).toEqual([3, 3, 4, 5]);
    expect(CLASSES.map((c) => impactOf(crossing(c), "STRIDE-S-001"))).toEqual([3, 3, 4, 5]);
  });

  it("scales component rules the same way", () => {
    const store = (c: Class) => build([{ id: "db", type: "datastore", classification: c, controls: [] }]);
    expect(impactOf(store("confidential"), "STRIDE-ID-002")).toBe(4);
    expect(impactOf(store("restricted"), "STRIDE-ID-002")).toBe(5);
    const proc = (c: Class) => build([{ id: "p", classification: c, controls: [] }]);
    expect(CLASSES.map((c) => impactOf(proc(c), "STRIDE-E-001"))).toEqual([3, 3, 4, 5]);
  });

  it("keeps every score between 1 and 25", () => {
    for (const f of ["missing-boundary.json", "adverse-weak-process.json", "adverse-exposed-datastore.json"]) {
      for (const t of generateThreats(fixture(f))) {
        expect(t.likelihood * t.impact).toBeGreaterThanOrEqual(1);
        expect(t.likelihood * t.impact).toBeLessThanOrEqual(25);
      }
    }
  });
});

describe("on the fixtures", () => {
  it("adverse-unencrypted-pii: the restricted records flow is flagged even inside the boundary", () => {
    expect(hits(fixture("adverse-unencrypted-pii.json"))).toEqual(expect.arrayContaining(["STRIDE-ID-001 f1", "STRIDE-ID-003 f2"]));
  });
  it("adverse-exposed-datastore: direct partner access and a datastore not protected at rest", () => {
    expect(hits(fixture("adverse-exposed-datastore.json"))).toEqual(expect.arrayContaining(["STRIDE-E-003 f1", "STRIDE-ID-004 cache", "STRIDE-ID-002 db"]));
  });
  it("adverse-weak-process: missing privilege limits on the confidential API and no controls on the worker", () => {
    expect(hits(fixture("adverse-weak-process.json"))).toEqual(expect.arrayContaining(["STRIDE-E-002 api", "STRIDE-E-001 worker"]));
  });
  it("good fixtures stay clean under the full rule set", () => {
    for (const f of ["good-architecture.json", "good-microservices.json", "good-iot.json"]) expect(hits(fixture(f)), f).toEqual([]);
  });
  it("has 16 rules covering all six STRIDE categories with several rules in each", () => {
    expect(RULES.length).toBe(16);
    const perCategory = new Map<string, number>();
    for (const r of RULES) perCategory.set(r.category, (perCategory.get(r.category) ?? 0) + 1);
    expect(perCategory.size).toBe(6);
    for (const n of perCategory.values()) expect(n).toBeGreaterThanOrEqual(2);
  });
});
