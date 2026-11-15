import { z } from "zod";

const id = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);
const label = z.string().min(1).max(120);

export const DATA_CLASSIFICATIONS = ["public", "internal", "confidential", "restricted"] as const;
export const COMPONENT_TYPES = ["external", "process", "datastore"] as const;

export const ComponentSchema = z.object({
  id,
  name: label,
  type: z.enum(COMPONENT_TYPES),
  boundaryId: id.optional(),
  classification: z.enum(DATA_CLASSIFICATIONS).default("internal"),
  controls: z.array(id).max(50).default([]),
});

export const TrustBoundarySchema = z.object({ id, name: label });

export const DataFlowSchema = z.object({
  id,
  from: id,
  to: id,
  label: label.optional(),
  protocol: z.string().max(32).default("unspecified"),
  encrypted: z.boolean().default(false),
  authenticated: z.boolean().default(false),
  classification: z.enum(DATA_CLASSIFICATIONS).default("internal"),
});

export const ArchitectureModelSchema = z.object({
  name: label,
  components: z.array(ComponentSchema).max(500),
  boundaries: z.array(TrustBoundarySchema).max(100),
  flows: z.array(DataFlowSchema).max(2000),
});

export type Component = z.infer<typeof ComponentSchema>;
export type TrustBoundary = z.infer<typeof TrustBoundarySchema>;
export type DataFlow = z.infer<typeof DataFlowSchema>;
export type ArchitectureModel = z.infer<typeof ArchitectureModelSchema>;
