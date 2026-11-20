import { useState } from "react";
import { Link } from "react-router-dom";
import { Alert, Anchor, Button, Group, Modal, Paper, Stack, Table, Text, Title } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { friendlyMessage } from "../api";
import { useApi } from "../api/context";
import { useAuth } from "../auth";
import { ErrorState } from "../components/ErrorState";
import { StatusBadge } from "../components/ui";
import { formatWhen } from "../lib/format";
import { canStartVersion, canSubmit } from "../lib/review";
import { useAsync } from "../lib/useAsync";
import { useEditor } from "./editorContext";
import { useModelPage } from "./modelContext";

type Confirming = "submit" | "version" | null;

/** The versions of a model, and the steps that move the latest one forward. */
export function ModelReview() {
  const { model, reload } = useModelPage();
  const { api } = useApi();
  const { user, has } = useAuth();
  const { dirty } = useEditor();
  const versions = useAsync(() => api.versions.list(model.id), [model.id, model.latestVersion, model.latestStatus]);
  const reviews = useAsync(() => api.reviews.list({ limit: 200 }), [model.id, model.latestVersion, model.latestStatus]);
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = canSubmit(user, has("review:submit"), model, dirty);
  const start = canStartVersion(user, has("model:write"), model);
  const mine = reviews.data?.reviews.filter((r) => r.modelId === model.id) ?? [];

  async function go(kind: Exclude<Confirming, null>) {
    setBusy(true);
    setError(null);
    try {
      if (kind === "submit") await api.reviews.submit(model.id, model.latestVersion);
      else await api.versions.create(model.id);
      notifications.show({ message: kind === "submit" ? "Submitted for review." : "New version started.", color: "teal" });
      setConfirming(null);
      reload();
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack>
      <Paper p="md">
        <Group justify="space-between" wrap="wrap" mb="xs">
          <div>
            <Title order={4}>Version {model.latestVersion}</Title>
            <Group gap="xs"><StatusBadge status={model.latestStatus} /><Text size="sm" c="dimmed">Owner {model.owner}</Text></Group>
          </div>
          <Group gap="xs">
            <Button disabled={!submit.allowed} onClick={() => { setError(null); setConfirming("submit"); }}>Submit for review</Button>
            <Button variant="default" disabled={!start.allowed} onClick={() => { setError(null); setConfirming("version"); }}>Start new version</Button>
          </Group>
        </Group>
        {!submit.allowed && model.latestStatus === "draft" && <Text size="sm" c="dimmed" role="note">{submit.reason}</Text>}
        {model.latestStatus !== "draft" && !start.allowed && <Text size="sm" c="dimmed" role="note">{start.reason}</Text>}
        {model.latestStatus === "draft" && submit.allowed && (
          <Text size="sm" c="dimmed">A review needs an analysis of exactly this content. If you have not run one, do it in the <Anchor component={Link} to={`/models/${model.id}/threats`}>Threats</Anchor> tab first.</Text>
        )}
      </Paper>

      <Paper p="md">
        <Title order={4} mb="xs">History</Title>
        {versions.error != null && !versions.data ? <ErrorState error={versions.error} onRetry={versions.reload} /> : (
          <Table.ScrollContainer minWidth={520}>
            <Table withTableBorder striped>
              <Table.Thead><Table.Tr><Table.Th>Version</Table.Th><Table.Th>Status</Table.Th><Table.Th>Created</Table.Th><Table.Th>By</Table.Th><Table.Th>Analyses</Table.Th></Table.Tr></Table.Thead>
              <Table.Tbody>
                {(versions.data?.versions ?? []).slice().sort((a, b) => b.version - a.version).map((v) => (
                  <Table.Tr key={v.version}>
                    <Table.Td>{v.version}</Table.Td>
                    <Table.Td><StatusBadge status={v.status} /></Table.Td>
                    <Table.Td>{formatWhen(v.createdAt)}</Table.Td>
                    <Table.Td>{v.createdBy}</Table.Td>
                    <Table.Td>{v.analyses}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </Paper>

      <Paper p="md">
        <Title order={4} mb="xs">Reviews of this model</Title>
        {mine.length === 0 ? <Text size="sm" c="dimmed">No version of this model has been submitted yet.</Text> : (
          <Table withTableBorder striped>
            <Table.Thead><Table.Tr><Table.Th>Version</Table.Th><Table.Th>Outcome</Table.Th><Table.Th>Submitted by</Table.Th><Table.Th>Decided by</Table.Th><Table.Th>Comment</Table.Th></Table.Tr></Table.Thead>
            <Table.Tbody>
              {mine.map((r) => (
                <Table.Tr key={r.id}>
                  <Table.Td>{r.version}</Table.Td>
                  <Table.Td><StatusBadge status={r.status} /></Table.Td>
                  <Table.Td>{r.submittedBy}</Table.Td>
                  <Table.Td>{r.decidedBy ?? "–"}</Table.Td>
                  <Table.Td>{r.comment ?? "–"}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Paper>

      <Modal opened={confirming === "submit"} onClose={() => setConfirming(null)} title="Submit for review?">
        <Stack>
          {error && <Alert color="red" role="alert">{error}</Alert>}
          <Text size="sm">Version {model.latestVersion} of <b>{model.name}</b> will be locked while an administrator reviews it. You will not be able to change it until it is decided.</Text>
          <Group justify="flex-end"><Button variant="default" onClick={() => setConfirming(null)}>Cancel</Button><Button loading={busy} onClick={() => void go("submit")}>Submit</Button></Group>
        </Stack>
      </Modal>
      <Modal opened={confirming === "version"} onClose={() => setConfirming(null)} title="Start a new version?">
        <Stack>
          {error && <Alert color="red" role="alert">{error}</Alert>}
          <Text size="sm">Version {model.latestVersion + 1} will start as a copy of version {model.latestVersion}. The earlier version stays as it is.</Text>
          <Group justify="flex-end"><Button variant="default" onClick={() => setConfirming(null)}>Cancel</Button><Button loading={busy} onClick={() => void go("version")}>Start version {model.latestVersion + 1}</Button></Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
