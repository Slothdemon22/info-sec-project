import { describe, expect, it } from "vitest";
import { ArchitectureModelSchema, type ArchitectureModel } from "@policytwin/shared";
import { validateModel } from "../src";
import good from "../../../fixtures/good-architecture.json";
import missingBoundary from "../../../fixtures/missing-boundary.json";
import conflicting from "../../../fixtures/conflicting-controls.json";

/** Builds a small model; every part can be replaced. */
function model(parts: Partial<ArchitectureModel> = {}): ArchitectureModel {
  return ArchitectureModelSchema.parse({
    name: "t",
    boundaries: [{ id: "b1", name: "Zone" }],
    components: [
      { id: "a", name: "A", type: "process", boundaryId: "b1" },
      { id: "b", name: "B", type: "datastore", boundaryId: "b1" },
    ],
    flows: [{ id: "f1", from: "a", to: "b" }],
    ...parts,
  });
}
const codes = (m: ArchitectureModel) => validateModel(m).map((i) => i.code);

describe("validateModel", () => {
  it("accepts well-formed models without any issue", () => {
    expect(validateModel(model())).toEqual([]);
    expect(validateModel(ArchitectureModelSchema.parse(good))).toEqual([]);
    expect(validateModel(ArchitectureModelSchema.parse(conflicting))).toEqual([]);
  });

  it("warns about an empty model", () => {
    expect(codes(model({ components: [], flows: [], boundaries: [] }))).toEqual(["EMPTY_MODEL", "NO_TRUST_BOUNDARY"]);
  });

  it("reports a missing trust boundary and components outside any boundary", () => {
    const found = validateModel(ArchitectureModelSchema.parse(missingBoundary));
    expect(found.map((i) => i.code)).toEqual(expect.arrayContaining(["NO_TRUST_BOUNDARY", "COMPONENT_NO_BOUNDARY"]));
    expect(found.filter((i) => i.code === "COMPONENT_NO_BOUNDARY")).toHaveLength(3);
  });

  it("reports a component that references an unknown boundary", () => {
    const m = model({ components: [{ id: "a", name: "A", type: "process", boundaryId: "ghost", classification: "internal", controls: [] }, { id: "b", name: "B", type: "datastore", boundaryId: "b1", classification: "internal", controls: [] }] });
    const issue = validateModel(m).find((i) => i.code === "UNKNOWN_BOUNDARY");
    expect(issue).toMatchObject({ subjectId: "a", severity: "error" });
  });

  it("reports flows that point at components that do not exist", () => {
    const m = model({ flows: [{ id: "f1", from: "a", to: "nobody", protocol: "x", encrypted: false, authenticated: false, classification: "internal" }, { id: "f2", from: "ghost", to: "b", protocol: "x", encrypted: false, authenticated: false, classification: "internal" }] });
    const dangling = validateModel(m).filter((i) => i.code === "FLOW_DANGLING");
    expect(dangling.map((i) => i.subjectId)).toEqual(["f1", "f2"]);
    expect(dangling.every((i) => i.severity === "error")).toBe(true);
  });

  it("reports a flow from a component to itself", () => {
    const m = model({ flows: [{ id: "loop", from: "a", to: "a", protocol: "x", encrypted: false, authenticated: false, classification: "internal" }, { id: "f1", from: "a", to: "b", protocol: "x", encrypted: false, authenticated: false, classification: "internal" }] });
    expect(validateModel(m).find((i) => i.code === "FLOW_SELF_LOOP")).toMatchObject({ subjectId: "loop", severity: "error" });
  });

  it("warns when a flow connects two external parties", () => {
    const m = model({
      components: [
        { id: "x1", name: "X1", type: "external", boundaryId: "b1", classification: "public", controls: [] },
        { id: "x2", name: "X2", type: "external", boundaryId: "b1", classification: "public", controls: [] },
      ],
      flows: [{ id: "f1", from: "x1", to: "x2", protocol: "x", encrypted: false, authenticated: false, classification: "public" }],
    });
    expect(codes(m)).toContain("FLOW_BETWEEN_EXTERNALS");
  });

  it("reports duplicate ids in components, boundaries and flows", () => {
    const comp = (id: string) => ({ id, name: id, type: "process" as const, boundaryId: "b1", classification: "internal" as const, controls: [] });
    const flow = (id: string, from: string, to: string, protocol: string) => ({ id, from, to, protocol, encrypted: false, authenticated: false, classification: "internal" as const });
    const m = model({
      components: [comp("a"), comp("a"), comp("c")],
      boundaries: [{ id: "b1", name: "Z" }, { id: "b1", name: "Z again" }],
      flows: [flow("f1", "a", "c", "p"), flow("f1", "c", "a", "q")],
    });
    const dups = validateModel(m).filter((i) => i.code === "DUPLICATE_ID");
    expect(dups.map((i) => i.message)).toEqual([
      'Duplicate component id "a".',
      'Duplicate boundary id "b1".',
      'Duplicate flow id "f1".',
    ]);
  });

  it("warns about the same connection declared twice, but not about different protocols or directions", () => {
    const f = (id: string, from: string, to: string, protocol: string) => ({ id, from, to, protocol, encrypted: false, authenticated: false, classification: "internal" as const });
    expect(codes(model({ flows: [f("f1", "a", "b", "tls"), f("f2", "a", "b", "tls")] }))).toContain("DUPLICATE_FLOW");
    expect(codes(model({ flows: [f("f1", "a", "b", "tls"), f("f2", "a", "b", "http")] }))).not.toContain("DUPLICATE_FLOW");
    expect(codes(model({ flows: [f("f1", "a", "b", "tls"), f("f2", "b", "a", "tls")] }))).not.toContain("DUPLICATE_FLOW");
  });

  it("warns about orphan components and empty boundaries", () => {
    const m = model({
      boundaries: [{ id: "b1", name: "Zone" }, { id: "b2", name: "Empty zone" }],
      components: [
        { id: "a", name: "A", type: "process", boundaryId: "b1", classification: "internal", controls: [] },
        { id: "b", name: "B", type: "datastore", boundaryId: "b1", classification: "internal", controls: [] },
        { id: "lonely", name: "Lonely", type: "process", boundaryId: "b1", classification: "internal", controls: [] },
      ],
    });
    const found = validateModel(m);
    expect(found.find((i) => i.code === "ORPHAN_COMPONENT")).toMatchObject({ subjectId: "lonely", severity: "warning" });
    expect(found.find((i) => i.code === "EMPTY_BOUNDARY")).toMatchObject({ subjectId: "b2", severity: "warning" });
  });

  it("gives every issue a code, a message and a severity", () => {
    const bad = ArchitectureModelSchema.parse(missingBoundary);
    for (const issue of validateModel(bad)) {
      expect(issue.code).toMatch(/^[A-Z_]+$/);
      expect(issue.message.length).toBeGreaterThan(5);
      expect(["error", "warning"]).toContain(issue.severity);
    }
  });

  it("is deterministic and does not change its input", () => {
    const m = ArchitectureModelSchema.parse(missingBoundary);
    const before = JSON.stringify(m);
    expect(validateModel(m)).toEqual(validateModel(m));
    expect(JSON.stringify(m)).toBe(before);
  });
});
