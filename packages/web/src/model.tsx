import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { ArchitectureModelSchema, type ArchitectureModel, type RiskScore, type Threat, type ValidationIssue } from "@policytwin/shared";
import { generateThreats, scoreThreats, validateModel } from "@policytwin/engine";
import good from "../../../fixtures/good-architecture.json";
import missing from "../../../fixtures/missing-boundary.json";
import conflicting from "../../../fixtures/conflicting-controls.json";

export const FIXTURES = {
  "Good architecture": ArchitectureModelSchema.parse(good),
  "Missing trust boundary": ArchitectureModelSchema.parse(missing),
  "Conflicting controls": ArchitectureModelSchema.parse(conflicting),
} satisfies Record<string, ArchitectureModel>;

export type FixtureName = keyof typeof FIXTURES;

interface ModelState {
  name: FixtureName;
  setName: (n: FixtureName) => void;
  model: ArchitectureModel;
  issues: ValidationIssue[];
  threats: Threat[];
  scores: RiskScore[];
}

const ModelContext = createContext<ModelState | null>(null);

/** Until the API is connected (phase 2), the UI analyses the safe sample architectures locally. */
export function ModelProvider({ children }: { children: ReactNode }) {
  const [name, setName] = useState<FixtureName>("Good architecture");
  const value = useMemo<ModelState>(() => {
    const model = FIXTURES[name];
    const threats = generateThreats(model);
    return { name, setName, model, issues: validateModel(model), threats, scores: scoreThreats(threats) };
  }, [name]);
  return <ModelContext.Provider value={value}>{children}</ModelContext.Provider>;
}

export function useModel(): ModelState {
  const ctx = useContext(ModelContext);
  if (!ctx) throw new Error("useModel must be used inside ModelProvider");
  return ctx;
}
