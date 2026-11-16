import type { ArchitectureModel, Component, DataFlow, StrideCategory, Threat } from "@policytwin/shared";

export const RULESET_VERSION = "1.0.0";

type Classification = Component["classification"];
type Level = Threat["likelihood"];

/** Data that needs extra protection. */
export const isSensitive = (c: Classification): boolean => c === "confidential" || c === "restricted";

/** How bad it is when data of this classification is hit: public 2, internal 3, confidential 4, restricted 5. */
export function impactFor(c: Classification): Level {
  return c === "restricted" ? 5 : c === "confidential" ? 4 : c === "internal" ? 3 : 2;
}

/** Controls that protect stored data from being altered. */
export const INTEGRITY_CONTROLS = ["integrity-checks", "least-privilege", "input-validation", "code-signing", "immutable-storage"] as const;

/** Everything a rule may look at. Built once per analysis. */
export interface RuleContext {
  model: ArchitectureModel;
  component(id: string): Component | undefined;
  /** True when both ends are in different boundaries, or either end's boundary is unknown (then trust is unproven). */
  crossesBoundary(flow: DataFlow): boolean;
  hasAnyControl(component: Component, controls: readonly string[]): boolean;
}

export interface RuleHit {
  title: string;
  likelihood: Level;
  impact: Level;
  reason: string;
}

interface RuleBase {
  /** Stable id such as STRIDE-S-001. Never reused for a different rule. */
  id: string;
  category: StrideCategory;
  /** One sentence describing when the rule fires. Used in the rule catalogue. */
  summary: string;
}
export interface FlowRule extends RuleBase {
  scope: "flow";
  evaluate(flow: DataFlow, ctx: RuleContext): RuleHit | null;
}
export interface ComponentRule extends RuleBase {
  scope: "component";
  evaluate(component: Component, ctx: RuleContext): RuleHit | null;
}
export type Rule = FlowRule | ComponentRule;

const fromExternal = (f: DataFlow, ctx: RuleContext) => ctx.component(f.from)?.type === "external";

export const RULES: readonly Rule[] = [
  // ---- Information disclosure ----
  {
    id: "STRIDE-ID-001", category: "InformationDisclosure", scope: "flow",
    summary: "A flow crosses a trust boundary without encryption.",
    evaluate: (f, ctx) =>
      ctx.crossesBoundary(f) && !f.encrypted
        ? {
            title: `Unencrypted flow ${f.id} crosses a trust boundary`,
            likelihood: 4,
            impact: isSensitive(f.classification) ? 5 : 3,
            reason: "Flow crosses a trust boundary without encryption.",
          }
        : null,
  },
  // ---- Tampering ----
  {
    id: "STRIDE-T-001", category: "Tampering", scope: "flow",
    summary: "A flow crosses a trust boundary without transport protection.",
    evaluate: (f, ctx) =>
      ctx.crossesBoundary(f) && !f.encrypted
        ? { title: `Flow ${f.id} can be modified in transit`, likelihood: 3, impact: 4, reason: "Cross-boundary flow without transport protection." }
        : null,
  },
  // ---- Spoofing ----
  {
    id: "STRIDE-S-001", category: "Spoofing", scope: "flow",
    summary: "A flow crosses a trust boundary without authenticating the peer.",
    evaluate: (f, ctx) =>
      ctx.crossesBoundary(f) && !f.authenticated
        ? { title: `Unauthenticated flow ${f.id} crosses a trust boundary`, likelihood: 4, impact: 4, reason: "Cross-boundary flow without peer authentication." }
        : null,
  },
  {
    id: "STRIDE-S-002", category: "Spoofing", scope: "flow",
    summary: "A flow carrying confidential or restricted data is unauthenticated, even inside one boundary.",
    evaluate: (f, ctx) =>
      !ctx.crossesBoundary(f) && !f.authenticated && isSensitive(f.classification)
        ? {
            title: `Unauthenticated ${f.classification} flow ${f.id}`,
            likelihood: 3,
            impact: impactFor(f.classification),
            reason: "Sensitive data flows without peer authentication, so a compromised neighbour could impersonate either end.",
          }
        : null,
  },
  {
    id: "STRIDE-S-003", category: "Spoofing", scope: "flow",
    summary: "An external party sends data without authenticating, even when it sits in the same boundary.",
    evaluate: (f, ctx) =>
      !ctx.crossesBoundary(f) && !f.authenticated && fromExternal(f, ctx)
        ? { title: `External sender of flow ${f.id} is not authenticated`, likelihood: 3, impact: 3, reason: "An external party is trusted without proving who it is." }
        : null,
  },
  // ---- Information disclosure (components) ----
  {
    id: "STRIDE-ID-002", category: "InformationDisclosure", scope: "component",
    summary: "A datastore holding confidential or restricted data has no controls mapped at all.",
    evaluate: (c) =>
      c.type === "datastore" && isSensitive(c.classification) && c.controls.length === 0
        ? { title: `Datastore ${c.name} holds ${c.classification} data with no controls`, likelihood: 3, impact: 5, reason: "Sensitive datastore has no mapped controls." }
        : null,
  },
  // ---- Elevation of privilege (components) ----
  {
    id: "STRIDE-E-001", category: "ElevatedPrivilege", scope: "component",
    summary: "A process has no access or hardening controls mapped.",
    evaluate: (c) =>
      c.type === "process" && c.controls.length === 0
        ? { title: `Process ${c.name} has no mapped controls`, likelihood: 2, impact: 4, reason: "Process has no access or hardening controls mapped." }
        : null,
  },
  // ---- Tampering (components) ----
  {
    id: "STRIDE-T-002", category: "Tampering", scope: "component",
    summary: "A datastore with confidential or restricted data has no control that protects its integrity.",
    evaluate: (c, ctx) =>
      c.type === "datastore" && isSensitive(c.classification) && !ctx.hasAnyControl(c, INTEGRITY_CONTROLS)
        ? {
            title: `Datastore ${c.name} has no integrity protection`,
            likelihood: 3,
            impact: impactFor(c.classification),
            reason: `Sensitive datastore has none of: ${INTEGRITY_CONTROLS.join(", ")}.`,
          }
        : null,
  },
];

function makeContext(model: ArchitectureModel): RuleContext {
  const byId = new Map(model.components.map((c) => [c.id, c]));
  return {
    model,
    component: (id) => byId.get(id),
    crossesBoundary(flow) {
      const a = byId.get(flow.from)?.boundaryId;
      const b = byId.get(flow.to)?.boundaryId;
      // Unknown boundary on either side: trust is unproven, so treat the flow as crossing.
      return a === undefined || b === undefined || a !== b;
    },
    hasAnyControl: (component, controls) => component.controls.some((c) => controls.includes(c)),
  };
}

/** FR-3: rule-based STRIDE generation. Each threat carries the rule, its version and the reason. */
export function generateThreats(model: ArchitectureModel): Threat[] {
  const ctx = makeContext(model);
  const threats: Threat[] = [];
  let n = 0;
  const add = (rule: Rule, subjectId: string, hit: RuleHit) => {
    threats.push({
      id: `T${String(++n).padStart(3, "0")}`,
      category: rule.category,
      subjectId,
      title: hit.title,
      likelihood: hit.likelihood,
      impact: hit.impact,
      evidence: { ruleId: rule.id, ruleVersion: RULESET_VERSION, reason: hit.reason, subjectId },
    });
  };

  for (const flow of model.flows) {
    for (const rule of RULES) {
      if (rule.scope !== "flow") continue;
      const hit = rule.evaluate(flow, ctx);
      if (hit) add(rule, flow.id, hit);
    }
  }
  for (const component of model.components) {
    for (const rule of RULES) {
      if (rule.scope !== "component") continue;
      const hit = rule.evaluate(component, ctx);
      if (hit) add(rule, component.id, hit);
    }
  }
  return threats;
}
