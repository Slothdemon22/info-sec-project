import { randomBytes } from "node:crypto";
import { ArchitectureModelSchema, type ArchitectureModel, type Component, type DataFlow } from "@policytwin/shared";

/** Owner: account 4. Builders for architecture models, so a test states only what it cares about. */

export const randomName = (prefix = "model"): string => `${prefix}-${randomBytes(3).toString("hex")}`;

export function component(over: Partial<Component> & { id: string }): Component {
  return { name: over.id, type: "process", classification: "internal", controls: [], ...over };
}

export function flow(over: Partial<DataFlow> & { id: string; from: string; to: string }): DataFlow {
  return { protocol: "https", encrypted: true, authenticated: true, classification: "internal", ...over };
}

/** A small, sound model: a user reaches a web server in a DMZ, which talks to a database inside. */
export function goodModel(name = randomName()): ArchitectureModel {
  return ArchitectureModelSchema.parse({
    name,
    boundaries: [{ id: "internet", name: "Internet" }, { id: "dmz", name: "DMZ" }, { id: "internal", name: "Internal" }],
    components: [
      component({ id: "user", type: "external", boundaryId: "internet" }),
      component({ id: "web", type: "process", boundaryId: "dmz", controls: ["waf", "tls", "rate-limiting", "audit-logging", "rbac"] }),
      component({ id: "db", type: "datastore", boundaryId: "internal", classification: "confidential", controls: ["encryption-at-rest", "backup", "audit-logging", "integrity-checks"] }),
    ],
    flows: [
      flow({ id: "f1", from: "user", to: "web", authenticated: true }),
      flow({ id: "f2", from: "web", to: "db", classification: "confidential" }),
    ],
  });
}

/** The same shape, but the data crosses the internet unencrypted and unauthenticated. */
export function riskyModel(name = randomName()): ArchitectureModel {
  const m = goodModel(name);
  return ArchitectureModelSchema.parse({
    ...m,
    components: m.components.map((c) => (c.id === "web" ? { ...c, controls: [] } : c)),
    flows: m.flows.map((f) => (f.id === "f1" ? { ...f, protocol: "http", encrypted: false, authenticated: false, classification: "restricted" } : f)),
  });
}

/** `count` components in a ring, for size and speed tests. */
export function ringModel(count: number, name = randomName()): ArchitectureModel {
  const components = Array.from({ length: count }, (_, i) => component({ id: `c${i}` }));
  const flows = components.map((c, i) => flow({ id: `f${i}`, from: c.id, to: components[(i + 1) % count]!.id }));
  return ArchitectureModelSchema.parse({ name, boundaries: [], components, flows });
}
