import { Link, Outlet, useLocation, useNavigate, useParams } from "react-router-dom";
import { Anchor, Group, Skeleton, Stack, Tabs, Text } from "@mantine/core";
import { useApi } from "../api/context";
import { ErrorState } from "../components/ErrorState";
import { PageHeader, StatusBadge } from "../components/ui";
import { useAsync } from "../lib/useAsync";
import { EditorProvider } from "./editorContext";
import { ModelContext } from "./modelContext";

/** The tabs of a model page. Each one is a screen under /models/:modelId/<path>. */
export const MODEL_TABS: ReadonlyArray<{ value: string; path: string; label: string }> = [
  { value: "overview", path: "", label: "Overview" },
  { value: "diagram", path: "diagram", label: "Diagram" },
  { value: "catalogue", path: "catalogue", label: "Catalogue" },
  { value: "threats", path: "threats", label: "Threats" },
  { value: "risk", path: "risk", label: "Risk" },
  { value: "controls", path: "controls", label: "Controls" },
  { value: "review", path: "review", label: "Review" },
  { value: "reports", path: "reports", label: "Reports" },
];

export function ModelLayout() {
  const { modelId = "" } = useParams();
  const { api } = useApi();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const state = useAsync(() => api.models.get(modelId), [modelId]);

  if (state.loading && !state.data) {
    return <Stack aria-label="Loading model" role="status"><Skeleton h={36} w={280} /><Skeleton h={120} /></Stack>;
  }
  if (!state.data) {
    return (
      <Stack>
        <ErrorState error={state.error} onRetry={state.reload} />
        <Anchor component={Link} to="/" size="sm">Back to all models</Anchor>
      </Stack>
    );
  }

  const model = state.data;
  const rest = pathname.split(`/models/${modelId}`)[1]?.replace(/^\//, "").split("/")[0] ?? "";
  const active = MODEL_TABS.find((t) => t.path === rest)?.value ?? "overview";

  return (
    <ModelContext.Provider value={{ model, reload: state.reload }}>
      <Anchor component={Link} to="/" size="sm">← All models</Anchor>
      <PageHeader
        title={model.name}
        subtitle={<Group gap="xs" component="span"><Text span size="sm">Owner {model.owner}</Text><Text span size="sm">Version {model.latestVersion}</Text><StatusBadge status={model.latestStatus} /></Group>}
      />
      {MODEL_TABS.length > 1 && (
        <Tabs value={active} onChange={(v) => { const path = MODEL_TABS.find((t) => t.value === v)?.path ?? ""; navigate(`/models/${modelId}${path ? `/${path}` : ""}`); }} mb="md">
          <Tabs.List style={{ flexWrap: "nowrap", overflowX: "auto" }}>
            {MODEL_TABS.map((t) => <Tabs.Tab key={t.value} value={t.value}>{t.label}</Tabs.Tab>)}
          </Tabs.List>
        </Tabs>
      )}
      <EditorProvider>
        <Outlet />
      </EditorProvider>
    </ModelContext.Provider>
  );
}
