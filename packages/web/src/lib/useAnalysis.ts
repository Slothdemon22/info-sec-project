import type { ArchitectureModel } from "@policytwin/shared";
import { useApi } from "../api/context";
import type { AnalysisRun, ModelDetail } from "../api/types";
import { useAsync, type AsyncState } from "./useAsync";

/** The newest analysis of the model's latest saved version, or null when it has none yet. */
export function useLatestAnalysis(model: Pick<ModelDetail, "id" | "latestVersion">): AsyncState<AnalysisRun | null> {
  const { api } = useApi();
  return useAsync(async () => {
    const { analyses } = await api.analysis.list(model.id, { version: model.latestVersion, limit: 1 });
    const latest = analyses[0];
    return latest ? api.analysis.get(latest.id) : null;
  }, [model.id, model.latestVersion]);
}

/**
 * The model as it was when `run` analysed it, which may not be the latest version. Explanations
 * and residual risk must be worked out from that body, not from whatever is on screen now.
 */
export function useAnalysedBody(model: ModelDetail, run: Pick<AnalysisRun, "version"> | null): AsyncState<ArchitectureModel | null> {
  const { api } = useApi();
  const same = !run || run.version === model.latestVersion;
  const other = useAsync(
    async () => (same || !run ? null : (await api.versions.get(model.id, run.version)).body),
    [model.id, run?.version, same],
  );
  if (same) return { data: run ? model.body : null, error: undefined, loading: false, reload: other.reload };
  return other;
}
