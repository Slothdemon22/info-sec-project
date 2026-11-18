import type { ArchitectureModel, Component, DataFlow } from "@policytwin/shared";

/** Filtering for the catalogue tables. Pure, so the rules are easy to test. */

export interface ComponentFilter {
  text: string;
  type: "" | Component["type"];
  classification: "" | Component["classification"];
  /** A boundary id, or "none" for components outside every boundary. */
  boundary: string;
}
export interface FlowFilter {
  text: string;
  encryption: "" | "encrypted" | "unencrypted";
  authentication: "" | "authenticated" | "unauthenticated";
  classification: "" | DataFlow["classification"];
}

export const NO_COMPONENT_FILTER: ComponentFilter = { text: "", type: "", classification: "", boundary: "" };
export const NO_FLOW_FILTER: FlowFilter = { text: "", encryption: "", authentication: "", classification: "" };

const has = (haystack: Array<string | undefined>, needle: string) => {
  const n = needle.trim().toLowerCase();
  return n === "" || haystack.some((h) => (h ?? "").toLowerCase().includes(n));
};

export function filterComponents(model: ArchitectureModel, f: ComponentFilter): Component[] {
  const boundaryName = (id?: string) => model.boundaries.find((b) => b.id === id)?.name;
  return model.components.filter((c) => {
    if (f.type && c.type !== f.type) return false;
    if (f.classification && c.classification !== f.classification) return false;
    if (f.boundary === "none" && c.boundaryId) return false;
    if (f.boundary && f.boundary !== "none" && c.boundaryId !== f.boundary) return false;
    return has([c.name, c.id, boundaryName(c.boundaryId), ...c.controls], f.text);
  });
}

export function filterFlows(model: ArchitectureModel, f: FlowFilter): DataFlow[] {
  const name = (id: string) => model.components.find((c) => c.id === id)?.name;
  return model.flows.filter((fl) => {
    if (f.encryption === "encrypted" && !fl.encrypted) return false;
    if (f.encryption === "unencrypted" && fl.encrypted) return false;
    if (f.authentication === "authenticated" && !fl.authenticated) return false;
    if (f.authentication === "unauthenticated" && fl.authenticated) return false;
    if (f.classification && fl.classification !== f.classification) return false;
    return has([fl.label, fl.protocol, fl.id, name(fl.from), name(fl.to)], f.text);
  });
}

export const isFiltering = (f: object): boolean => Object.values(f).some((v) => v !== "");
