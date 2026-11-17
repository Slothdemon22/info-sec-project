import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ArchitectureModelSchema } from "@policytwin/shared";
import { AUDIT_CONTROLS, AVAILABILITY_CONTROLS, DOS_CONTROLS, HUB_THRESHOLD, RULES, generateThreats } from "../src";
import { build, hits } from "./helpers";

const fixture = (file: string) => ArchitectureModelSchema.parse(JSON.parse(readFileSync(join(__dirname, "../../../fixtures", file), "utf8")));
type Class = "public" | "internal" | "confidential" | "restricted";

describe("STRIDE-R-001: sensitive process without audit logging", () => {
  const proc = (classification: Class, controls: string[], type: "process" | "datastore" = "process") =>
    build([{ id: "p", type, classification, controls }]);
  it("fires for confidential and restricted processes", () => {
    expect(hits(proc("confidential", ["tls"]))).toContain("STRIDE-R-001 p");
    expect(hits(proc("restricted", []))).toContain("STRIDE-R-001 p");
  });
  it("accepts any audit control", () => {
    for (const c of AUDIT_CONTROLS) expect(hits(proc("restricted", [c])), c).not.toContain("STRIDE-R-001 p");
  });
  it("ignores internal data and datastores", () => {
    expect(hits(proc("internal", []))).not.toContain("STRIDE-R-001 p");
    expect(hits(proc("restricted", [], "datastore"))).not.toContain("STRIDE-R-001 p");
  });
  it("scales the impact with the classification", () => {
    const impact = (c: Class) => generateThreats(proc(c, ["tls"])).find((t) => t.evidence.ruleId === "STRIDE-R-001")?.impact;
    expect([impact("confidential"), impact("restricted")]).toEqual([4, 5]);
  });
});

describe("STRIDE-R-002: external sensitive data into a component without an audit trail", () => {
  const model = (classification: Class, targetControls: string[], senderType: "external" | "process" = "external") =>
    build([{ id: "x", type: senderType }, { id: "t", controls: targetControls }], [{ id: "f", from: "x", to: "t", classification }]);
  it("fires when the receiver keeps no trail", () => expect(hits(model("restricted", []))).toContain("STRIDE-R-002 f"));
  it("stays quiet when the receiver logs", () => expect(hits(model("restricted", ["audit-logging"]))).not.toContain("STRIDE-R-002 f"));
  it("ignores non-sensitive data and internal senders", () => {
    expect(hits(model("internal", []))).not.toContain("STRIDE-R-002 f");
    expect(hits(model("restricted", [], "process"))).not.toContain("STRIDE-R-002 f");
  });
  it("does not fail on a flow to a component that does not exist", () => {
    const m = build([{ id: "x", type: "external" }], [{ id: "f", from: "x", to: "ghost", classification: "restricted" }]);
    expect(() => generateThreats(m)).not.toThrow();
    expect(hits(m)).not.toContain("STRIDE-R-002 f");
  });
});

describe("STRIDE-D-001: externally exposed process without rate limiting", () => {
  const exposed = (controls: string[], sameZone = false, senderType: "external" | "process" = "external") =>
    build([{ id: "x", type: senderType }, { id: "p", controls, boundaryId: sameZone ? "z1" : "z2" }], [{ id: "f", from: "x", to: "p" }]);
  it("fires when an external party reaches it across a boundary", () => expect(hits(exposed(["tls"]))).toContain("STRIDE-D-001 p"));
  it("accepts any denial-of-service control", () => {
    for (const c of DOS_CONTROLS) expect(hits(exposed([c])), c).not.toContain("STRIDE-D-001 p");
  });
  it("ignores processes that are not reached from outside", () => {
    expect(hits(exposed(["tls"], true))).not.toContain("STRIDE-D-001 p");
    expect(hits(exposed(["tls"], false, "process"))).not.toContain("STRIDE-D-001 p");
  });
  it("applies to processes only", () => {
    const m = build([{ id: "x", type: "external" }, { id: "d", type: "datastore", controls: ["tls"], boundaryId: "z2" }], [{ id: "f", from: "x", to: "d" }]);
    expect(hits(m)).not.toContain("STRIDE-D-001 d");
  });
});

describe("STRIDE-D-002: datastore hub without availability controls", () => {
  const hub = (writers: number, controls: string[]) =>
    build(
      [{ id: "db", type: "datastore", controls }, ...Array.from({ length: writers }, (_, i) => ({ id: `w${i}` }))],
      Array.from({ length: writers }, (_, i) => ({ id: `f${i}`, from: `w${i}`, to: "db" })),
    );
  it(`fires at ${HUB_THRESHOLD} distinct writers and not below`, () => {
    expect(hits(hub(HUB_THRESHOLD, []))).toContain("STRIDE-D-002 db");
    expect(hits(hub(HUB_THRESHOLD - 1, []))).not.toContain("STRIDE-D-002 db");
  });
  it("accepts any availability control", () => {
    for (const c of AVAILABILITY_CONTROLS) expect(hits(hub(HUB_THRESHOLD, [c])), c).not.toContain("STRIDE-D-002 db");
  });
  it("counts distinct components, not flows", () => {
    const m = build([{ id: "db", type: "datastore" }, { id: "a" }], [1, 2, 3, 4].map((i) => ({ id: `f${i}`, from: "a", to: "db", protocol: `p${i}` })));
    expect(hits(m)).not.toContain("STRIDE-D-002 db");
  });
});

describe("on the fixtures", () => {
  it("adverse-weak-process: the exposed confidential API lacks rate limiting and an audit trail", () => {
    expect(hits(fixture("adverse-weak-process.json"))).toEqual(expect.arrayContaining(["STRIDE-D-001 api", "STRIDE-R-001 api"]));
  });
  it("adverse-exposed-datastore: the partner's direct access leaves no audit trail", () => {
    expect(hits(fixture("adverse-exposed-datastore.json"))).toContain("STRIDE-R-002 f1");
  });
  it("good fixtures remain clean", () => {
    for (const f of ["good-architecture.json", "good-microservices.json", "good-iot.json"]) expect(hits(fixture(f)), f).toEqual([]);
  });
  it("now has at least one rule for each of the six STRIDE categories", () => {
    const covered = new Set(RULES.map((r) => r.category));
    expect([...covered].sort()).toEqual(["DenialOfService", "ElevatedPrivilege", "InformationDisclosure", "Repudiation", "Spoofing", "Tampering"]);
  });
});
