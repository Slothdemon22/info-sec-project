import { describe, expect, it } from "vitest";
import type { Threat } from "@policytwin/shared";
import { buildMatrix } from "../src/lib/matrix";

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
