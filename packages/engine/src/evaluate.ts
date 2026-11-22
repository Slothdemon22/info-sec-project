import type { ArchitectureModel, StrideCategory } from "@policytwin/shared";
import { generateThreats, RULES } from "./stride";

/**
 * Measuring the engine against a human's answer. For each model a reviewer says which problems
 * exist; the engine says which it found. A finding is the pair (STRIDE category, element), so two
 * rules reporting the same kind of problem on the same element count once.
 *
 *   true positive  = reported by both
 *   false positive = reported by the engine only (a warning nobody asked for)
 *   false negative = reported by the reviewer only (a real problem the engine missed)
 */

export const STRIDE_LETTERS: Readonly<Record<string, StrideCategory>> = {
  S: "Spoofing",
  T: "Tampering",
  R: "Repudiation",
  ID: "InformationDisclosure",
  D: "DenialOfService",
  E: "ElevatedPrivilege",
};

/** Parses "ID f1" into a finding. Returns null for anything that is not "<letter> <element id>". */
export function parseLabel(label: string): { category: StrideCategory; subjectId: string } | null {
  const [letter, subjectId, ...rest] = label.trim().split(/\s+/);
  const category = letter ? STRIDE_LETTERS[letter] : undefined;
  return category && subjectId && rest.length === 0 ? { category, subjectId } : null;
}

export interface LabeledCase {
  name: string;
  model: ArchitectureModel;
  /** The reviewer's findings, as "<letter> <element id>". */
  expected: string[];
}

export interface Counts {
  tp: number;
  fp: number;
  fn: number;
}

export interface Rates extends Counts {
  precision: number;
  recall: number;
  f1: number;
}

export interface CaseResult {
  name: string;
  truePositives: string[];
  falsePositives: string[];
  falseNegatives: string[];
}

export interface Evaluation {
  cases: CaseResult[];
  overall: Rates;
  byCategory: Record<StrideCategory, Rates>;
  /** Warnings raised on models the reviewer judged sound (no expected findings). */
  falsePositivesOnGoodModels: number;
  goodModels: number;
  /** Rules that fired at least once, and rules that never fired on any case. */
  ruleCoverage: { fired: string[]; neverFired: string[] };
}

const label = (category: StrideCategory, subjectId: string) => `${category} ${subjectId}`;

function rates({ tp, fp, fn }: Counts): Rates {
  const precision = tp + fp === 0 ? 1 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 1 : tp / (tp + fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return { tp, fp, fn, precision, recall, f1 };
}

export function evaluate(cases: LabeledCase[]): Evaluation {
  const fired = new Set<string>();
  const results: CaseResult[] = [];
  const totals: Counts = { tp: 0, fp: 0, fn: 0 };
  const perCategory = new Map<StrideCategory, Counts>();
  const bump = (category: StrideCategory, key: keyof Counts) => {
    const c = perCategory.get(category) ?? { tp: 0, fp: 0, fn: 0 };
    c[key] += 1;
    perCategory.set(category, c);
    totals[key] += 1;
  };

  let falsePositivesOnGoodModels = 0;
  let goodModels = 0;
  for (const c of cases) {
    const threats = generateThreats(c.model);
    threats.forEach((t) => fired.add(t.evidence.ruleId));
    const found = new Map(threats.map((t) => [label(t.category, t.subjectId), t.category]));
    const wanted = new Map<string, StrideCategory>();
    for (const text of c.expected) {
      const parsed = parseLabel(text);
      if (!parsed) throw new RangeError(`Bad label "${text}" in ${c.name}`);
      wanted.set(label(parsed.category, parsed.subjectId), parsed.category);
    }

    const result: CaseResult = { name: c.name, truePositives: [], falsePositives: [], falseNegatives: [] };
    for (const [key, category] of found) {
      if (wanted.has(key)) {
        result.truePositives.push(key);
        bump(category, "tp");
      } else {
        result.falsePositives.push(key);
        bump(category, "fp");
      }
    }
    for (const [key, category] of wanted) {
      if (!found.has(key)) {
        result.falseNegatives.push(key);
        bump(category, "fn");
      }
    }
    if (c.expected.length === 0) {
      goodModels += 1;
      falsePositivesOnGoodModels += result.falsePositives.length;
    }
    results.push(result);
  }

  const byCategory = Object.fromEntries(
    (Object.values(STRIDE_LETTERS) as StrideCategory[]).map((cat) => [cat, rates(perCategory.get(cat) ?? { tp: 0, fp: 0, fn: 0 })]),
  ) as Record<StrideCategory, Rates>;

  const ids = RULES.map((r) => r.id);
  return {
    cases: results,
    overall: rates(totals),
    byCategory,
    falsePositivesOnGoodModels,
    goodModels,
    ruleCoverage: { fired: ids.filter((id) => fired.has(id)), neverFired: ids.filter((id) => !fired.has(id)) },
  };
}
