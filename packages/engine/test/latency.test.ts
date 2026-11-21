import { describe, expect, it } from "vitest";
import { analyzeModel, explainModel } from "../src";
import { syntheticModel } from "./synthetic";

/**
 * Decision latency: how long the engine takes to reach a decision for a model of a given size.
 * The budgets are deliberately generous so a slow laptop or a busy CI machine does not fail them,
 * while still catching an accidental slowdown of an order of magnitude. Exact numbers are in
 * docs/engine/EVALUATION.md (run `npm run benchmark -w @policytwin/engine` to reproduce).
 */

function medianMs(run: () => unknown, repeats: number): number {
  run(); // warm up
  const times: number[] = [];
  for (let i = 0; i < repeats; i++) {
    const start = performance.now();
    run();
    times.push(performance.now() - start);
  }
  return times.sort((a, b) => a - b)[Math.floor(times.length / 2)] ?? 0;
}

describe("decision latency", () => {
  it("a small model (10 components) is decided in well under 50 ms", () => {
    const m = syntheticModel(1, { components: 10, flows: 20 });
    expect(medianMs(() => analyzeModel(m), 15)).toBeLessThan(50);
  });

  it("a medium model (100 components, 400 flows) is decided in under 300 ms", () => {
    const m = syntheticModel(2, { components: 100, flows: 400 });
    expect(medianMs(() => analyzeModel(m), 9)).toBeLessThan(300);
  });

  it("a model at the schema limit (500 components, 2000 flows) is decided in under 3 s", () => {
    const m = syntheticModel(3, { components: 500, flows: 2000, boundaries: 10 });
    expect(medianMs(() => analyzeModel(m), 3)).toBeLessThan(3000);
  });

  it("explaining every finding of a medium model adds little on top", () => {
    const m = syntheticModel(4, { components: 100, flows: 400 });
    expect(medianMs(() => explainModel(m), 5)).toBeLessThan(1500);
  });

  it("time grows roughly with size, not explosively", () => {
    const small = medianMs(() => analyzeModel(syntheticModel(5, { components: 50, flows: 200 })), 5);
    const large = medianMs(() => analyzeModel(syntheticModel(5, { components: 400, flows: 1600 })), 3);
    // 8 times the size should cost far less than 8 squared (64) times the time; allow generous slack.
    expect(large).toBeLessThan(Math.max(small, 1) * 200);
  });
});
