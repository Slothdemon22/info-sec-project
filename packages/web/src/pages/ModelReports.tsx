import { useState } from "react";
import { Alert, Badge, Button, Group, List, NativeSelect, Paper, Skeleton, Stack, Table, Text, Title } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { friendlyMessage } from "../api";
import { useApi } from "../api/context";
import type { Comparison } from "../api/types";
import { useAuth } from "../auth";
import { ErrorState } from "../components/ErrorState";
import { SeverityBadge, StatusBadge } from "../components/ui";
import { describeChange, riskDeltaText, structureCounts } from "../lib/diffView";
import { formatWhen, plural } from "../lib/format";
import { safeFilename, saveBlob } from "../lib/saveFile";
import { useAsync } from "../lib/useAsync";
import { useModelPage } from "./modelContext";

function Names({ label, ids, color }: { label: string; ids: string[]; color: string }) {
  if (ids.length === 0) return null;
  return <Group gap={4}><Text size="sm" fw={500}>{label}:</Text>{ids.map((i) => <Badge key={i} color={color} variant="light">{i}</Badge>)}</Group>;
}

function DiffView({ diff }: { diff: Comparison }) {
  const s = diff.structure;
  const counts = structureCounts(s);
  const deltas = riskDeltaText(diff.risk.delta);
  return (
    <Stack>
      <Title order={5}>Design changes</Title>
      {s.identical ? <Text size="sm" c="dimmed" role="status">The two versions describe the same design.</Text> : (
        <Stack gap="xs">
          <Text size="sm" c="dimmed">{counts.added} added, {counts.removed} removed, {counts.changed} changed.</Text>
          <Names label="Components added" ids={s.addedComponents} color="teal" />
          <Names label="Components removed" ids={s.removedComponents} color="red" />
          <Names label="Flows added" ids={s.addedFlows} color="teal" />
          <Names label="Flows removed" ids={s.removedFlows} color="red" />
          <Names label="Boundaries added" ids={s.addedBoundaries} color="teal" />
          <Names label="Boundaries removed" ids={s.removedBoundaries} color="red" />
          {[...s.changedComponents, ...s.changedFlows, ...s.changedBoundaries].map((c) => (
            <div key={c.id}><Text size="sm" fw={500}>{c.id} changed</Text><List size="sm">{c.changes.map((p) => <List.Item key={p.field}>{describeChange(p)}</List.Item>)}</List></div>
          ))}
          {s.controlChanges.length > 0 && (
            <div><Text size="sm" fw={500}>Control changes</Text>
              <List size="sm">{s.controlChanges.map((c) => <List.Item key={c.componentId}>{c.componentId}: {c.added.length > 0 && `added ${c.added.join(", ")}`}{c.added.length > 0 && c.removed.length > 0 && "; "}{c.removed.length > 0 && `removed ${c.removed.join(", ")}`}</List.Item>)}</List>
            </div>
          )}
        </Stack>
      )}

      <Title order={5} mt="sm">Risk changes</Title>
      <Text size="sm" c="dimmed" role="status">
        {deltas.length === 0 ? "No change in the number of threats at any severity." : `Threats by severity: ${deltas.join(", ")}.`}
      </Text>
      <ThreatList title="New threats" items={diff.risk.added} />
      <ThreatList title="Threats that went away" items={diff.risk.removed} />
      {diff.risk.changedSeverity.length > 0 && (
        <div>
          <Text size="sm" fw={500}>Changed severity</Text>
          <List size="sm" spacing={4}>
            {diff.risk.changedSeverity.map((c) => <List.Item key={c.key}>{c.title}: <SeverityBadge severity={c.from} /> → <SeverityBadge severity={c.to} /></List.Item>)}
          </List>
        </div>
      )}
    </Stack>
  );
}

function ThreatList({ title, items }: { title: string; items: Comparison["risk"]["added"] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <Text size="sm" fw={500}>{title} ({items.length})</Text>
      <List size="sm" spacing={4}>{items.map((t) => <List.Item key={t.key}>{t.title} <SeverityBadge severity={t.severity} score={t.score} /></List.Item>)}</List>
    </div>
  );
}

/** Versioned reports to download, and a comparison of any two versions. */
export function ModelReports() {
  const { model } = useModelPage();
  const { api } = useApi();
  const { has } = useAuth();
  const versions = useAsync(() => api.versions.list(model.id), [model.id, model.latestVersion, model.latestStatus]);
  const list = (versions.data?.versions ?? []).slice().sort((a, b) => b.version - a.version);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [diff, setDiff] = useState<Comparison | null>(null);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [comparing, setComparing] = useState(false);
  const mayExport = has("report:export");

  const fromV = from || String(list[1]?.version ?? "");
  const toV = to || String(list[0]?.version ?? "");

  async function download(version: number, format: "json" | "md") {
    const key = `${version}:${format}`;
    setBusy(key);
    setError(null);
    try {
      const { blob, filename } = await api.reports.download(model.id, version, format);
      saveBlob(blob, safeFilename(filename, `report-v${version}.${format}`));
      notifications.show({ message: `Report for version ${version} downloaded.`, color: "teal" });
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function compare() {
    setComparing(true);
    setDiffError(null);
    try {
      setDiff(await api.versions.compare(model.id, Number(fromV), Number(toV)));
    } catch (err) {
      setDiff(null);
      setDiffError(friendlyMessage(err));
    } finally {
      setComparing(false);
    }
  }

  if (versions.loading && !versions.data && versions.error == null) return <Skeleton h={200} aria-label="Loading versions" />;
  if (versions.error != null && !versions.data) return <ErrorState error={versions.error} onRetry={versions.reload} />;

  const options = list.map((v) => ({ value: String(v.version), label: `Version ${v.version}` }));
  return (
    <Stack>
      <Paper p="md">
        <Title order={4} mb="xs">Reports</Title>
        <Text size="sm" c="dimmed" mb="sm">A report holds the architecture, the review outcome, every threat with its reason and a content hash anyone can check. A version needs an analysis before it has a report.</Text>
        {error && <Alert color="red" role="alert" mb="sm">{error}</Alert>}
        <Table.ScrollContainer minWidth={560}>
          <Table withTableBorder striped>
            <Table.Thead><Table.Tr><Table.Th>Version</Table.Th><Table.Th>Status</Table.Th><Table.Th>Created</Table.Th><Table.Th>Analyses</Table.Th><Table.Th>Download</Table.Th></Table.Tr></Table.Thead>
            <Table.Tbody>
              {list.map((v) => (
                <Table.Tr key={v.version}>
                  <Table.Td>{v.version}</Table.Td>
                  <Table.Td><StatusBadge status={v.status} /></Table.Td>
                  <Table.Td>{formatWhen(v.createdAt)}</Table.Td>
                  <Table.Td>{v.analyses}</Table.Td>
                  <Table.Td>
                    {!mayExport ? <Text size="xs" c="dimmed">Your role cannot export reports.</Text> : v.analyses === 0 ? <Text size="xs" c="dimmed">Run an analysis first.</Text> : (
                      <Group gap="xs" wrap="nowrap">
                        <Button size="xs" variant="default" loading={busy === `${v.version}:md`} aria-label={`Download report for version ${v.version} as Markdown`} onClick={() => void download(v.version, "md")}>Markdown</Button>
                        <Button size="xs" variant="default" loading={busy === `${v.version}:json`} aria-label={`Download report for version ${v.version} as JSON`} onClick={() => void download(v.version, "json")}>JSON</Button>
                      </Group>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Paper>

      <Paper p="md">
        <Title order={4} mb="xs">Compare versions</Title>
        {list.length < 2 ? <Text size="sm" c="dimmed">There is only one version so far. Start a new version in the Review tab to compare.</Text> : (
          <>
            <Group align="end" mb="sm" wrap="wrap">
              <NativeSelect label="From" value={fromV} onChange={(e) => { setFrom(e.currentTarget.value); setDiff(null); }} data={options} />
              <NativeSelect label="To" value={toV} onChange={(e) => { setTo(e.currentTarget.value); setDiff(null); }} data={options} />
              <Button loading={comparing} disabled={fromV === toV} onClick={() => void compare()}>Compare</Button>
            </Group>
            {fromV === toV && <Text size="sm" c="dimmed">Choose two different versions.</Text>}
            {diffError && <Alert color="red" role="alert">{diffError}</Alert>}
            {diff && (
              <>
                <Text size="sm" c="dimmed" mb="sm">Version {diff.from.version} ({diff.from.status}) → version {diff.to.version} ({diff.to.status}). {plural(diff.from.summary.threats, "threat")} before, {plural(diff.to.summary.threats, "threat")} after.</Text>
                <DiffView diff={diff} />
              </>
            )}
          </>
        )}
      </Paper>
    </Stack>
  );
}
