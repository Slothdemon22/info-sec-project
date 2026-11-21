import type { ModelDiff, PropertyChange } from "@policytwin/engine";
import type { Comparison } from "../api/types";

/** Words for a comparison of two versions. Pure, so the screen only lays them out. */

export function valueText(v: unknown): string {
  if (v === null || v === undefined || v === "") return "none";
  if (Array.isArray(v)) return v.length === 0 ? "none" : v.join(", ");
  if (typeof v === "boolean") return v ? "yes" : "no";
  return String(v);
}

export function describeChange(c: PropertyChange): string {
  return `${c.field}: ${valueText(c.from)} → ${valueText(c.to)}`;
}

/** Counts shown at the top of the structure section. */
export function structureCounts(d: ModelDiff): { added: number; removed: number; changed: number } {
  return {
    added: d.addedComponents.length + d.addedFlows.length + d.addedBoundaries.length,
    removed: d.removedComponents.length + d.removedFlows.length + d.removedBoundaries.length,
    changed: d.changedComponents.length + d.changedFlows.length + d.changedBoundaries.length,
  };
}

/** "+2 high" or "−1 critical" for each severity that moved, most serious first. */
export function riskDeltaText(delta: Comparison["risk"]["delta"]): string[] {
  return ["critical", "high", "medium", "low"]
    .filter((s) => (delta[s] ?? 0) !== 0)
    .map((s) => `${(delta[s] ?? 0) > 0 ? "+" : "−"}${Math.abs(delta[s] ?? 0)} ${s}`);
}

export const sameVersion = (from: number, to: number): boolean => from === to;
