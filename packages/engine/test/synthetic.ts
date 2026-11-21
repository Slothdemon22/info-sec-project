import { ArchitectureModelSchema, type ArchitectureModel } from "@policytwin/shared";

/** Small, fast, seedable random numbers (mulberry32), so a failing random model can be reproduced. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CONTROL_POOL = ["tls", "mtls", "mfa", "rbac", "least-privilege", "encryption-at-rest", "integrity-checks", "waf", "rate-limiting", "audit-logging", "backup", "sandbox", "allow-all", "deny-all", "unknown-control"];
const CLASSES = ["public", "internal", "confidential", "restricted"] as const;
const TYPES = ["external", "process", "datastore"] as const;

export interface SyntheticSize {
  components: number;
  flows: number;
  boundaries?: number;
}

/** A schema-valid model with random structure. The same seed always gives the same model. */
export function syntheticModel(seed: number, size: SyntheticSize): ArchitectureModel {
  const random = rng(seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
  const boundaryCount = size.boundaries ?? Math.max(1, Math.min(8, Math.ceil(size.components / 20)));

  const boundaries = Array.from({ length: boundaryCount }, (_, i) => ({ id: `b${i}`, name: `Zone ${i}` }));
  const components = Array.from({ length: size.components }, (_, i) => ({
    id: `c${i}`,
    name: `Component ${i}`,
    type: pick(TYPES),
    // About one in ten has no boundary, so the "unknown trust" paths get exercised too.
    boundaryId: random() < 0.1 ? undefined : pick(boundaries).id,
    classification: pick(CLASSES),
    controls: Array.from({ length: Math.floor(random() * 4) }, () => pick(CONTROL_POOL)),
  }));
  const flows = Array.from({ length: size.flows }, (_, i) => {
    const from = pick(components).id;
    let to = pick(components).id;
    if (components.length > 1) while (to === from) to = pick(components).id;
    return {
      id: `f${i}`,
      from,
      to,
      protocol: pick(["http", "https", "tcp", "tls", "mqtt"]),
      encrypted: random() < 0.6,
      authenticated: random() < 0.6,
      classification: pick(CLASSES),
    };
  });
  return ArchitectureModelSchema.parse({ name: `Synthetic ${seed}`, boundaries, components, flows });
}

/** Deep-freezes a value, so any attempt to modify it throws in strict mode. */
export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}
