import { z } from "zod";
import type { ArchitectureModel, ControlConflict } from "@policytwin/shared";

/**
 * Conflicting controls (T3): pairs that must not be applied to the same component because one
 * cancels the other. The pairs are data, so an administrator can supply their own list; anything
 * that comes from outside is validated before it is used.
 */

export interface ConflictRule {
  a: string;
  b: string;
  reason: string;
}

export const DEFAULT_CONFLICT_RULES: readonly ConflictRule[] = [
  { a: "allow-all", b: "deny-all", reason: "Allow-all and deny-all policies contradict each other." },
  { a: "plaintext-logging", b: "pii-redaction", reason: "Plaintext logging defeats PII redaction." },
  { a: "no-auth", b: "mfa", reason: "Disabling authentication contradicts requiring multi-factor authentication." },
  { a: "http-only", b: "tls", reason: "Plain HTTP only contradicts transport encryption." },
  { a: "unencrypted-storage", b: "encryption-at-rest", reason: "Unencrypted storage contradicts encryption at rest." },
];

const ControlId = z.string().max(64).regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/, "must be lowercase words joined by hyphens");

export const MAX_CONFLICT_RULES = 200;

export const ConflictRulesSchema = z
  .array(z.strictObject({ a: ControlId, b: ControlId, reason: z.string().min(5).max(200) }))
  .max(MAX_CONFLICT_RULES)
  .superRefine((rules, ctx) => {
    const seen = new Set<string>();
    rules.forEach((r, i) => {
      if (r.a === r.b) ctx.addIssue({ code: "custom", path: [i, "b"], message: "a control cannot conflict with itself" });
      const key = [r.a, r.b].sort().join("|");
      if (seen.has(key)) ctx.addIssue({ code: "custom", path: [i], message: "this pair is already listed" });
      seen.add(key);
    });
  });

export type ConflictRulesResult = { ok: true; rules: ConflictRule[] } | { ok: false; errors: string[] };

/** Validates a conflict list of unknown origin. Error messages name the entry and field, never the values. */
export function parseConflictRules(raw: unknown): ConflictRulesResult {
  const parsed = ConflictRulesSchema.safeParse(raw);
  if (parsed.success) return { ok: true, rules: parsed.data };
  return { ok: false, errors: parsed.error.issues.slice(0, 10).map((i) => `${i.path.join(".") || "rules"}: ${i.message}`) };
}

/** Uses `raw` when it is valid and the defaults otherwise. */
export function resolveConflictRules(raw: unknown): { rules: readonly ConflictRule[]; source: "config" | "default" } {
  const result = parseConflictRules(raw);
  return result.ok ? { rules: result.rules, source: "config" } : { rules: DEFAULT_CONFLICT_RULES, source: "default" };
}

/** FR-5: the conflicts among one component's controls. A pair matches in either order. */
export function findConflicts(controlIds: string[], rules: readonly ConflictRule[] = DEFAULT_CONFLICT_RULES): ControlConflict[] {
  const present = new Set(controlIds);
  return rules
    .filter((r) => present.has(r.a) && present.has(r.b))
    .map((r) => ({ controlA: r.a, controlB: r.b, reason: r.reason }));
}

export interface ModelConflict extends ControlConflict {
  componentId: string;
}

/** Conflicts in every component of a model, in component order. */
export function findAllConflicts(model: ArchitectureModel, rules: readonly ConflictRule[] = DEFAULT_CONFLICT_RULES): ModelConflict[] {
  return model.components.flatMap((c) => findConflicts(c.controls, rules).map((x) => ({ componentId: c.id, ...x })));
}

export interface ControlContradiction {
  componentId: string;
  flowId: string;
  control: string;
  reason: string;
}

/**
 * A control that claims something the model's own data flows disprove: "tls" or "mtls" on a
 * component that has an unencrypted flow, or "mtls" with an unauthenticated flow. The claim and
 * the facts cannot both be true, so the model needs fixing either way.
 */
export function findControlContradictions(model: ArchitectureModel): ControlContradiction[] {
  const found: ControlContradiction[] = [];
  for (const flow of model.flows) {
    for (const id of new Set([flow.from, flow.to])) {
      const component = model.components.find((c) => c.id === id);
      if (!component) continue;
      for (const control of ["tls", "mtls"]) {
        if (component.controls.includes(control) && !flow.encrypted) {
          found.push({ componentId: id, flowId: flow.id, control, reason: `"${component.name}" claims ${control}, but flow ${flow.id} is marked unencrypted.` });
        }
      }
      if (component.controls.includes("mtls") && !flow.authenticated) {
        found.push({ componentId: id, flowId: flow.id, control: "mtls", reason: `"${component.name}" claims mtls, but flow ${flow.id} is marked unauthenticated.` });
      }
    }
  }
  return found;
}
