import { DEFAULT_CONFLICT_RULES } from "./controls";
import { CONTROL_EFFECT, RULE_CONTROLS } from "./catalogue";
import { MAX_REDUCTION } from "./residual";
import { DEFAULT_THRESHOLDS } from "./risk";
import {
  AT_REST_CONTROLS, AUDIT_CONTROLS, AVAILABILITY_CONTROLS, DOS_CONTROLS, HUB_THRESHOLD, INTEGRITY_CONTROLS, PRIVILEGE_CONTROLS,
  RULES, RULESET_VERSION, atLeastMedium, impactFor,
} from "./stride";

/**
 * The rule set as data: every rule with what it checks, plus every parameter that changes a result
 * (control lists, impact tables, thresholds, control effects, conflict defaults). Its hash ties a
 * stored decision to the exact rules that produced it.
 *
 * What the hash covers is everything declared here. A change to the code inside a rule that leaves
 * all of this unchanged is caught by the golden behaviour test, which runs the rules over the
 * fixtures and fails until the version is bumped.
 */

export interface RuleManifestEntry {
  id: string;
  category: string;
  scope: "flow" | "component";
  summary: string;
  recommendedControls: string[];
}

export interface RulesetManifest {
  version: string;
  rules: RuleManifestEntry[];
  parameters: {
    controlLists: Record<string, string[]>;
    hubThreshold: number;
    impactByClassification: Record<string, number>;
    impactFloorByClassification: Record<string, number>;
    maxResidualReduction: number;
    defaultThresholds: { medium: number; high: number; critical: number };
    controlEffects: Record<string, Record<string, number>>;
    defaultConflictRules: Array<{ a: string; b: string; reason: string }>;
  };
}

const CLASSES = ["public", "internal", "confidential", "restricted"] as const;

export function buildManifest(): RulesetManifest {
  return {
    version: RULESET_VERSION,
    rules: [...RULES]
      .map((r) => ({
        id: r.id,
        category: r.category,
        scope: r.scope,
        summary: r.summary,
        recommendedControls: [...(RULE_CONTROLS[r.id] ?? [])],
      }))
      .sort((a, b) => (a.id < b.id ? -1 : 1)),
    parameters: {
      controlLists: {
        atRest: [...AT_REST_CONTROLS],
        audit: [...AUDIT_CONTROLS],
        availability: [...AVAILABILITY_CONTROLS],
        denialOfService: [...DOS_CONTROLS],
        integrity: [...INTEGRITY_CONTROLS],
        privilege: [...PRIVILEGE_CONTROLS],
      },
      hubThreshold: HUB_THRESHOLD,
      impactByClassification: Object.fromEntries(CLASSES.map((c) => [c, impactFor(c)])),
      impactFloorByClassification: Object.fromEntries(CLASSES.map((c) => [c, atLeastMedium(c)])),
      maxResidualReduction: MAX_REDUCTION,
      defaultThresholds: { ...DEFAULT_THRESHOLDS },
      controlEffects: Object.fromEntries(Object.entries(CONTROL_EFFECT).map(([k, v]) => [k, { ...v } as Record<string, number>])),
      defaultConflictRules: DEFAULT_CONFLICT_RULES.map((r) => ({ ...r })),
    },
  };
}

export const RULESET_MANIFEST: RulesetManifest = buildManifest();

/** JSON with object keys sorted at every level, so equal data always produces equal text. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** SHA-256 as lowercase hex, using WebCrypto so the engine runs in Node and in the browser. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The hash of the manifest: changes whenever any rule or parameter changes. */
export function rulesetHash(manifest: RulesetManifest = RULESET_MANIFEST): Promise<string> {
  return sha256Hex(canonicalJson(manifest));
}

/** `version+first 12 hex digits of the hash`, for storing next to a result. */
export async function rulesetId(manifest: RulesetManifest = RULESET_MANIFEST): Promise<string> {
  return `${manifest.version}+${(await rulesetHash(manifest)).slice(0, 12)}`;
}
