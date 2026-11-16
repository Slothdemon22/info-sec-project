import { useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Alert, Anchor, Button, FileButton, Group, List, Modal, Paper, Select, Skeleton, Stack, Table, Text, TextInput,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { friendlyMessage, type ImportResponse, type ModelSummary } from "../api";
import { useApi } from "../api/context";
import { useAuth } from "../auth";
import { ErrorState } from "../components/ErrorState";
import { EmptyState, PageHeader, StatusBadge } from "../components/ui";
import { formatWhen, plural } from "../lib/format";
import { checkModelFile, checkModelName, parseModelText } from "../lib/modelFile";
import { SAMPLES } from "../lib/samples";
import { useAsync } from "../lib/useAsync";

const PAGE_SIZE = 20;
const EMPTY = "empty";

function CreateModelModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { api } = useApi();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [start, setStart] = useState<string>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nameProblem = name === "" ? null : checkModelName(name);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (checkModelName(name)) return;
    setBusy(true);
    setError(null);
    try {
      const sample = SAMPLES.find((s) => s.id === start);
      const model = await api.models.create(name.trim(), sample?.model);
      notifications.show({ message: `Created "${model.name}".`, color: "teal" });
      onClose();
      navigate(`/models/${model.id}`);
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal opened={opened} onClose={onClose} title="New model">
      <form onSubmit={submit} noValidate>
        <Stack>
          {error && <Alert color="red" role="alert">{error}</Alert>}
          <TextInput label="Name" value={name} onChange={(e) => setName(e.currentTarget.value)} error={nameProblem} data-autofocus required maxLength={140} />
          <Select
            label="Start from"
            value={start}
            onChange={(v) => setStart(v ?? EMPTY)}
            data={[{ value: EMPTY, label: "An empty model" }, ...SAMPLES.map((s) => ({ value: s.id, label: s.label }))]}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>Cancel</Button>
            <Button type="submit" loading={busy} disabled={name.trim() === "" || nameProblem !== null}>Create</Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

function DeleteModelModal({ model, onClose, onDeleted }: { model: ModelSummary | null; onClose: () => void; onDeleted: () => void }) {
  const { api } = useApi();
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const confirmed = model !== null && typed === model.name;

  async function remove() {
    if (!model || !confirmed) return;
    setBusy(true);
    setError(null);
    try {
      await api.models.remove(model.id);
      notifications.show({ message: `Deleted "${model.name}".`, color: "teal" });
      setTyped("");
      onDeleted();
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal opened={model !== null} onClose={() => { setTyped(""); setError(null); onClose(); }} title="Delete model">
      <Stack>
        {error && <Alert color="red" role="alert">{error}</Alert>}
        <Text size="sm">
          This permanently deletes <b>{model?.name}</b> with all its versions, analyses and reviews. It cannot be undone.
        </Text>
        <TextInput label={`Type the model's name to confirm`} value={typed} onChange={(e) => setTyped(e.currentTarget.value)} data-autofocus autoComplete="off" />
        <Group justify="flex-end">
          <Button variant="default" onClick={() => { setTyped(""); setError(null); onClose(); }}>Cancel</Button>
          <Button color="red" disabled={!confirmed} loading={busy} onClick={() => void remove()}>Delete forever</Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function ImportResultModal({ result, onClose }: { result: ImportResponse | null; onClose: () => void }) {
  const navigate = useNavigate();
  return (
    <Modal opened={result !== null} onClose={onClose} title="Model imported">
      {result && (
        <Stack>
          <Text size="sm"><b>{result.model.name}</b> was imported as a draft.</Text>
          {result.warnings.length > 0 ? (
            <>
              <Alert color="yellow" title={`${plural(result.warnings.length, "thing")} to look at`}>
                <List size="sm" spacing={2}>
                  {result.warnings.map((w, i) => <List.Item key={i}>{w.message}</List.Item>)}
                </List>
              </Alert>
              <Text size="xs" c="dimmed">These do not stop the import. The analysis will explain what they mean.</Text>
            </>
          ) : (
            <Text size="sm" c="dimmed">No structural problems were found.</Text>
          )}
          <Group justify="flex-end">
            <Button onClick={() => { onClose(); navigate(`/models/${result.model.id}`); }}>Open model</Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}

export function Models() {
  const { api } = useApi();
  const { user, has } = useAuth();
  const [page, setPage] = useState(0);
  const list = useAsync(() => api.models.list(PAGE_SIZE, page * PAGE_SIZE), [page]);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<ModelSummary | null>(null);
  const [imported, setImported] = useState<ImportResponse | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const resetRef = useRef<() => void>(null);
  const canWrite = has("model:write");

  async function importFile(file: File | null) {
    resetRef.current?.();
    if (!file) return;
    setImportError(null);
    const problem = checkModelFile(file);
    if (problem) return setImportError(problem);
    setImporting(true);
    try {
      const parsed = parseModelText(await file.text());
      if (!parsed.ok) return setImportError(parsed.error);
      const result = await api.models.import(parsed.value, { filename: file.name });
      setImported(result);
      list.reload();
    } catch (err) {
      setImportError(friendlyMessage(err));
    } finally {
      setImporting(false);
    }
  }

  const models = list.data?.models ?? [];
  const canDelete = (m: ModelSummary) => canWrite && (user?.role === "admin" || m.owner === user?.username);

  return (
    <>
      <PageHeader
        title="Models"
        subtitle="Architectures you can analyse, review and report on"
        actions={canWrite ? (
          <>
            <FileButton onChange={(f) => void importFile(f)} accept="application/json,.json" resetRef={resetRef}>
              {(props) => <Button {...props} variant="default" loading={importing}>Import file</Button>}
            </FileButton>
            <Button onClick={() => setCreating(true)}>New model</Button>
          </>
        ) : undefined}
      />
      {importError && <Alert color="red" mb="md" role="alert" withCloseButton onClose={() => setImportError(null)}>{importError}</Alert>}

      {list.loading && !list.data ? (
        <Stack aria-label="Loading models" role="status">{[0, 1, 2].map((i) => <Skeleton key={i} h={44} />)}</Stack>
      ) : list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : models.length === 0 && page === 0 ? (
        <EmptyState
          title="No models yet"
          text={canWrite ? "Create a model, start from a sample, or import a JSON file." : "Nobody has created a model yet."}
          actionLabel={canWrite ? "New model" : undefined}
          onAction={canWrite ? () => setCreating(true) : undefined}
        />
      ) : (
        <Paper p={0}>
          <Table.ScrollContainer minWidth={620}>
            <Table>
              <Table.Thead>
                <Table.Tr><Table.Th>Name</Table.Th><Table.Th>Owner</Table.Th><Table.Th>Version</Table.Th><Table.Th>Updated</Table.Th><Table.Th aria-label="Actions" /></Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {models.map((m) => (
                  <Table.Tr key={m.id}>
                    <Table.Td><Anchor component={Link} to={`/models/${m.id}`} fw={500}>{m.name}</Anchor></Table.Td>
                    <Table.Td>{m.owner}</Table.Td>
                    <Table.Td><Group gap={6} wrap="nowrap"><Text size="sm">v{m.latestVersion}</Text><StatusBadge status={m.latestStatus} /></Group></Table.Td>
                    <Table.Td><Text size="sm" c="dimmed">{formatWhen(m.updatedAt)}</Text></Table.Td>
                    <Table.Td>
                      <Group gap="xs" justify="flex-end" wrap="nowrap">
                        <Button component={Link} to={`/models/${m.id}`} size="xs" variant="light">Open</Button>
                        {canDelete(m) && <Button size="xs" variant="subtle" color="red" onClick={() => setDeleting(m)} aria-label={`Delete ${m.name}`}>Delete</Button>}
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
          <Group justify="space-between" p="sm">
            <Text size="sm" c="dimmed">{models.length === 0 ? "No more models." : `Showing ${page * PAGE_SIZE + 1} to ${page * PAGE_SIZE + models.length}`}</Text>
            <Group gap="xs">
              <Button size="xs" variant="default" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</Button>
              <Button size="xs" variant="default" disabled={models.length < PAGE_SIZE} onClick={() => setPage((p) => p + 1)}>Next</Button>
            </Group>
          </Group>
        </Paper>
      )}

      <CreateModelModal opened={creating} onClose={() => setCreating(false)} />
      <DeleteModelModal model={deleting} onClose={() => setDeleting(null)} onDeleted={() => { setDeleting(null); if (models.length === 1 && page > 0) setPage((p) => p - 1); else list.reload(); }} />
      <ImportResultModal result={imported} onClose={() => setImported(null)} />
    </>
  );
}
