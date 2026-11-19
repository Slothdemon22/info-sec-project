import type { Threat } from "@policytwin/shared";
import type { ResidualRisk } from "@policytwin/engine";

export { SEVERITY_COLOR } from "../theme";

export type RiskView = "inherent" | "residual";

/** The matrix cell (likelihood, impact) a threat falls in. In the residual view, controls lower the likelihood. */
export function cellOf(threat: Threat, view: RiskView = "inherent", residuals?: ReadonlyMap<string, ResidualRisk>): { likelihood: number; impact: number } {
  const residual = view === "residual" ? residuals?.get(threat.id) : undefined;
  return { likelihood: residual?.residualLikelihood ?? threat.likelihood, impact: threat.impact };
}

/** counts[likelihood-1][impact-1] = number of threats in that cell. */
export function buildMatrix(threats: Threat[], view: RiskView = "inherent", residuals?: ReadonlyMap<string, ResidualRisk>): number[][] {
  const m = Array.from({ length: 5 }, () => Array<number>(5).fill(0));
  for (const t of threats) {
    const { likelihood, impact } = cellOf(t, view, residuals);
    const row = m[likelihood - 1];
    if (row) row[impact - 1] = (row[impact - 1] ?? 0) + 1;
  }
  return m;
}

/** The threats that fall in one cell, for filtering a list by clicking that cell. */
export function threatsInCell<T extends { threat: Threat }>(rows: T[], likelihood: number, impact: number, view: RiskView = "inherent", residuals?: ReadonlyMap<string, ResidualRisk>): T[] {
  return rows.filter((r) => {
    const c = cellOf(r.threat, view, residuals);
    return c.likelihood === likelihood && c.impact === impact;
  });
}
