import type { ArchitectureModel, ValidationIssue } from "@policytwin/shared";

/**
 * Structural validation (T2). A pure function: the same model always gives the same issues in the
 * same order. Issue codes are stable and part of the public contract.
 *
 *   error   = the model is broken (dangling references, duplicate ids, a flow to itself)
 *   warning = legal but suspicious (no trust boundary, orphan component, empty boundary)
 */

const error = (code: string, message: string, subjectId?: string): ValidationIssue => ({
  code, message, severity: "error", ...(subjectId ? { subjectId } : {}),
});
const warning = (code: string, message: string, subjectId?: string): ValidationIssue => ({
  code, message, severity: "warning", ...(subjectId ? { subjectId } : {}),
});

export function validateModel(model: ArchitectureModel): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const componentById = new Map(model.components.map((c) => [c.id, c]));
  const boundaryIds = new Set(model.boundaries.map((b) => b.id));

  if (model.components.length === 0) {
    issues.push(warning("EMPTY_MODEL", "The model has no components."));
  }
  if (model.boundaries.length === 0) {
    issues.push(warning("NO_TRUST_BOUNDARY", "The model defines no trust boundaries."));
  }

  for (const c of model.components) {
    if (!c.boundaryId) {
      issues.push(warning("COMPONENT_NO_BOUNDARY", `Component "${c.name}" is not placed inside any trust boundary.`, c.id));
    } else if (!boundaryIds.has(c.boundaryId)) {
      issues.push(error("UNKNOWN_BOUNDARY", `Component "${c.name}" references an unknown boundary.`, c.id));
    }
  }

  for (const f of model.flows) {
    if (!componentById.has(f.from) || !componentById.has(f.to)) {
      issues.push(error("FLOW_DANGLING", `Flow "${f.id}" references a component that does not exist.`, f.id));
    } else if (f.from === f.to) {
      issues.push(error("FLOW_SELF_LOOP", `Flow "${f.id}" starts and ends at the same component.`, f.id));
    } else if (componentById.get(f.from)?.type === "external" && componentById.get(f.to)?.type === "external") {
      issues.push(warning("FLOW_BETWEEN_EXTERNALS", `Flow "${f.id}" connects two external parties, which are outside the system.`, f.id));
    }
  }

  // Ids must be unique inside each list.
  const reportDuplicates = (kind: string, items: { id: string }[]) => {
    const seen = new Set<string>();
    for (const { id } of items) {
      if (seen.has(id)) issues.push(error("DUPLICATE_ID", `Duplicate ${kind} id "${id}".`, id));
      seen.add(id);
    }
  };
  reportDuplicates("component", model.components);
  reportDuplicates("boundary", model.boundaries);
  reportDuplicates("flow", model.flows);

  // The same two components connected twice in the same direction with the same protocol.
  const seenFlows = new Map<string, string>();
  for (const f of model.flows) {
    const key = `${f.from}>${f.to}|${f.protocol}`;
    const first = seenFlows.get(key);
    if (first !== undefined && f.from !== f.to) {
      issues.push(warning("DUPLICATE_FLOW", `Flows "${first}" and "${f.id}" connect the same components with the same protocol.`, f.id));
    } else {
      seenFlows.set(key, f.id);
    }
  }

  // Components nothing talks to, and boundaries nothing lives in.
  const connected = new Set(model.flows.flatMap((f) => [f.from, f.to]));
  for (const c of model.components) {
    if (!connected.has(c.id)) issues.push(warning("ORPHAN_COMPONENT", `Component "${c.name}" has no data flows.`, c.id));
  }
  const used = new Set(model.components.map((c) => c.boundaryId).filter((b): b is string => b !== undefined));
  for (const b of model.boundaries) {
    if (!used.has(b.id)) issues.push(warning("EMPTY_BOUNDARY", `Trust boundary "${b.name}" contains no components.`, b.id));
  }

  return issues;
}
