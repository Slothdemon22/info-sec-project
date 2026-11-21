import { describe, expect, it } from "vitest";
import type { ArchitectureModel } from "@policytwin/shared";
import {
  MAX_REDUCTION, analyzeModel, diffModels, explainModel, generateThreats, riskDelta, severityFor, validateModel,
} from "../src";
import { syntheticModel } from "./synthetic";

/** 150 random but reproducible models of mixed size. A failure names the seed to replay. */
const SEEDS = Array.from({ length: 150 }, (_, i) => i + 1);
const modelFor = (seed: number): ArchitectureModel => syntheticModel(seed, { components: 1 + (seed % 40), flows: seed % 70 });
const each = (check: (m: ArchitectureModel, seed: number) => void) => {
  for (const seed of SEEDS) check(modelFor(seed), seed);
};

describe("invariants over random models", () => {
  it("analysis is deterministic", () => {
    each((m, seed) => expect(analyzeModel(m), `seed ${seed}`).toEqual(analyzeModel(m)));
  });

  it("threat ids run T001, T002, ... without gaps", () => {
    each((m, seed) => {
      const ids = generateThreats(m).map((t) => t.id);
      expect(ids, `seed ${seed}`).toEqual(ids.map((_, i) => `T${String(i + 1).padStart(3, "0")}`));
    });
  });

  it("every threat names a rule, a version and a reason, and refers to something in the model", () => {
    each((m, seed) => {
      const known = new Set([...m.components.map((c) => c.id), ...m.flows.map((f) => f.id)]);
      for (const t of generateThreats(m)) {
        expect(t.evidence.ruleId, `seed ${seed}`).toMatch(/^STRIDE-/);
        expect(t.evidence.reason.length).toBeGreaterThan(5);
        expect(known.has(t.subjectId), `seed ${seed} ${t.subjectId}`).toBe(true);
        expect(t.likelihood).toBeGreaterThanOrEqual(1);
        expect(t.likelihood).toBeLessThanOrEqual(5);
        expect(t.impact).toBeGreaterThanOrEqual(1);
        expect(t.impact).toBeLessThanOrEqual(5);
      }
    });
  });

  it("scores stay between 1 and 25 and severity follows the thresholds", () => {
    each((m, seed) => {
      const a = analyzeModel(m);
      a.scores.forEach((s) => {
        expect(s.score, `seed ${seed}`).toBeGreaterThanOrEqual(1);
        expect(s.score).toBeLessThanOrEqual(25);
        expect(s.severity).toBe(severityFor(s.score, a.thresholds));
      });
    });
  });

  it("residual risk is never above inherent risk, and the reduction is capped", () => {
    each((m, seed) => {
      for (const r of analyzeModel(m).residual) {
        expect(r.residualScore, `seed ${seed}`).toBeLessThanOrEqual(r.inherentScore);
        expect(r.reduction).toBeGreaterThanOrEqual(0);
        expect(r.reduction).toBeLessThanOrEqual(MAX_REDUCTION);
      }
    });
  });

  it("explains every threat exactly once", () => {
    each((m, seed) => {
      const explained = explainModel(m);
      expect(explained.map((e) => e.threatId), `seed ${seed}`).toEqual(generateThreats(m).map((t) => t.id));
      for (const e of explained) expect(JSON.stringify(e)).not.toMatch(/undefined|NaN/);
    });
  });

  it("validation is deterministic and reports a code and message for every issue", () => {
    each((m, seed) => {
      const issues = validateModel(m);
      expect(issues, `seed ${seed}`).toEqual(validateModel(m));
      for (const i of issues) {
        expect(i.code).toMatch(/^[A-Z_]+$/);
        expect(i.message.length).toBeGreaterThan(5);
      }
    });
  });

  it("comparing a model with itself shows no change", () => {
    each((m, seed) => {
      expect(diffModels(m, m).identical, `seed ${seed}`).toBe(true);
      expect(riskDelta(m, m).verdict).toBe("unchanged");
    });
  });

  it("comparing is symmetric: what one direction adds, the other removes", () => {
    for (const seed of SEEDS.slice(0, 40)) {
      const a = modelFor(seed);
      const b = modelFor(seed + 1000);
      const forward = riskDelta(a, b);
      const backward = riskDelta(b, a);
      expect(backward.added.map((r) => r.key).sort(), `seed ${seed}`).toEqual(forward.removed.map((r) => r.key).sort());
      expect(backward.totalScore.delta).toBe(-forward.totalScore.delta);
    }
  });
});

describe("making a design safer never creates more findings", () => {
  it("encrypting a flow never adds a threat", () => {
    each((m, seed) => {
      const before = generateThreats(m).length;
      for (const f of m.flows.slice(0, 3)) {
        const safer = { ...m, flows: m.flows.map((x) => (x.id === f.id ? { ...x, encrypted: true } : x)) };
        expect(generateThreats(safer).length, `seed ${seed} flow ${f.id}`).toBeLessThanOrEqual(before);
      }
    });
  });

  it("authenticating a flow never adds a threat", () => {
    each((m, seed) => {
      const before = generateThreats(m).length;
      for (const f of m.flows.slice(0, 3)) {
        const safer = { ...m, flows: m.flows.map((x) => (x.id === f.id ? { ...x, authenticated: true } : x)) };
        expect(generateThreats(safer).length, `seed ${seed} flow ${f.id}`).toBeLessThanOrEqual(before);
      }
    });
  });

  it("adding a control to a component never adds a threat", () => {
    each((m, seed) => {
      const before = generateThreats(m).length;
      for (const c of m.components.slice(0, 3)) {
        for (const control of ["audit-logging", "rate-limiting", "encryption-at-rest", "least-privilege", "backup"]) {
          const safer = { ...m, components: m.components.map((x) => (x.id === c.id ? { ...x, controls: [...x.controls, control] } : x)) };
          expect(generateThreats(safer).length, `seed ${seed} ${c.id} + ${control}`).toBeLessThanOrEqual(before);
        }
      }
    });
  });

  it("the risk verdict agrees: a safer design is never judged worse", () => {
    for (const seed of SEEDS.slice(0, 60)) {
      const m = modelFor(seed);
      const safer = { ...m, flows: m.flows.map((f) => ({ ...f, encrypted: true, authenticated: true })) };
      expect(["improved", "unchanged"], `seed ${seed}`).toContain(riskDelta(m, safer).verdict);
    }
  });
});
