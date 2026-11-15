import type { ControlConflict } from "@policytwin/shared";

/** Pairs of controls that must not be applied together (T3). Extend via admin configuration later. */
export const CONFLICTING_PAIRS: ReadonlyArray<readonly [string, string, string]> = [
  ["allow-all", "deny-all", "Allow-all and deny-all policies contradict each other."],
  ["plaintext-logging", "pii-redaction", "Plaintext logging defeats PII redaction."],
];

/** FR-5: detect conflicting controls on a single component. */
export function findConflicts(controlIds: string[]): ControlConflict[] {
  const set = new Set(controlIds);
  return CONFLICTING_PAIRS.filter(([a, b]) => set.has(a) && set.has(b)).map(
    ([controlA, controlB, reason]) => ({ controlA, controlB, reason }),
  );
}
