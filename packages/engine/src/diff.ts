import type { ArchitectureModel } from "@policytwin/shared";

export interface ModelDiff {
  addedComponents: string[];
  removedComponents: string[];
  addedFlows: string[];
  removedFlows: string[];
}

/** T5: compare two model versions by element id. */
export function diffModels(before: ArchitectureModel, after: ArchitectureModel): ModelDiff {
  const ids = (xs: { id: string }[]) => new Set(xs.map((x) => x.id));
  const [bc, ac, bf, af] = [
    ids(before.components),
    ids(after.components),
    ids(before.flows),
    ids(after.flows),
  ];
  const minus = (a: Set<string>, b: Set<string>) => [...a].filter((x) => !b.has(x)).sort();
  return {
    addedComponents: minus(ac, bc),
    removedComponents: minus(bc, ac),
    addedFlows: minus(af, bf),
    removedFlows: minus(bf, af),
  };
}
