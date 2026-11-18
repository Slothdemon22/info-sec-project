import { describe, expect, it } from "vitest";
import type { RiskThresholds, Threat } from "@policytwin/shared";
import {
  DEFAULT_THRESHOLDS, MAX_SCORE, MIN_SCORE, parseThresholds, resolveThresholds, riskScore, scoreThreats, severityBands,
  severityFor, severityMatrix,
} from "../src";

const threat = (likelihood: Threat["likelihood"], impact: Threat["impact"], id = "T001"): Threat => ({
  id, category: "Spoofing", subjectId: "x", title: "t", likelihood, impact,
  evidence: { ruleId: "R", ruleVersion: "1", reason: "because", subjectId: "x" },
});

describe("severityFor", () => {
  it("includes the threshold itself in the higher band", () => {
    const t = DEFAULT_THRESHOLDS; // 6 / 12 / 20
    expect([5, 6, 11, 12, 19, 20, 25].map((s) => severityFor(s, t))).toEqual(["low", "medium", "medium", "high", "high", "critical", "critical"]);
  });

  it("never gets less severe as the score rises, for every valid configuration", () => {
    const order = ["low", "medium", "high", "critical"];
    for (let m = 1; m <= 23; m++) {
      for (let h = m + 1; h <= 24; h++) {
        for (let c = h + 1; c <= 25; c++) {
          let previous = 0;
          for (let score = MIN_SCORE; score <= MAX_SCORE; score++) {
            const rank = order.indexOf(severityFor(score, { medium: m, high: h, critical: c }));
            expect(rank).toBeGreaterThanOrEqual(previous);
            previous = rank;
          }
        }
      }
    }
  });

  it("puts the first score of each band exactly on its threshold", () => {
    for (const t of [DEFAULT_THRESHOLDS, { medium: 2, high: 3, critical: 4 }, { medium: 10, high: 15, critical: 25 }]) {
      expect(severityFor(t.medium - 1, t)).toBe("low");
      expect(severityFor(t.medium, t)).toBe("medium");
      expect(severityFor(t.high - 1, t)).toBe("medium");
      expect(severityFor(t.high, t)).toBe("high");
      expect(severityFor(t.critical - 1, t)).toBe("high");
      expect(severityFor(t.critical, t)).toBe("critical");
    }
  });
});

describe("parseThresholds", () => {
  it("accepts valid configurations, including the defaults", () => {
    expect(parseThresholds(DEFAULT_THRESHOLDS)).toEqual({ ok: true, thresholds: DEFAULT_THRESHOLDS });
    expect(parseThresholds({ medium: 1, high: 2, critical: 3 }).ok).toBe(true);
    expect(parseThresholds({ medium: 23, high: 24, critical: 25 }).ok).toBe(true);
  });

  it("rejects every kind of bad input with a message naming the field", () => {
    const cases: Array<[unknown, RegExp]> = [
      [undefined, /thresholds/],
      [null, /thresholds/],
      ["6,12,20", /thresholds/],
      [[6, 12, 20], /thresholds/],
      [{}, /medium/],
      [{ medium: 6, high: 12 }, /critical/],
      [{ medium: 6.5, high: 12, critical: 20 }, /medium/],
      [{ medium: "6", high: 12, critical: 20 }, /medium/],
      [{ medium: 0, high: 12, critical: 20 }, /medium/],
      [{ medium: 6, high: 12, critical: 26 }, /critical/],
      [{ medium: -1, high: 12, critical: 20 }, /medium/],
      [{ medium: NaN, high: 12, critical: 20 }, /medium/],
      [{ medium: 12, high: 12, critical: 20 }, /increase/],
      [{ medium: 20, high: 12, critical: 6 }, /increase/],
      [{ medium: 6, high: 12, critical: 20, extra: 1 }, /./],
    ];
    for (const [input, pattern] of cases) {
      const result = parseThresholds(input);
      expect(result.ok, JSON.stringify(input)).toBe(false);
      if (!result.ok) expect(result.errors.join(" ")).toMatch(pattern);
    }
  });

  it("never echoes the rejected value", () => {
    const result = parseThresholds({ medium: "secret-value-123", high: 12, critical: 20 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join(" ")).not.toContain("secret-value-123");
  });
});

describe("resolveThresholds", () => {
  it("uses valid configuration and says so", () => {
    expect(resolveThresholds({ medium: 3, high: 6, critical: 9 })).toEqual({ thresholds: { medium: 3, high: 6, critical: 9 }, source: "config" });
  });
  it("falls back to the defaults for anything invalid", () => {
    for (const bad of [undefined, {}, { medium: 9, high: 3, critical: 1 }, "x"]) {
      expect(resolveThresholds(bad)).toEqual({ thresholds: DEFAULT_THRESHOLDS, source: "default" });
    }
  });
});

describe("riskScore", () => {
  it("multiplies whole numbers from 1 to 5", () => {
    expect(riskScore(1, 1)).toBe(1);
    expect(riskScore(4, 5)).toBe(20);
    expect(riskScore(5, 5)).toBe(MAX_SCORE);
  });
  it("throws on anything else", () => {
    for (const [l, i] of [[0, 3], [6, 3], [3, 0], [3, 6], [1.5, 2], [2, NaN], [-1, 2]]) {
      expect(() => riskScore(l as number, i as number)).toThrow(RangeError);
    }
  });
});

describe("scoreThreats", () => {
  it("scores likelihood x impact and stores the thresholds used", () => {
    const [s] = scoreThreats([threat(4, 5)]);
    expect(s).toEqual({ threatId: "T001", score: 20, severity: "critical", thresholds: DEFAULT_THRESHOLDS });
  });

  it("gives different severities for the same threats under different thresholds", () => {
    const threats = [threat(2, 3, "T001"), threat(4, 4, "T002")];
    expect(scoreThreats(threats).map((s) => s.severity)).toEqual(["medium", "high"]);
    expect(scoreThreats(threats, { medium: 2, high: 3, critical: 4 }).map((s) => s.severity)).toEqual(["critical", "critical"]);
  });

  it("refuses invalid thresholds instead of misclassifying", () => {
    const bad = { medium: 12, high: 6, critical: 20 } as RiskThresholds;
    expect(() => scoreThreats([threat(1, 1)], bad)).toThrow(/Invalid risk thresholds/);
    expect(() => scoreThreats([], bad)).toThrow(RangeError);
  });

  it("is deterministic and keeps the order of the threats", () => {
    const threats = [threat(1, 1, "A"), threat(5, 5, "B"), threat(3, 3, "C")];
    expect(scoreThreats(threats)).toEqual(scoreThreats(threats));
    expect(scoreThreats(threats).map((s) => s.threatId)).toEqual(["A", "B", "C"]);
    expect(scoreThreats([])).toEqual([]);
  });
});

describe("severityMatrix and severityBands", () => {
  it("has 25 cells that agree with severityFor", () => {
    const m = severityMatrix(DEFAULT_THRESHOLDS);
    expect(m).toHaveLength(5);
    for (let l = 1; l <= 5; l++) for (let i = 1; i <= 5; i++) expect(m[l - 1]?.[i - 1]).toBe(severityFor(l * i, DEFAULT_THRESHOLDS));
    expect(m[0]?.[0]).toBe("low");
    expect(m[4]?.[4]).toBe("critical");
  });

  it("is symmetric, because the score is a product", () => {
    const m = severityMatrix({ medium: 4, high: 9, critical: 16 });
    for (let a = 0; a < 5; a++) for (let b = 0; b < 5; b++) expect(m[a]?.[b]).toBe(m[b]?.[a]);
  });

  it("describes bands that cover 1 to 25 without gaps or overlaps", () => {
    for (const t of [DEFAULT_THRESHOLDS, { medium: 2, high: 3, critical: 4 }, { medium: 23, high: 24, critical: 25 }]) {
      const bands = severityBands(t);
      expect(bands[0]?.min).toBe(MIN_SCORE);
      expect(bands[3]?.max).toBe(MAX_SCORE);
      for (let k = 1; k < bands.length; k++) expect((bands[k]?.min ?? 0) - (bands[k - 1]?.max ?? 0)).toBe(1);
    }
    expect(severityBands(DEFAULT_THRESHOLDS)).toEqual([
      { severity: "low", min: 1, max: 5 },
      { severity: "medium", min: 6, max: 11 },
      { severity: "high", min: 12, max: 19 },
      { severity: "critical", min: 20, max: 25 },
    ]);
  });
});
