import type { ArchitectureModel, ValidationIssue } from "@policytwin/shared";

/** T2: structural validation, including missing trust boundaries. Pure function. */
export function validateModel(model: ArchitectureModel): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const componentIds = new Set(model.components.map((c) => c.id));
  const boundaryIds = new Set(model.boundaries.map((b) => b.id));

  if (model.boundaries.length === 0) {
    issues.push({
      code: "NO_TRUST_BOUNDARY",
      message: "The model defines no trust boundaries.",
    });
  }

  for (const c of model.components) {
    if (!c.boundaryId) {
      issues.push({
        code: "COMPONENT_NO_BOUNDARY",
        message: `Component "${c.name}" is not placed inside any trust boundary.`,
        subjectId: c.id,
      });
    } else if (!boundaryIds.has(c.boundaryId)) {
      issues.push({
        code: "UNKNOWN_BOUNDARY",
        message: `Component "${c.name}" references an unknown boundary.`,
        subjectId: c.id,
      });
    }
  }

  for (const f of model.flows) {
    if (!componentIds.has(f.from) || !componentIds.has(f.to)) {
      issues.push({
        code: "FLOW_DANGLING",
        message: `Flow "${f.id}" references a component that does not exist.`,
        subjectId: f.id,
      });
    }
  }

  const seen = new Set<string>();
  for (const c of model.components) {
    if (seen.has(c.id)) {
      issues.push({ code: "DUPLICATE_ID", message: `Duplicate component id "${c.id}".`, subjectId: c.id });
    }
    seen.add(c.id);
  }

  return issues;
}
