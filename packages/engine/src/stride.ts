import type { ArchitectureModel, Component, DataFlow, Threat } from "@policytwin/shared";

export const RULESET_VERSION = "1.0.0";

function boundaryOf(model: ArchitectureModel, componentId: string): string | undefined {
  return model.components.find((c) => c.id === componentId)?.boundaryId;
}

/**
 * A flow crosses a boundary when its endpoints sit in different boundaries. If either endpoint has
 * no boundary the trust relationship is unknown, so we conservatively treat the flow as crossing
 * (validateModel reports the missing boundary separately).
 */
function crossesBoundary(model: ArchitectureModel, f: DataFlow): boolean {
  const a = boundaryOf(model, f.from);
  const b = boundaryOf(model, f.to);
  return a === undefined || b === undefined || a !== b;
}

const HIGH_CLASS = new Set(["confidential", "restricted"]);

/** FR-3: rule-based STRIDE generation. Each threat carries the rule, version and reason. */
export function generateThreats(model: ArchitectureModel): Threat[] {
  const threats: Threat[] = [];
  let n = 0;
  const add = (t: Omit<Threat, "id">) => threats.push({ ...t, id: `T${String(++n).padStart(3, "0")}` });

  for (const f of model.flows) {
    const cross = crossesBoundary(model, f);
    const ev = (ruleId: string, reason: string) => ({
      ruleId,
      ruleVersion: RULESET_VERSION,
      reason,
      subjectId: f.id,
    });

    if (cross && !f.encrypted) {
      add({
        category: "InformationDisclosure",
        subjectId: f.id,
        title: `Unencrypted flow ${f.id} crosses a trust boundary`,
        likelihood: 4,
        impact: HIGH_CLASS.has(f.classification) ? 5 : 3,
        evidence: ev("STRIDE-ID-001", "Flow crosses a trust boundary without encryption."),
      });
      add({
        category: "Tampering",
        subjectId: f.id,
        title: `Flow ${f.id} can be modified in transit`,
        likelihood: 3,
        impact: 4,
        evidence: ev("STRIDE-T-001", "Cross-boundary flow without transport protection."),
      });
    }
    if (cross && !f.authenticated) {
      add({
        category: "Spoofing",
        subjectId: f.id,
        title: `Unauthenticated flow ${f.id} crosses a trust boundary`,
        likelihood: 4,
        impact: 4,
        evidence: ev("STRIDE-S-001", "Cross-boundary flow without peer authentication."),
      });
    }
  }

  for (const c of model.components) {
    threatsForComponent(c, add);
  }
  return threats;
}

function threatsForComponent(c: Component, add: (t: Omit<Threat, "id">) => void): void {
  const ev = (ruleId: string, reason: string) => ({
    ruleId,
    ruleVersion: RULESET_VERSION,
    reason,
    subjectId: c.id,
  });
  if (c.type === "datastore" && HIGH_CLASS.has(c.classification) && c.controls.length === 0) {
    add({
      category: "InformationDisclosure",
      subjectId: c.id,
      title: `Datastore ${c.name} holds ${c.classification} data with no controls`,
      likelihood: 3,
      impact: 5,
      evidence: ev("STRIDE-ID-002", "Sensitive datastore has no mapped controls."),
    });
  }
  if (c.type === "process" && c.controls.length === 0) {
    add({
      category: "ElevatedPrivilege",
      subjectId: c.id,
      title: `Process ${c.name} has no mapped controls`,
      likelihood: 2,
      impact: 4,
      evidence: ev("STRIDE-E-001", "Process has no access or hardening controls mapped."),
    });
  }
}
