import type { Severity, Threat } from "@policytwin/shared";

/** counts[likelihood-1][impact-1] = number of threats in that cell. */
export function buildMatrix(threats: Threat[]): number[][] {
  const m = Array.from({ length: 5 }, () => Array<number>(5).fill(0));
  for (const t of threats) {
    const row = m[t.likelihood - 1];
    if (row) row[t.impact - 1] = (row[t.impact - 1] ?? 0) + 1;
  }
  return m;
}

export const SEVERITY_COLOR: Record<Severity, string> = {
  low: "teal",
  medium: "yellow",
  high: "orange",
  critical: "red",
};
