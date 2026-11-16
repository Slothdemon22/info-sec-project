import { useState, type FormEvent } from "react";
import { Alert, Badge, Button, Group, Modal, Paper, SimpleGrid, Stack, Text, TextInput, Title } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { validateModel } from "@policytwin/engine";
import { friendlyMessage } from "../api";
import { useApi } from "../api/context";
import { useAuth } from "../auth";
import { StatCard } from "../components/ui";
import { formatWhen } from "../lib/format";
import { checkModelName } from "../lib/modelFile";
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

/** The first tab of a model: what it contains and whether its structure is sound. */
export function ModelOverview() {
  const { model } = useModelPage();
  const { user } = useAuth();
  const { has } = useAuth();
  const [renaming, setRenaming] = useState(false);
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
          {mayEdit && <Button size="xs" variant="default" onClick={() => setRenaming(true)}>Rename</Button>}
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

      <Paper p="md">
        <Title order={4} mb="xs">Details</Title>
        <Stack gap={4}>
          <Text size="sm">Owner: <b>{model.owner}</b></Text>
          <Text size="sm">Created: {formatWhen(model.createdAt)}</Text>
          <Text size="sm">Last changed: {formatWhen(model.updatedAt)}</Text>
          <Text size="sm">Latest version: {model.latestVersion} ({model.latestStatus})</Text>
        </Stack>
      </Paper>
      <RenameModal key={String(renaming)} opened={renaming} onClose={() => setRenaming(false)} />
    </Stack>
  );
}
