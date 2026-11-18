import type { ArchitectureModel, RiskThresholds, Severity, StrideCategory, Threat } from "@policytwin/shared";
import { DEFAULT_THRESHOLDS, severityFor } from "./risk";

/**
 * Residual risk: what is left of a threat after the controls that are already in place are taken
 * into account. Inherent risk is the plain likelihood x impact. A control lowers the *likelihood*
 * of the kinds of threat it addresses; it never changes the impact, because a successful attack is
 * just as damaging whatever was in the way.
 */

/** How much each control lowers the likelihood of each STRIDE category, from 0 (nothing) to 1 (everything). */
export const CONTROL_EFFECT: Readonly<Record<string, Partial<Record<StrideCategory, number>>>> = {
  tls: { InformationDisclosure: 0.3, Tampering: 0.3 },
  mtls: { Spoofing: 0.5, InformationDisclosure: 0.3, Tampering: 0.3 },
  mfa: { Spoofing: 0.5, ElevatedPrivilege: 0.2 },
  rbac: { Spoofing: 0.2, ElevatedPrivilege: 0.4 },
  abac: { ElevatedPrivilege: 0.4 },
  "api-gateway": { Spoofing: 0.2, DenialOfService: 0.3 },
  "least-privilege": { InformationDisclosure: 0.2, Tampering: 0.3, ElevatedPrivilege: 0.5 },
  sandbox: { ElevatedPrivilege: 0.5 },
  "secure-boot": { Tampering: 0.2, ElevatedPrivilege: 0.2 },
  "encryption-at-rest": { InformationDisclosure: 0.5 },
  "disk-encryption": { InformationDisclosure: 0.4 },
  "field-encryption": { InformationDisclosure: 0.5 },
  tokenization: { InformationDisclosure: 0.5 },
  "integrity-checks": { Tampering: 0.5 },
  "code-signing": { Tampering: 0.4 },
  "immutable-storage": { Tampering: 0.5 },
  "input-validation": { Tampering: 0.3, ElevatedPrivilege: 0.2 },
  waf: { Tampering: 0.2, DenialOfService: 0.4 },
  "rate-limiting": { DenialOfService: 0.5 },
  "ddos-protection": { DenialOfService: 0.6 },
  "load-balancer": { DenialOfService: 0.4 },
  backup: { DenialOfService: 0.3 },
  replication: { DenialOfService: 0.4 },
  "high-availability": { DenialOfService: 0.5 },
  "audit-logging": { Repudiation: 0.6 },
  logging: { Repudiation: 0.4 },
  siem: { Repudiation: 0.5 },
};

/** No combination of controls removes more than this share of the likelihood. Nothing is ever risk-free. */
export const MAX_REDUCTION = 0.8;

export interface AppliedControl {
  controlId: string;
  /** The component the control is on. */
  componentId: string;
  reduction: number;
}

export interface ResidualRisk {
  threatId: string;
  inherentScore: number;
  inherentSeverity: Severity;
  residualLikelihood: number;
  residualScore: number;
  residualSeverity: Severity;
  /** Combined reduction of the likelihood, between 0 and MAX_REDUCTION. */
  reduction: number;
  appliedControls: AppliedControl[];
}

/** The components a threat is about: the component itself, or both ends of a flow. */
function subjectComponents(model: ArchitectureModel, subjectId: string): string[] {
  if (model.components.some((c) => c.id === subjectId)) return [subjectId];
  const flow = model.flows.find((f) => f.id === subjectId);
  return flow ? [...new Set([flow.from, flow.to])] : [];
}

export function computeResidual(
  model: ArchitectureModel,
  threats: Threat[],
  thresholds: RiskThresholds = DEFAULT_THRESHOLDS,
): ResidualRisk[] {
  const byId = new Map(model.components.map((c) => [c.id, c]));
  return threats.map((t) => {
    const applied: AppliedControl[] = [];
    for (const componentId of subjectComponents(model, t.subjectId)) {
      for (const controlId of new Set(byId.get(componentId)?.controls ?? [])) {
        const reduction = CONTROL_EFFECT[controlId]?.[t.category];
        if (reduction) applied.push({ controlId, componentId, reduction });
      }
    }
    // Independent controls combine: each one removes its share of what is still left.
    const remaining = applied.reduce((left, a) => left * (1 - a.reduction), 1);
    const reduction = Math.min(MAX_REDUCTION, Math.round((1 - remaining) * 1000) / 1000);
    const residualLikelihood = Math.max(1, Math.round(t.likelihood * (1 - reduction)));
    const inherentScore = t.likelihood * t.impact;
    const residualScore = residualLikelihood * t.impact;
    return {
      threatId: t.id,
      inherentScore,
      inherentSeverity: severityFor(inherentScore, thresholds),
      residualLikelihood,
      residualScore,
      residualSeverity: severityFor(residualScore, thresholds),
      reduction,
      appliedControls: applied,
    };
  });
}

export interface ResidualSummary {
  threats: number;
  inherent: Record<Severity, number>;
  residual: Record<Severity, number>;
  inherentTotal: number;
  residualTotal: number;
  /** How much of the total risk score the controls remove, in percent with one decimal. */
  reductionPercent: number;
}

export function summarizeResidual(entries: ResidualRisk[]): ResidualSummary {
  const zero = (): Record<Severity, number> => ({ low: 0, medium: 0, high: 0, critical: 0 });
  const inherent = zero();
  const residual = zero();
  let inherentTotal = 0;
  let residualTotal = 0;
  for (const e of entries) {
    inherent[e.inherentSeverity] += 1;
    residual[e.residualSeverity] += 1;
    inherentTotal += e.inherentScore;
    residualTotal += e.residualScore;
  }
  const reductionPercent = inherentTotal === 0 ? 0 : Math.round(((inherentTotal - residualTotal) / inherentTotal) * 1000) / 10;
  return { threats: entries.length, inherent, residual, inherentTotal, residualTotal, reductionPercent };
}
