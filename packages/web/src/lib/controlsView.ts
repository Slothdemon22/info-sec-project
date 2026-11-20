import { DEFAULT_CONFLICT_RULES, findAllConflicts, findControlContradictions, isKnownControl, type ControlContradiction, type ModelConflict } from "@policytwin/engine";
import type { ArchitectureModel } from "@policytwin/shared";

/** What is wrong with the controls claimed in a model, worked out from the draft on screen. */

export interface ControlWarnings {
  conflicts: ModelConflict[];
  contradictions: ControlContradiction[];
  /** Number of warnings per component id. */
  perComponent: Map<string, number>;
  total: number;
}

export function controlWarnings(model: ArchitectureModel): ControlWarnings {
  const conflicts = findAllConflicts(model, DEFAULT_CONFLICT_RULES);
  const contradictions = findControlContradictions(model);
  const perComponent = new Map<string, number>();
  for (const w of [...conflicts, ...contradictions]) perComponent.set(w.componentId, (perComponent.get(w.componentId) ?? 0) + 1);
  return { conflicts, contradictions, perComponent, total: conflicts.length + contradictions.length };
}

/** Adds the control when it is absent and removes it when present, keeping the order stable. */
export function toggleControl(controls: readonly string[], id: string): string[] {
  return controls.includes(id) ? controls.filter((c) => c !== id) : [...controls, id];
}

/** Control ids on a component that the catalogue does not know, which no rule can reason about. */
export const unknownOn = (controls: readonly string[]): string[] => controls.filter((c) => !isKnownControl(c));
