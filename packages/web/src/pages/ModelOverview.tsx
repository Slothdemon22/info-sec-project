import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Alert, Badge, Button, Group, Modal, Paper, SimpleGrid, Stack, Text, TextInput, Title } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { validateModel } from "@policytwin/engine";
import { friendlyMessage } from "../api";
import { useApi } from "../api/context";
import { useAuth } from "../auth";
import { SeverityBadge, StatCard } from "../components/ui";
import { formatWhen, plural } from "../lib/format";
import { useLatestAnalysis } from "../lib/useAnalysis";
import { exportFilename } from "../lib/csv";
import { checkModelName } from "../lib/modelFile";
import { saveBlob } from "../lib/saveFile";
import { useModelPage } from "./modelContext";

function RenameModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { api } = useApi();
  const { model, reload } = useModelPage();
  const [name, setName] = useState(model.name);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const problem = checkModelName(name);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (problem) return;
    setBusy(true);
    setError(null);
    try {
      await api.models.rename(model.id, name.trim());
      notifications.show({ message: "Renamed.", color: "teal" });
      reload();
      onClose();
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal opened={opened} onClose={onClose} title="Rename model">
      <form onSubmit={submit} noValidate>
        <Stack>
          {error && <Alert color="red" role="alert">{error}</Alert>}
          <TextInput label="Name" value={name} onChange={(e) => setName(e.currentTarget.value)} error={problem} data-autofocus required maxLength={140} />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>Cancel</Button>
            <Button type="submit" loading={busy} disabled={problem !== null || name.trim() === model.name}>Save</Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

function DuplicateModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { api } = useApi();
  const navigate = useNavigate();
  const { model } = useModelPage();
  const [name, setName] = useState(`Copy of ${model.name}`.slice(0, 140));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const problem = checkModelName(name);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (problem) return;
    setBusy(true);
    setError(null);
    try {
      const copy = await api.models.create(name.trim(), model.body);
      notifications.show({ message: "Copy created.", color: "teal" });
      onClose();
      navigate(`/models/${copy.id}`);
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal opened={opened} onClose={onClose} title="Duplicate model">
      <form onSubmit={submit} noValidate>
        <Stack>
          {error && <Alert color="red" role="alert">{error}</Alert>}
          <Text size="sm">Makes a new model that starts as a copy of the saved version. It has its own history and is not linked to this one.</Text>
          <TextInput label="Name of the copy" value={name} onChange={(e) => setName(e.currentTarget.value)} error={problem} data-autofocus required maxLength={140} />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>Cancel</Button>
            <Button type="submit" loading={busy} disabled={problem !== null}>Create copy</Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

/** Where the model stands on risk, with the way to the next step. Says nothing if the analysis cannot be read. */
function AnalysisCard() {
  const { model } = useModelPage();
  const analysis = useLatestAnalysis(model);
  const run = analysis.data;
  if (analysis.loading && !run) return null;
  if (!run && analysis.error != null) return null;
  const base = `/models/${model.id}`;
  return (
    <Paper p="md">
      <Group justify="space-between" mb="xs" wrap="wrap">
        <Title order={4}>Risk</Title>
        <Button component={Link} to={`${base}/threats`} size="xs" variant={run ? "default" : "filled"}>{run ? "See the threats" : "Run the analysis"}</Button>
      </Group>
      {!run ? (
        <Text size="sm" c="dimmed">This version has not been analysed yet. The analysis finds the security weaknesses in the design and scores them.</Text>
      ) : run.summary.threats === 0 ? (
        <Alert color="teal" title="No threats found">None of the rules matched this version. {plural(run.summary.conflicts, "control conflict")} reported.</Alert>
      ) : (
        <Group gap="xs" wrap="wrap">
          <Text size="sm">{plural(run.summary.threats, "threat")} found:</Text>
          {(["critical", "high", "medium", "low"] as const).filter((s) => (run.summary.bySeverity[s] ?? 0) > 0).map((s) => (
            <SeverityBadge key={s} severity={s} score={run.summary.bySeverity[s]} />
          ))}
          <Text size="sm" c="dimmed">Highest score {run.summary.maxScore} of 25.</Text>
        </Group>
      )}
    </Paper>
  );
}

/** The first tab of a model: what it contains and whether its structure is sound. */
export function ModelOverview() {
  const { model } = useModelPage();
  const { user } = useAuth();
  const { has } = useAuth();
  const [renaming, setRenaming] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const canCopy = has("model:write");
  const downloadModel = () =>
    saveBlob(new Blob([`${JSON.stringify(model.body, null, 2)}\n`], { type: "application/json" }), exportFilename(model.name, "model", model.latestVersion, "json"));
  const issues = validateModel(model.body);
  const mayEdit = has("model:write") && (user?.role === "admin" || user?.username === model.owner);

  return (
    <Stack>
      <SimpleGrid cols={{ base: 2, sm: 4 }}>
        <StatCard label="Components" value={model.body.components.length} />
        <StatCard label="Data flows" value={model.body.flows.length} />
        <StatCard label="Trust boundaries" value={model.body.boundaries.length} />
        <StatCard label="Structure issues" value={issues.length} tone={issues.length > 0 ? "orange" : undefined} />
      </SimpleGrid>

      <Paper p="md">
        <Group justify="space-between" mb="xs">
          <Title order={4}>Structure check</Title>
          <Group gap="xs">
            <Button size="xs" variant="default" onClick={downloadModel}>Download JSON</Button>
            {canCopy && <Button size="xs" variant="default" onClick={() => setDuplicating(true)}>Duplicate</Button>}
            {mayEdit && <Button size="xs" variant="default" onClick={() => setRenaming(true)}>Rename</Button>}
          </Group>
        </Group>
        {issues.length === 0 ? (
          <Alert color="teal" title="The model is well formed">No structural problems were found.</Alert>
        ) : (
          <Stack gap="xs">
            {issues.map((i, idx) => (
              <Group key={idx} gap="xs" wrap="nowrap" align="flex-start">
                <Badge color={i.severity === "error" ? "red" : "yellow"} variant="light" style={{ flexShrink: 0 }}>{i.severity ?? "issue"}</Badge>
                <Text size="sm">{i.message}</Text>
              </Group>
            ))}
          </Stack>
        )}
      </Paper>

      <AnalysisCard />

      <Paper p="md">
        <Title order={4} mb="xs">Details</Title>
        <Stack gap={4}>
          <Text size="sm">Owner: <b>{model.owner}</b></Text>
          <Text size="sm">Created: {formatWhen(model.createdAt)}</Text>
          <Text size="sm">Last changed: {formatWhen(model.updatedAt)}</Text>
          <Text size="sm">Latest version: {model.latestVersion} ({model.latestStatus})</Text>
        </Stack>
      </Paper>
      <DuplicateModal key={`d${String(duplicating)}`} opened={duplicating} onClose={() => setDuplicating(false)} />
      <RenameModal key={String(renaming)} opened={renaming} onClose={() => setRenaming(false)} />
    </Stack>
  );
}
