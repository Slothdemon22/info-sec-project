import type { ArchitectureModel, Component, DataFlow, StrideCategory, Threat } from "@policytwin/shared";

/**
 * The version of the whole rule set. Bump it whenever a rule, a parameter list, an impact table or
 * a control effect changes: the golden test in test/golden fails until you do, so a stored result
 * can always be tied to the exact rules that produced it.
 */
export const RULESET_VERSION = "1.1.0";

type Classification = Component["classification"];
type Level = Threat["likelihood"];

/** Data that needs extra protection. */
export const isSensitive = (c: Classification): boolean => c === "confidential" || c === "restricted";

/** How bad it is when data of this classification is hit: public 2, internal 3, confidential 4, restricted 5. */
export function impactFor(c: Classification): Level {
  return c === "restricted" ? 5 : c === "confidential" ? 4 : c === "internal" ? 3 : 2;
}

/** Like `impactFor`, but never below 3: an attack on the system itself matters even when the data is public. */
export const atLeastMedium = (c: Classification): Level => (impactFor(c) < 3 ? 3 : impactFor(c));

/** Controls that protect stored data at rest. */
export const AT_REST_CONTROLS = ["encryption-at-rest", "disk-encryption", "tokenization", "field-encryption"] as const;

/** Controls that limit what a compromised process can do. */
export const PRIVILEGE_CONTROLS = ["least-privilege", "rbac", "abac", "sandbox"] as const;

/** Controls that protect stored data from being altered. */
export const INTEGRITY_CONTROLS = ["integrity-checks", "least-privilege", "input-validation", "code-signing", "immutable-storage"] as const;

/** Controls that leave a trail of who did what. */
export const AUDIT_CONTROLS = ["audit-logging", "logging", "siem"] as const;

/** Controls that keep a flood of requests from taking a service down. */
export const DOS_CONTROLS = ["rate-limiting", "waf", "ddos-protection", "load-balancer", "api-gateway"] as const;

/** Controls that keep stored data available when a node fails. */
export const AVAILABILITY_CONTROLS = ["backup", "replication", "high-availability"] as const;

/** A datastore that this many components write to or read from is a hub worth protecting. */
export const HUB_THRESHOLD = 3;

/** Everything a rule may look at. Built once per analysis. */
export interface RuleContext {
  model: ArchitectureModel;
  component(id: string): Component | undefined;
  /** Flows that end at the component. */
  inbound(id: string): DataFlow[];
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
            impact: impactFor(f.classification),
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
        ? { title: `Flow ${f.id} can be modified in transit`, likelihood: 3, impact: atLeastMedium(f.classification), reason: "Cross-boundary flow without transport protection." }
        : null,
  },
  // ---- Spoofing ----
  {
    id: "STRIDE-S-001", category: "Spoofing", scope: "flow",
    summary: "A flow crosses a trust boundary without authenticating the peer.",
    evaluate: (f, ctx) =>
      ctx.crossesBoundary(f) && !f.authenticated
        ? { title: `Unauthenticated flow ${f.id} crosses a trust boundary`, likelihood: 4, impact: atLeastMedium(f.classification), reason: "Cross-boundary flow without peer authentication." }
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
        ? { title: `Datastore ${c.name} holds ${c.classification} data with no controls`, likelihood: 3, impact: impactFor(c.classification), reason: "Sensitive datastore has no mapped controls." }
        : null,
  },
  // ---- Elevation of privilege (components) ----
  {
    id: "STRIDE-E-001", category: "ElevatedPrivilege", scope: "component",
    summary: "A process has no access or hardening controls mapped.",
    evaluate: (c) =>
      c.type === "process" && c.controls.length === 0
        ? { title: `Process ${c.name} has no mapped controls`, likelihood: 2, impact: atLeastMedium(c.classification), reason: "Process has no access or hardening controls mapped." }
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
  // ---- Repudiation ----
  {
    id: "STRIDE-R-001", category: "Repudiation", scope: "component",
    summary: "A process handling confidential or restricted data has no audit logging.",
    evaluate: (c, ctx) =>
      c.type === "process" && isSensitive(c.classification) && !ctx.hasAnyControl(c, AUDIT_CONTROLS)
        ? {
            title: `Process ${c.name} handles ${c.classification} data without audit logging`,
            likelihood: 3,
            impact: impactFor(c.classification),
            reason: `Sensitive process has none of: ${AUDIT_CONTROLS.join(", ")}, so its actions could later be denied.`,
          }
        : null,
  },
  {
    id: "STRIDE-R-002", category: "Repudiation", scope: "flow",
    summary: "An external party sends confidential or restricted data to a component that keeps no audit trail.",
    evaluate: (f, ctx) => {
      const target = ctx.component(f.to);
      return fromExternal(f, ctx) && isSensitive(f.classification) && target && target.type !== "external" && !ctx.hasAnyControl(target, AUDIT_CONTROLS)
        ? {
            title: `Actions behind flow ${f.id} cannot be traced`,
            likelihood: 3,
            impact: impactFor(f.classification),
            reason: `An external party sends ${f.classification} data to "${target.name}", which has none of: ${AUDIT_CONTROLS.join(", ")}.`,
          }
        : null;
    },
  },
  // ---- Denial of service ----
  {
    id: "STRIDE-D-001", category: "DenialOfService", scope: "component",
    summary: "A process that receives traffic from an external party across a boundary has no rate limiting, firewall or gateway.",
    evaluate: (c, ctx) => {
      if (c.type !== "process" || ctx.hasAnyControl(c, DOS_CONTROLS)) return null;
      const exposed = ctx.inbound(c.id).some((f) => fromExternal(f, ctx) && ctx.crossesBoundary(f));
      return exposed
        ? {
            title: `Process ${c.name} is exposed to external traffic without rate limiting`,
            likelihood: 3,
            impact: impactFor(c.classification),
            reason: `It receives traffic from an external party across a trust boundary and has none of: ${DOS_CONTROLS.join(", ")}.`,
          }
        : null;
    },
  },
  {
    id: "STRIDE-D-002", category: "DenialOfService", scope: "component",
    summary: `A datastore used by ${HUB_THRESHOLD} or more components has no backup, replication or high availability.`,
    evaluate: (c, ctx) => {
      const writers = new Set(ctx.inbound(c.id).map((f) => f.from)).size;
      return c.type === "datastore" && writers >= HUB_THRESHOLD && !ctx.hasAnyControl(c, AVAILABILITY_CONTROLS)
        ? {
            title: `Datastore ${c.name} is a single point of failure`,
            likelihood: 2,
            impact: impactFor(c.classification),
            reason: `${writers} components depend on it and it has none of: ${AVAILABILITY_CONTROLS.join(", ")}.`,
          }
        : null;
    },
  },
  // ---- Information disclosure, classification-aware ----
  {
    id: "STRIDE-ID-003", category: "InformationDisclosure", scope: "flow",
    summary: "A flow carrying confidential or restricted data is unencrypted, even inside one boundary.",
    evaluate: (f, ctx) =>
      !ctx.crossesBoundary(f) && !f.encrypted && isSensitive(f.classification)
        ? {
            title: `Unencrypted ${f.classification} flow ${f.id}`,
            likelihood: 3,
            impact: impactFor(f.classification),
            reason: "Sensitive data travels unencrypted, so anyone on the same network segment can read it.",
          }
        : null,
  },
  {
    id: "STRIDE-ID-004", category: "InformationDisclosure", scope: "component",
    summary: "A datastore with confidential or restricted data has controls, but none that protect it at rest.",
    evaluate: (c, ctx) =>
      c.type === "datastore" && isSensitive(c.classification) && c.controls.length > 0 && !ctx.hasAnyControl(c, AT_REST_CONTROLS)
        ? {
            title: `Datastore ${c.name} does not protect ${c.classification} data at rest`,
            likelihood: 3,
            impact: impactFor(c.classification),
            reason: `None of its controls is one of: ${AT_REST_CONTROLS.join(", ")}.`,
          }
        : null,
  },
  // ---- Elevation of privilege ----
  {
    id: "STRIDE-E-002", category: "ElevatedPrivilege", scope: "component",
    summary: "A process handling confidential or restricted data has no control limiting its privileges.",
    evaluate: (c, ctx) =>
      c.type === "process" && isSensitive(c.classification) && !ctx.hasAnyControl(c, PRIVILEGE_CONTROLS)
        ? {
            title: `Process ${c.name} handles ${c.classification} data without privilege limits`,
            likelihood: 2,
            impact: impactFor(c.classification),
            reason: `A compromise would expose everything it can reach; it has none of: ${PRIVILEGE_CONTROLS.join(", ")}.`,
          }
        : null,
  },
  {
    id: "STRIDE-E-003", category: "ElevatedPrivilege", scope: "flow",
    summary: "An external party reaches a datastore directly, with no process in between to enforce access rules.",
    evaluate: (f, ctx) => {
      const target = ctx.component(f.to);
      return fromExternal(f, ctx) && target?.type === "datastore"
        ? {
            title: `External party reaches datastore ${target.name} directly`,
            likelihood: 3,
            impact: impactFor(target.classification),
            reason: "Flow goes from an external party straight into a datastore, bypassing any process that could enforce authorization.",
          }
        : null;
    },
  },
];

function makeContext(model: ArchitectureModel): RuleContext {
  const byId = new Map(model.components.map((c) => [c.id, c]));
  const inboundById = new Map<string, DataFlow[]>();
  for (const f of model.flows) inboundById.set(f.to, [...(inboundById.get(f.to) ?? []), f]);
  return {
    model,
    component: (id) => byId.get(id),
    inbound: (id) => inboundById.get(id) ?? [],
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
