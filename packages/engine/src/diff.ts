import type { ArchitectureModel, RiskThresholds, Severity } from "@policytwin/shared";
import { computeResidual, summarizeResidual, type ResidualSummary } from "./residual";
import { DEFAULT_THRESHOLDS, scoreThreats } from "./risk";
import { generateThreats } from "./stride";

/** T5: comparing two versions of a model, both what changed in the design and how the risk moved. */

export interface PropertyChange {
  field: string;
  from: unknown;
  to: unknown;
}

export interface ElementChange {
  id: string;
  changes: PropertyChange[];
}

export interface ControlChange {
  componentId: string;
  added: string[];
  removed: string[];
}

export interface ModelDiff {
  addedComponents: string[];
  removedComponents: string[];
  addedFlows: string[];
  removedFlows: string[];
  addedBoundaries: string[];
  removedBoundaries: string[];
  /** Components that exist in both versions but differ, with each changed property. */
  changedComponents: ElementChange[];
  changedFlows: ElementChange[];
  changedBoundaries: ElementChange[];
  /** The control additions and removals of changed components, ready to show on their own. */
  controlChanges: ControlChange[];
  /** True when the two versions describe exactly the same design. */
  identical: boolean;
}

type Keyed = { id: string };

const sortedIds = (items: Keyed[]) => items.map((i) => i.id).sort();
const minus = (a: string[], b: string[]) => a.filter((x) => !b.includes(x));
const norm = (v: unknown): unknown => (v === undefined ? null : v);
const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

function elementChanges<T extends Keyed>(before: T[], after: T[], fields: readonly (keyof T & string)[]): ElementChange[] {
  const afterById = new Map(after.map((x) => [x.id, x]));
  const result: ElementChange[] = [];
  for (const b of [...before].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))) {
    const a = afterById.get(b.id);
    if (!a) continue;
    const changes: PropertyChange[] = [];
    for (const field of fields) {
      const from = b[field];
      const to = a[field];
      if (Array.isArray(from) || Array.isArray(to)) {
        // Lists such as controls are compared as sets: order does not matter.
        const x = [...((from as string[] | undefined) ?? [])].sort();
        const y = [...((to as string[] | undefined) ?? [])].sort();
        if (!sameList(x, y)) changes.push({ field, from: x, to: y });
      } else if (norm(from) !== norm(to)) {
        changes.push({ field, from: norm(from), to: norm(to) });
      }
    }
    if (changes.length > 0) result.push({ id: b.id, changes });
  }
  return result;
}

export function diffModels(before: ArchitectureModel, after: ArchitectureModel): ModelDiff {
  const [bc, ac] = [sortedIds(before.components), sortedIds(after.components)];
  const [bf, af] = [sortedIds(before.flows), sortedIds(after.flows)];
  const [bb, ab] = [sortedIds(before.boundaries), sortedIds(after.boundaries)];

  const changedComponents = elementChanges(before.components, after.components, ["name", "type", "boundaryId", "classification", "controls"]);
  const changedFlows = elementChanges(before.flows, after.flows, ["from", "to", "label", "protocol", "encrypted", "authenticated", "classification"]);
  const changedBoundaries = elementChanges(before.boundaries, after.boundaries, ["name"]);

  const controlChanges: ControlChange[] = changedComponents.flatMap((c) => {
    const change = c.changes.find((p) => p.field === "controls");
    if (!change) return [];
    const [from, to] = [change.from as string[], change.to as string[]];
    return [{ componentId: c.id, added: minus(to, from), removed: minus(from, to) }];
  });

  const diff = {
    addedComponents: minus(ac, bc),
    removedComponents: minus(bc, ac),
    addedFlows: minus(af, bf),
    removedFlows: minus(bf, af),
    addedBoundaries: minus(ab, bb),
    removedBoundaries: minus(bb, ab),
    changedComponents,
    changedFlows,
    changedBoundaries,
    controlChanges,
  };
  const identical = Object.values(diff).every((v) => v.length === 0) && before.name === after.name;
  return { ...diff, identical };
}

// ---------------------------------------------------------------------------------------------
// Risk delta
// ---------------------------------------------------------------------------------------------

export interface ThreatRef {
  /** `ruleId|subjectId`: the same finding in two versions has the same key. */
  key: string;
  ruleId: string;
  subjectId: string;
  title: string;
  severity: Severity;
  score: number;
}

export type Verdict = "improved" | "worse" | "mixed" | "unchanged";

export interface RiskDelta {
  threats: { before: number; after: number; delta: number };
  totalScore: { before: number; after: number; delta: number };
  bySeverity: Record<Severity, { before: number; after: number; delta: number }>;
  added: ThreatRef[];
  removed: ThreatRef[];
  changedSeverity: Array<ThreatRef & { from: Severity; to: Severity }>;
  residual: { before: ResidualSummary; after: ResidualSummary };
  verdict: Verdict;
}

const SEVERITIES: Severity[] = ["low", "medium", "high", "critical"];
const severe = (s: Severity) => s === "high" || s === "critical";

function refs(model: ArchitectureModel, thresholds: RiskThresholds) {
  const threats = generateThreats(model);
  const scores = scoreThreats(threats, thresholds);
  const residual = summarizeResidual(computeResidual(model, threats, thresholds));
  const list: ThreatRef[] = threats.map((t, i) => ({
    key: `${t.evidence.ruleId}|${t.subjectId}`,
    ruleId: t.evidence.ruleId,
    subjectId: t.subjectId,
    title: t.title,
    severity: scores[i]?.severity ?? "low",
    score: scores[i]?.score ?? 0,
  }));
  return { list, residual, total: list.reduce((n, r) => n + r.score, 0) };
}

/** How the risk changed between two versions, judged with the same thresholds on both sides. */
export function riskDelta(before: ArchitectureModel, after: ArchitectureModel, thresholds: RiskThresholds = DEFAULT_THRESHOLDS): RiskDelta {
  const a = refs(before, thresholds);
  const b = refs(after, thresholds);
  const beforeByKey = new Map(a.list.map((r) => [r.key, r]));
  const afterByKey = new Map(b.list.map((r) => [r.key, r]));

  const added = b.list.filter((r) => !beforeByKey.has(r.key));
  const removed = a.list.filter((r) => !afterByKey.has(r.key));
  const changedSeverity = b.list
    .filter((r) => beforeByKey.has(r.key) && beforeByKey.get(r.key)?.severity !== r.severity)
    .map((r) => ({ ...r, from: beforeByKey.get(r.key)?.severity ?? "low", to: r.severity }));

  const bySeverity = Object.fromEntries(
    SEVERITIES.map((s) => {
      const x = a.list.filter((r) => r.severity === s).length;
      const y = b.list.filter((r) => r.severity === s).length;
      return [s, { before: x, after: y, delta: y - x }];
    }),
  ) as RiskDelta["bySeverity"];

  const nothingChanged = added.length === 0 && removed.length === 0 && changedSeverity.length === 0 && a.total === b.total;
  const addedSevere = added.filter((r) => severe(r.severity)).length;
  const removedSevere = removed.filter((r) => severe(r.severity)).length;
  const verdict: Verdict = nothingChanged
    ? "unchanged"
    : b.total < a.total && addedSevere === 0
      ? "improved"
      : b.total > a.total && removedSevere === 0
        ? "worse"
        : "mixed";

  return {
    threats: { before: a.list.length, after: b.list.length, delta: b.list.length - a.list.length },
    totalScore: { before: a.total, after: b.total, delta: b.total - a.total },
    bySeverity,
    added,
    removed,
    changedSeverity,
    residual: { before: a.residual, after: b.residual },
    verdict,
  };
}
