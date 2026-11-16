import { ArchitectureModelSchema, type ArchitectureModel } from "@policytwin/shared";
import { generateThreats } from "../src";

type CompInput = { id: string; type?: "external" | "process" | "datastore"; boundaryId?: string; classification?: "public" | "internal" | "confidential" | "restricted"; controls?: string[] };
type FlowInput = { id: string; from: string; to: string; encrypted?: boolean; authenticated?: boolean; classification?: "public" | "internal" | "confidential" | "restricted"; protocol?: string };

/** Small model builder for rule tests: sensible defaults, everything overridable. */
export function build(components: CompInput[], flows: FlowInput[] = [], boundaries: string[] = ["z1", "z2"]): ArchitectureModel {
  return ArchitectureModelSchema.parse({
    name: "t",
    boundaries: boundaries.map((id) => ({ id, name: id })),
    components: components.map((c) => ({ name: c.id, type: "process", boundaryId: "z1", ...c })),
    flows: flows.map((f) => ({ protocol: "tcp", encrypted: true, authenticated: true, classification: "internal", ...f })),
  });
}

/** "RULE subject" pairs produced for a model. */
export const hits = (model: ArchitectureModel): string[] => generateThreats(model).map((t) => `${t.evidence.ruleId} ${t.subjectId}`);
