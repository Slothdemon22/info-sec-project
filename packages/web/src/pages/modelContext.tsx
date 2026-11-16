import { createContext, useContext } from "react";
import type { ModelDetail } from "../api";

/** The model a page belongs to, shared by every tab under /models/:modelId. */
export interface ModelPageValue {
  model: ModelDetail;
  /** Loads the model again, for example after a rename. */
  reload: () => void;
}

export const ModelContext = createContext<ModelPageValue | null>(null);

export function useModelPage(): ModelPageValue {
  const ctx = useContext(ModelContext);
  if (!ctx) throw new Error("useModelPage must be used inside a model page");
  return ctx;
}
