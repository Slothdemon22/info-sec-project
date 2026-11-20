import type { ArchitectureModel, RiskThresholds, Threat } from "@policytwin/shared";
import { mapControls, describeControl, type ControlRef } from "./catalogue";
import { computeResidual, type ResidualRisk } from "./residual";
import { DEFAULT_THRESHOLDS, severityBands, severityFor } from "./risk";
import { RULES, generateThreats } from "./stride";

/**
 * Explanations (FR: every warning, score and decision must be explainable). For each threat this
 * builds the chain a reviewer follows: the facts about the element, the rule that matched, how the
 * score was worked out, what already helps, and what to do about it. Pure and deterministic.
 */

/** In plain words: what could go wrong, and what to do about it. One entry per rule. */
export const RULE_GUIDANCE: Readonly<Record<string, { risk: string; actions: readonly string[] }>> = {
  "STRIDE-ID-001": { risk: "Anyone on the network path between the two ends could read this data.", actions: ["Encrypt the flow (TLS, or mutual TLS between services).", "Set the flow to encrypted in the model once it is."] },
  "STRIDE-ID-002": { risk: "Sensitive stored data has no protection at all, so one mistake or breach exposes it.", actions: ["Map controls to this datastore, starting with encryption at rest and least privilege."] },
  "STRIDE-ID-003": { risk: "Sensitive data crosses the network unencrypted, so anyone on the same segment can read it.", actions: ["Encrypt this flow even though it stays inside one boundary.", "Set the flow to encrypted in the model once it is."] },
  "STRIDE-ID-004": { risk: "Stolen disks, snapshots or backups would reveal the sensitive data in clear text.", actions: ["Add encryption at rest (or tokenization or field-level encryption) for this datastore."] },
  "STRIDE-T-001": { risk: "Someone on the network path could change the data while it is in transit.", actions: ["Add transport protection (TLS or mutual TLS) so changes are detected.", "Set the flow to encrypted in the model once it is."] },
  "STRIDE-T-002": { risk: "Stored data could be altered without anyone noticing.", actions: ["Add integrity checks, restrict who can write (least privilege), or use immutable storage."] },
  "STRIDE-S-001": { risk: "A party on the other side of the boundary could pretend to be the legitimate peer.", actions: ["Authenticate the peer on this flow (mutual TLS, tokens or signed requests).", "Set the flow to authenticated in the model once it is."] },
  "STRIDE-S-002": { risk: "A compromised neighbour could impersonate either end and read or feed sensitive data.", actions: ["Authenticate both ends of this flow even though it stays inside one boundary."] },
  "STRIDE-S-003": { risk: "An outside party is trusted without proving who it is.", actions: ["Require the sender to authenticate (credentials, multi-factor authentication or an API gateway)."] },
  "STRIDE-R-001": { risk: "Actions on sensitive data cannot be traced to a person or system, so they could be denied later.", actions: ["Add audit logging that records who did what and when, and protect the logs from change."] },
  "STRIDE-R-002": { risk: "An outside party's actions on sensitive data leave no trail.", actions: ["Add audit logging at the receiving component for everything this party does."] },
  "STRIDE-D-001": { risk: "One client could flood this process with requests and make it unavailable to everyone.", actions: ["Add rate limiting, a web application firewall or an API gateway in front of the process."] },
  "STRIDE-D-002": { risk: "Several components depend on this datastore, so its failure stops them all.", actions: ["Add backups with tested restores, replication or a high-availability setup."] },
  "STRIDE-E-001": { risk: "Nothing limits what this process can do, so a flaw in it could give an attacker wide access.", actions: ["Map access and hardening controls to this process, starting with least privilege."] },
  "STRIDE-E-002": { risk: "A compromise of this process would give access to everything it can reach, including sensitive data.", actions: ["Limit its privileges (least privilege, role-based access control or sandboxing)."] },
  "STRIDE-E-003": { risk: "An outside party reaches stored data directly, with no process in between to check what it may do.", actions: ["Put a process or API gateway in front of the datastore that enforces authorization.", "Remove the direct flow from the model once it is gone."] },
};

export interface EvidenceStep {
  kind: "element" | "rule" | "score" | "threshold" | "residual";
  text: string;
}

export interface Explanation {
  threatId: string;
  ruleId: string;
  subjectId: string;
  headline: string;
  /** What could go wrong, in one plain sentence. */
  risk: string;
  /** The facts and reasoning behind the finding, in the order a reviewer reads them. */
  evidenceChain: EvidenceStep[];
  severity: string;
  score: number;
  controls: { present: ControlRef[]; recommended: ControlRef[] };
  /** Concrete next steps. */
  actions: string[];
  /** Where to read more about the recommended controls. */
  references: string[];
}

/** One sentence of facts about a component or a flow, taken from the model. */
export function describeSubject(model: ArchitectureModel, subjectId: string): string {
  const boundaryName = (id: string | undefined) => (id ? model.boundaries.find((b) => b.id === id)?.name ?? `unknown boundary "${id}"` : "no trust boundary");
  const component = model.components.find((c) => c.id === subjectId);
  if (component) {
    const controls = component.controls.length > 0 ? component.controls.join(", ") : "none";
    return `${component.type === "process" ? "Process" : component.type === "datastore" ? "Datastore" : "External party"} "${component.name}" (${component.id}) is in ${boundaryName(component.boundaryId)} and handles ${component.classification} data. Controls: ${controls}.`;
  }
  const flow = model.flows.find((f) => f.id === subjectId);
  if (flow) {
    const end = (id: string) => {
      const c = model.components.find((x) => x.id === id);
      return c ? `"${c.name}" (${boundaryName(c.boundaryId)})` : `unknown component "${id}"`;
    };
    return `Flow ${flow.id} goes from ${end(flow.from)} to ${end(flow.to)} over ${flow.protocol}, carries ${flow.classification} data, is ${flow.encrypted ? "encrypted" : "not encrypted"} and ${flow.authenticated ? "authenticated" : "not authenticated"}.`;
  }
  return `The element "${subjectId}" is not in the model.`;
}

export function explainThreats(
  model: ArchitectureModel,
  threats: Threat[],
  thresholds: RiskThresholds = DEFAULT_THRESHOLDS,
): Explanation[] {
  const mappings = new Map(mapControls(model, threats).map((m) => [m.threatId, m]));
  const residuals = new Map<string, ResidualRisk>(computeResidual(model, threats, thresholds).map((r) => [r.threatId, r]));
  const bands = severityBands(thresholds);

  return threats.map((t) => {
    const rule = RULES.find((r) => r.id === t.evidence.ruleId);
    const guidance = RULE_GUIDANCE[t.evidence.ruleId];
    const mapping = mappings.get(t.id);
    const residual = residuals.get(t.id);
    const score = t.likelihood * t.impact;
    const severity = severityFor(score, thresholds);
    const band = bands.find((b) => b.severity === severity);

    const chain: EvidenceStep[] = [
      { kind: "element", text: describeSubject(model, t.subjectId) },
      { kind: "rule", text: `Rule ${t.evidence.ruleId} (version ${t.evidence.ruleVersion}) matched${rule ? `: ${rule.summary}` : "."} ${t.evidence.reason}` },
      { kind: "score", text: `Likelihood ${t.likelihood} × impact ${t.impact} = ${score} out of 25.` },
      {
        kind: "threshold",
        text: `With the thresholds medium ${thresholds.medium}, high ${thresholds.high} and critical ${thresholds.critical}, a score of ${score} is ${severity}${band ? ` (${severity} covers ${band.min} to ${band.max})` : ""}.`,
      },
    ];
    if (residual && residual.reduction > 0) {
      const used = residual.appliedControls.map((a) => `${a.controlId} on ${a.componentId}`).join(", ");
      chain.push({
        kind: "residual",
        text: `Controls already in place (${used}) lower the likelihood by ${Math.round(residual.reduction * 100)}%, leaving a residual score of ${residual.residualScore} (${residual.residualSeverity}).`,
      });
    }

    const recommended = mapping?.recommended ?? [];
    const actions = [...(guidance?.actions ?? ["Review this finding and decide how to address it."])];
    if (recommended.length > 0) actions.push(`Controls that would help: ${recommended.map((c) => c.name).join("; ")}.`);
    const references = [...new Set(recommended.flatMap((c) => describeControl(c.id)?.references ?? []))];

    return {
      threatId: t.id,
      ruleId: t.evidence.ruleId,
      subjectId: t.subjectId,
      headline: t.title,
      risk: guidance?.risk ?? t.evidence.reason,
      evidenceChain: chain,
      severity,
      score,
      controls: { present: mapping?.present ?? [], recommended },
      actions,
      references,
    };
  });
}

/** Generates the threats for a model and explains each one. */
export function explainModel(model: ArchitectureModel, thresholds: RiskThresholds = DEFAULT_THRESHOLDS): Explanation[] {
  return explainThreats(model, generateThreats(model), thresholds);
}
