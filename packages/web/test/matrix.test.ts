import { describe, expect, it } from "vitest";
import type { Threat } from "@policytwin/shared";
import { buildMatrix, cellOf, threatsInCell } from "../src/lib/matrix";
import type { ResidualRisk } from "@policytwin/engine";

const threat = (likelihood: Threat["likelihood"], impact: Threat["impact"]): Threat => ({
  id: "T",
  category: "Spoofing",
  subjectId: "x",
  title: "t",
  likelihood,
  impact,
  evidence: { ruleId: "r", ruleVersion: "1", reason: "because", subjectId: "x" },
});

describe("risk matrix", () => {
  it("counts threats in the right likelihood x impact cell", () => {
    const m = buildMatrix([threat(4, 5), threat(4, 5), threat(1, 1)]);
    expect(m[3]?.[4]).toBe(2);
    expect(m[0]?.[0]).toBe(1);
    expect(m.flat().reduce((a, b) => a + b, 0)).toBe(3);
  });

  it("is 5x5 and empty for no threats", () => {
    const m = buildMatrix([]);
    expect(m).toHaveLength(5);
    expect(m.every((r) => r.length === 5 && r.every((c) => c === 0))).toBe(true);
  });
});

describe("residual view", () => {
  const residual = (threatId: string, residualLikelihood: number): ResidualRisk => ({
    threatId, inherentScore: 0, inherentSeverity: "low", residualLikelihood, residualScore: 0, residualSeverity: "low", reduction: 0, appliedControls: [],
  });
  const t = { ...threat(4, 5), id: "A" };
  const map = new Map([["A", residual("A", 2)]]);

  it("moves a threat to its lower likelihood after controls, keeping the impact", () => {
    expect(cellOf(t, "inherent", map)).toEqual({ likelihood: 4, impact: 5 });
    expect(cellOf(t, "residual", map)).toEqual({ likelihood: 2, impact: 5 });
    expect(buildMatrix([t], "residual", map)[1]?.[4]).toBe(1);
    expect(buildMatrix([t], "inherent", map)[3]?.[4]).toBe(1);
  });

  it("keeps the inherent cell when no residual figure is known", () => {
    expect(cellOf(t, "residual")).toEqual({ likelihood: 4, impact: 5 });
    expect(cellOf(t, "residual", new Map())).toEqual({ likelihood: 4, impact: 5 });
  });

  it("lists the threats of one cell in either view", () => {
    const rows = [{ threat: t }, { threat: { ...threat(1, 1), id: "B" } }];
    expect(threatsInCell(rows, 4, 5).map((r) => r.threat.id)).toEqual(["A"]);
    expect(threatsInCell(rows, 2, 5, "residual", map).map((r) => r.threat.id)).toEqual(["A"]);
    expect(threatsInCell(rows, 3, 3)).toEqual([]);
  });
});
