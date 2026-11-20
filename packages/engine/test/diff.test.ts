import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ArchitectureModelSchema, type ArchitectureModel } from "@policytwin/shared";
import { diffModels, riskDelta } from "../src";
import { build } from "./helpers";

const fixture = (file: string) => ArchitectureModelSchema.parse(JSON.parse(readFileSync(join(__dirname, "../../../fixtures", file), "utf8")));
const edit = (m: ArchitectureModel, change: (copy: ArchitectureModel) => void): ArchitectureModel => {
  const copy = structuredClone(m);
  change(copy);
  return copy;
};

describe("diffModels: structure", () => {
  const base = fixture("good-architecture.json");

  it("reports identical models as identical", () => {
    const d = diffModels(base, structuredClone(base));
    expect(d.identical).toBe(true);
    expect(Object.values(d).filter(Array.isArray).every((v) => v.length === 0)).toBe(true);
  });

  it("lists added and removed components, flows and boundaries, sorted", () => {
    const after = edit(base, (m) => {
      m.components = [...m.components.filter((c) => c.id !== "user"), { id: "cache", name: "Cache", type: "datastore", boundaryId: "dmz", classification: "internal", controls: [] }];
      m.flows = [...m.flows.filter((f) => f.id !== "f1"), { id: "f9", from: "web", to: "cache", protocol: "tcp", encrypted: true, authenticated: true, classification: "internal" }];
      m.boundaries = [...m.boundaries.filter((b) => b.id !== "internet"), { id: "extra", name: "Extra" }];
    });
    const d = diffModels(base, after);
    expect(d).toMatchObject({
      addedComponents: ["cache"], removedComponents: ["user"], addedFlows: ["f9"], removedFlows: ["f1"], addedBoundaries: ["extra"], removedBoundaries: ["internet"], identical: false,
    });
  });

  it("is symmetric for additions and removals", () => {
    const after = edit(base, (m) => void m.components.pop());
    const forward = diffModels(base, after);
    const backward = diffModels(after, base);
    expect(backward.addedComponents).toEqual(forward.removedComponents);
    expect(backward.removedComponents).toEqual(forward.addedComponents);
  });
});

describe("diffModels: property level", () => {
  const base = fixture("good-architecture.json");
  const only = (after: ArchitectureModel) => diffModels(base, after);

  it("names each changed component property with its old and new value", () => {
    const d = only(edit(base, (m) => {
      const web = m.components.find((c) => c.id === "web");
      if (web) Object.assign(web, { name: "Web tier", classification: "confidential", boundaryId: "internal", type: "datastore" });
    }));
    expect(d.changedComponents).toEqual([{
      id: "web",
      changes: [
        { field: "name", from: "Web server", to: "Web tier" },
        { field: "type", from: "process", to: "datastore" },
        { field: "boundaryId", from: "dmz", to: "internal" },
        { field: "classification", from: "internal", to: "confidential" },
      ],
    }]);
  });

  it("names each changed flow property, including encryption and authentication", () => {
    const d = only(edit(base, (m) => {
      const f = m.flows.find((x) => x.id === "f1");
      if (f) Object.assign(f, { encrypted: false, authenticated: false, protocol: "http", label: "Plain requests", classification: "restricted", to: "db" });
    }));
    expect(d.changedFlows[0]?.id).toBe("f1");
    expect(d.changedFlows[0]?.changes.map((c) => c.field)).toEqual(["to", "label", "protocol", "encrypted", "authenticated", "classification"]);
    expect(d.changedFlows[0]?.changes.find((c) => c.field === "encrypted")).toEqual({ field: "encrypted", from: true, to: false });
  });

  it("treats an added or removed optional field as a change from or to null", () => {
    const d = only(edit(base, (m) => {
      const f = m.flows.find((x) => x.id === "f2");
      if (f) delete f.label;
    }));
    expect(d.changedFlows[0]?.changes).toEqual([{ field: "label", from: "SQL over TLS", to: null }]);
  });

  it("reports renamed boundaries", () => {
    const d = only(edit(base, (m) => {
      const b = m.boundaries.find((x) => x.id === "dmz");
      if (b) b.name = "Perimeter";
    }));
    expect(d.changedBoundaries).toEqual([{ id: "dmz", changes: [{ field: "name", from: "DMZ", to: "Perimeter" }] }]);
  });

  it("lists control additions and removals separately and ignores order", () => {
    const d = only(edit(base, (m) => {
      const web = m.components.find((c) => c.id === "web");
      if (web) web.controls = ["tls", "rate-limiting"]; // was [waf, tls]
    }));
    expect(d.controlChanges).toEqual([{ componentId: "web", added: ["rate-limiting"], removed: ["waf"] }]);

    const reordered = only(edit(base, (m) => {
      const web = m.components.find((c) => c.id === "web");
      if (web) web.controls = ["tls", "waf"];
    }));
    expect(reordered.changedComponents).toEqual([]);
    expect(reordered.identical).toBe(true);
  });

  it("does not list elements that exist only on one side as changed", () => {
    const d = only(edit(base, (m) => void m.components.pop()));
    expect(d.changedComponents).toEqual([]);
  });

  it("does not change its inputs and gives the same answer every time", () => {
    const after = edit(base, (m) => void (m.flows[0] && (m.flows[0].encrypted = false)));
    const snapshot = JSON.stringify([base, after]);
    expect(diffModels(base, after)).toEqual(diffModels(base, after));
    expect(JSON.stringify([base, after])).toBe(snapshot);
  });

  it("notices a renamed model even when the design is the same", () => {
    expect(diffModels(base, { ...base, name: "Renamed" }).identical).toBe(false);
  });
});

describe("riskDelta", () => {
  const bad = fixture("missing-boundary.json");
  const good = fixture("good-architecture.json");

  it("says a fix improved things and lists what disappeared", () => {
    const d = riskDelta(bad, good);
    expect(d.verdict).toBe("improved");
    expect(d.threats.after).toBe(0);
    expect(d.threats.delta).toBe(-d.threats.before);
    expect(d.removed.length).toBe(d.threats.before);
    expect(d.added).toEqual([]);
    expect(d.totalScore.after).toBe(0);
    expect(d.bySeverity.critical.delta).toBeLessThan(0);
  });

  it("says the reverse got worse", () => {
    const d = riskDelta(good, bad);
    expect(d.verdict).toBe("worse");
    expect(d.added.length).toBeGreaterThan(0);
    expect(d.removed).toEqual([]);
    expect(d.totalScore.delta).toBeGreaterThan(0);
  });

  it("says unchanged for identical models", () => {
    const d = riskDelta(bad, structuredClone(bad));
    expect(d.verdict).toBe("unchanged");
    expect(d.added).toEqual([]);
    expect(d.removed).toEqual([]);
    expect(d.changedSeverity).toEqual([]);
    expect(d.totalScore.delta).toBe(0);
  });

  it("reports a threat whose severity changed with the same finding", () => {
    const flow = (classification: "internal" | "restricted") =>
      build([{ id: "a" }, { id: "b", boundaryId: "z2" }], [{ id: "f", from: "a", to: "b", encrypted: false, classification }]);
    const d = riskDelta(flow("internal"), flow("restricted"));
    const change = d.changedSeverity.find((c) => c.ruleId === "STRIDE-ID-001");
    expect(change).toMatchObject({ from: "high", to: "critical", subjectId: "f" });
    expect(d.verdict).toBe("worse");
  });

  it("calls a trade of one severe problem for another 'mixed'", () => {
    const before = build([{ id: "a" }, { id: "b", boundaryId: "z2" }], [{ id: "f1", from: "a", to: "b", encrypted: false, classification: "restricted" }]);
    const after = build([{ id: "a" }, { id: "b", boundaryId: "z2" }], [{ id: "f1", from: "a", to: "b", encrypted: true, classification: "restricted" }, { id: "f2", from: "b", to: "a", encrypted: false, authenticated: false, classification: "restricted" }]);
    const d = riskDelta(before, after);
    expect(d.removed.some((r) => r.subjectId === "f1")).toBe(true);
    expect(d.added.some((r) => r.subjectId === "f2")).toBe(true);
    expect(d.verdict).toBe("mixed");
  });

  it("matches findings by rule and element, not by their position", () => {
    const flows = (ids: string[]) => ids.map((id) => ({ id, from: "a", to: "b", encrypted: false, protocol: id }));
    const one = build([{ id: "a" }, { id: "b", boundaryId: "z2" }], flows(["x"]));
    const two = build([{ id: "a" }, { id: "b", boundaryId: "z2" }], flows(["w", "x"])); // a new flow is inserted first
    const d = riskDelta(one, two);
    expect(d.added.every((r) => r.subjectId === "w")).toBe(true);
    expect(d.removed).toEqual([]);
  });

  it("judges both sides with the same thresholds", () => {
    const strict = riskDelta(bad, bad, { medium: 2, high: 3, critical: 4 });
    expect(strict.verdict).toBe("unchanged");
    expect(strict.bySeverity.critical.before).toBeGreaterThan(riskDelta(bad, bad).bySeverity.critical.before);
  });

  it("includes the residual risk before and after", () => {
    const d = riskDelta(bad, good);
    expect(d.residual.before.threats).toBe(d.threats.before);
    expect(d.residual.after.threats).toBe(0);
    expect(d.residual.after.residualTotal).toBe(0);
  });

  it("is deterministic", () => {
    expect(riskDelta(bad, good)).toEqual(riskDelta(bad, good));
  });
});
