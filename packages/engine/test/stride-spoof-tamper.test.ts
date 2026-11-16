import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ArchitectureModelSchema } from "@policytwin/shared";
import { INTEGRITY_CONTROLS, RULES, RULESET_VERSION, generateThreats, impactFor, isSensitive } from "../src";
import { build, hits } from "./helpers";

const fixture = (file: string) => ArchitectureModelSchema.parse(JSON.parse(readFileSync(join(__dirname, "../../../fixtures", file), "utf8")));

describe("rule table", () => {
  it("has unique, well-formed ids and a description for every rule", () => {
    const ids = RULES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of RULES) {
      expect(r.id).toMatch(/^STRIDE-[A-Z]{1,2}-\d{3}$/);
      expect(r.summary.length).toBeGreaterThan(20);
      expect(["flow", "component"]).toContain(r.scope);
    }
  });

  it("gives each threat its rule, version and reason", () => {
    for (const t of generateThreats(fixture("missing-boundary.json"))) {
      expect(t.evidence).toMatchObject({ ruleVersion: RULESET_VERSION, subjectId: t.subjectId });
      expect(t.evidence.reason.length).toBeGreaterThan(10);
    }
  });

  it("numbers threats T001, T002, ... in order", () => {
    const ids = generateThreats(fixture("missing-boundary.json")).map((t) => t.id);
    expect(ids).toEqual(ids.map((_, i) => `T${String(i + 1).padStart(3, "0")}`));
  });
});

describe("classification helpers", () => {
  it("rates impact by classification", () => {
    expect([impactFor("public"), impactFor("internal"), impactFor("confidential"), impactFor("restricted")]).toEqual([2, 3, 4, 5]);
    expect([isSensitive("public"), isSensitive("internal"), isSensitive("confidential"), isSensitive("restricted")]).toEqual([false, false, true, true]);
  });
});

describe("STRIDE-S-001: unauthenticated flow across a boundary", () => {
  const two = (auth: boolean, sameZone = false) =>
    build([{ id: "a" }, { id: "b", boundaryId: sameZone ? "z1" : "z2" }], [{ id: "f", from: "a", to: "b", authenticated: auth }]);
  it("fires when the peer is not authenticated", () => expect(hits(two(false))).toContain("STRIDE-S-001 f"));
  it("stays quiet when it is authenticated", () => expect(hits(two(true))).not.toContain("STRIDE-S-001 f"));
  it("stays quiet inside one boundary", () => expect(hits(two(false, true))).not.toContain("STRIDE-S-001 f"));
  it("treats an unknown boundary as crossing", () => {
    const m = build([{ id: "a", boundaryId: undefined }, { id: "b" }], [{ id: "f", from: "a", to: "b", authenticated: false }]);
    expect(hits(m)).toContain("STRIDE-S-001 f");
  });
});

describe("STRIDE-S-002: unauthenticated sensitive flow inside a boundary", () => {
  const same = (classification: "public" | "internal" | "confidential" | "restricted", auth = false) =>
    build([{ id: "a" }, { id: "b" }], [{ id: "f", from: "a", to: "b", authenticated: auth, classification }]);
  it("fires for confidential and restricted data", () => {
    expect(hits(same("confidential"))).toContain("STRIDE-S-002 f");
    expect(hits(same("restricted"))).toContain("STRIDE-S-002 f");
  });
  it("ignores public and internal data", () => {
    expect(hits(same("public"))).not.toContain("STRIDE-S-002 f");
    expect(hits(same("internal"))).not.toContain("STRIDE-S-002 f");
  });
  it("ignores authenticated flows", () => expect(hits(same("restricted", true))).not.toContain("STRIDE-S-002 f"));
  it("scales the impact with the classification", () => {
    const impact = (c: "confidential" | "restricted") => generateThreats(same(c)).find((t) => t.evidence.ruleId === "STRIDE-S-002")?.impact;
    expect([impact("confidential"), impact("restricted")]).toEqual([4, 5]);
  });
  it("does not double-report a boundary crossing, which S-001 already covers", () => {
    const m = build([{ id: "a" }, { id: "b", boundaryId: "z2" }], [{ id: "f", from: "a", to: "b", authenticated: false, classification: "restricted" }]);
    expect(hits(m)).toContain("STRIDE-S-001 f");
    expect(hits(m)).not.toContain("STRIDE-S-002 f");
  });
});

describe("STRIDE-S-003: unauthenticated external sender inside a boundary", () => {
  it("fires only for external senders", () => {
    const ext = build([{ id: "x", type: "external" }, { id: "p" }], [{ id: "f", from: "x", to: "p", authenticated: false }]);
    const internal = build([{ id: "q" }, { id: "p" }], [{ id: "f", from: "q", to: "p", authenticated: false }]);
    expect(hits(ext)).toContain("STRIDE-S-003 f");
    expect(hits(internal)).not.toContain("STRIDE-S-003 f");
  });
});

describe("STRIDE-T-002: sensitive datastore without integrity protection", () => {
  const store = (classification: "public" | "internal" | "confidential" | "restricted", controls: string[]) =>
    build([{ id: "db", type: "datastore", classification, controls }]);
  it("fires for sensitive datastores with no integrity control", () => {
    expect(hits(store("restricted", []))).toContain("STRIDE-T-002 db");
    expect(hits(store("confidential", ["backup", "tls"]))).toContain("STRIDE-T-002 db");
  });
  it("accepts any integrity control", () => {
    for (const control of INTEGRITY_CONTROLS) expect(hits(store("restricted", [control])), control).not.toContain("STRIDE-T-002 db");
  });
  it("ignores non-sensitive datastores and processes", () => {
    expect(hits(store("internal", []))).not.toContain("STRIDE-T-002 db");
    expect(hits(build([{ id: "p", classification: "restricted", controls: [] }]))).not.toContain("STRIDE-T-002 p");
  });
  it("reports a control-less datastore under both disclosure and tampering", () => {
    expect(hits(store("restricted", []))).toEqual(expect.arrayContaining(["STRIDE-ID-002 db", "STRIDE-T-002 db"]));
  });
});

describe("on the fixtures", () => {
  it("adverse-no-authentication: the confidential ledger write is unauthenticated even without crossing a boundary", () => {
    const found = hits(fixture("adverse-no-authentication.json"));
    expect(found).toEqual(expect.arrayContaining(["STRIDE-S-001 f1", "STRIDE-S-001 f2", "STRIDE-S-002 f3"]));
  });

  it("adverse-exposed-datastore: both datastores lack integrity protection", () => {
    expect(hits(fixture("adverse-exposed-datastore.json"))).toEqual(expect.arrayContaining(["STRIDE-T-002 db", "STRIDE-T-002 cache"]));
  });

  it("good fixtures still produce nothing", () => {
    for (const f of ["good-architecture.json", "good-microservices.json", "good-iot.json"]) expect(hits(fixture(f)), f).toEqual([]);
  });
});
