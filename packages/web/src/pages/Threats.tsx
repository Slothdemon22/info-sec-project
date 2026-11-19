import { useMemo, useState } from "react";
import { Alert, Anchor, Badge, Button, Code, Divider, Drawer, Group, List, NativeSelect, Paper, SimpleGrid, Skeleton, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { explainThreats, type Explanation } from "@policytwin/engine";
import { STRIDE, type Severity } from "@policytwin/shared";
import { friendlyMessage } from "../api";
import { useApi } from "../api/context";
import type { AnalysisRun } from "../api/types";
import { useAuth } from "../auth";
import { ErrorState } from "../components/ErrorState";
import { EmptyState, SeverityBadge, StatCard } from "../components/ui";
import { formatWhen, plural } from "../lib/format";
import { NO_THREAT_FILTER, categoryLabel, filterThreats, threatRows, type ThreatFilter, type ThreatRow } from "../lib/threats";
import { useAsync } from "../lib/useAsync";
import { SEVERITY_LABEL } from "../theme";
import { useEditor } from "./editorContext";
import { useModelPage } from "./modelContext";

const SEVERITIES: Severity[] = ["critical", "high", "medium", "low"];

function EvidenceDrawer({ row, run, onClose }: { row: ThreatRow | null; run: AnalysisRun; onClose: () => void }) {
  const { model } = useModelPage();
  const { api } = useApi();
  // The explanation must use the version that was analysed, which may not be the latest one.
  const sameVersion = run.version === model.latestVersion;
  const other = useAsync(() => (sameVersion ? Promise.resolve(null) : api.versions.get(model.id, run.version)), [model.id, run.version, sameVersion]);
  const body = sameVersion ? model.body : other.data?.body;

  const explanation: Explanation | undefined = useMemo(
    () => (row && body ? explainThreats(body, [row.threat], run.thresholds)[0] : undefined),
    [row, body, run.thresholds],
  );

  return (
    <Drawer opened={row !== null} onClose={onClose} position="right" size="lg" title={row ? row.threat.title : ""} aria-label="Threat evidence">
      {row && (
        <Stack>
          <Group gap="xs">
            <SeverityBadge severity={row.severity} score={row.score} />
            <Badge variant="light">{categoryLabel(row.threat.category)}</Badge>
            <Badge variant="outline">{row.threat.evidence.ruleId}</Badge>
          </Group>
          <Text size="sm">Likelihood {row.threat.likelihood} × impact {row.threat.impact} = score {row.score}. Rule version {row.threat.evidence.ruleVersion}.</Text>
          <Alert color="gray" title="Why this was raised">{row.threat.evidence.reason}</Alert>
          {!body && !other.error && <Skeleton h={80} aria-label="Loading evidence" />}
          {other.error != null && <ErrorState error={other.error} onRetry={other.reload} />}
          {explanation && (
            <>
              <div>
                <Title order={5}>What could go wrong</Title>
                <Text size="sm">{explanation.risk}</Text>
              </div>
              <div>
                <Title order={5} mb={4}>Evidence, step by step</Title>
                <List type="ordered" size="sm" spacing={4}>
                  {explanation.evidenceChain.map((s, i) => <List.Item key={i}><Text span size="xs" c="dimmed" tt="uppercase">{s.kind} </Text>{s.text}</List.Item>)}
                </List>
              </div>
              <Divider />
              <SimpleGrid cols={{ base: 1, sm: 2 }}>
                <div>
                  <Title order={5} mb={4}>Controls in place</Title>
                  {explanation.controls.present.length === 0 ? <Text size="sm" c="dimmed">None.</Text> : <Group gap={4}>{explanation.controls.present.map((c) => <Badge key={c.id} color="teal" variant="light">{c.name}</Badge>)}</Group>}
                </div>
                <div>
                  <Title order={5} mb={4}>Recommended</Title>
                  {explanation.controls.recommended.length === 0 ? <Text size="sm" c="dimmed">None.</Text> : <Group gap={4}>{explanation.controls.recommended.map((c) => <Badge key={c.id} color="orange" variant="light">{c.name}</Badge>)}</Group>}
                </div>
              </SimpleGrid>
              <div>
                <Title order={5} mb={4}>What to do</Title>
                <List size="sm" spacing={4}>{explanation.actions.map((a) => <List.Item key={a}>{a}</List.Item>)}</List>
              </div>
              {explanation.references.length > 0 && (
                <Text size="xs" c="dimmed">Read more: {explanation.references.join("; ")}</Text>
              )}
            </>
          )}
          <Text size="xs" c="dimmed">Element: <Code>{row.threat.subjectId}</Code> · Threat id: <Code>{row.threat.id}</Code></Text>
        </Stack>
      )}
    </Drawer>
  );
}

/** Threats from the latest analysis of the saved version, with filters and an evidence drawer. */
export function Threats() {
  const { model } = useModelPage();
  const { api } = useApi();
  const { has } = useAuth();
  const { dirty } = useEditor();
  const [filter, setFilter] = useState<ThreatFilter>(NO_THREAT_FILTER);
  const [open, setOpen] = useState<ThreatRow | null>(null);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);

  const state = useAsync(async () => {
    const { analyses } = await api.analysis.list(model.id, { version: model.latestVersion, limit: 1 });
    const latest = analyses[0];
    return latest ? api.analysis.get(latest.id) : null;
  }, [model.id, model.latestVersion]);

  const rows = useMemo(() => (state.data ? threatRows(state.data) : []), [state.data]);
  const shown = useMemo(() => filterThreats(rows, filter), [rows, filter]);
  const mayRun = has("analysis:run");

  async function run() {
    setRunning(true);
    setRunError(null);
    try {
      await api.analysis.run(model.id, model.latestVersion);
      notifications.show({ message: "Analysis finished.", color: "teal" });
      state.reload();
    } catch (err) {
      setRunError(friendlyMessage(err));
    } finally {
      setRunning(false);
    }
  }

  if (state.loading && !state.data && state.error == null) {
    return <Stack role="status" aria-label="Loading threats"><Skeleton h={80} /><Skeleton h={200} /></Stack>;
  }
  if (state.error != null && !state.data) return <ErrorState error={state.error} onRetry={state.reload} />;

  const analysis = state.data;
  const header = (
    <Group justify="space-between" wrap="wrap">
      <Text size="sm" c="dimmed">
        {analysis ? `Analysis of version ${analysis.version} by ${analysis.runBy}, ${formatWhen(analysis.createdAt)}. Ruleset ${analysis.rulesetVersion}.` : `Version ${model.latestVersion} has not been analysed yet.`}
      </Text>
      {mayRun && <Button onClick={() => void run()} loading={running}>{analysis ? "Run analysis again" : "Run analysis"}</Button>}
    </Group>
  );

  return (
    <Stack>
      {dirty && <Alert color="yellow" role="status">You have unsaved changes. The analysis covers the saved version, so save first to see them reflected.</Alert>}
      {runError && <Alert color="red" role="alert">{runError}</Alert>}
      {header}

      {!analysis ? (
        <EmptyState title="No analysis yet" text={mayRun ? "Run the analysis to see the threats found in this version." : "Someone with the analyst role needs to run the analysis first."} actionLabel={mayRun ? "Run analysis" : undefined} onAction={mayRun ? () => void run() : undefined} />
      ) : (
        <>
          <SimpleGrid cols={{ base: 2, sm: 5 }}>
            <StatCard label="Threats" value={analysis.summary.threats} />
            {SEVERITIES.map((s) => <StatCard key={s} label={SEVERITY_LABEL[s]} value={analysis.summary.bySeverity[s] ?? 0} />)}
          </SimpleGrid>
          {(analysis.summary.issues > 0 || analysis.summary.conflicts > 0) && (
            <Alert color="orange" title="Other findings">
              {plural(analysis.summary.issues, "structure issue")} and {plural(analysis.summary.conflicts, "control conflict")} were also reported.
            </Alert>
          )}

          <Paper p="md">
            <Group align="end" mb="sm" wrap="wrap">
              <TextInput label="Search threats" placeholder="Title, element or rule" value={filter.text} onChange={(e) => setFilter({ ...filter, text: e.currentTarget.value })} />
              <NativeSelect label="Severity" value={filter.severity} onChange={(e) => setFilter({ ...filter, severity: e.currentTarget.value as ThreatFilter["severity"] })} data={[{ value: "", label: "Any" }, ...SEVERITIES.map((s) => ({ value: s, label: SEVERITY_LABEL[s] }))]} />
              <NativeSelect label="Category" value={filter.category} onChange={(e) => setFilter({ ...filter, category: e.currentTarget.value as ThreatFilter["category"] })} data={[{ value: "", label: "Any" }, ...STRIDE.map((c) => ({ value: c, label: categoryLabel(c) }))]} />
              <Button variant="subtle" disabled={filter.text === "" && filter.severity === "" && filter.category === ""} onClick={() => setFilter(NO_THREAT_FILTER)}>Clear filters</Button>
              <Text size="sm" c="dimmed" aria-live="polite" ml="auto">Showing {shown.length} of {rows.length}</Text>
            </Group>
            {rows.length === 0 ? (
              <Alert color="teal" title="No threats found">None of the rules matched this version.</Alert>
            ) : shown.length === 0 ? (
              <Text size="sm" c="dimmed" role="status">No threats match these filters.</Text>
            ) : (
              <Table.ScrollContainer minWidth={640}>
                <Table striped highlightOnHover withTableBorder>
                  <Table.Thead><Table.Tr><Table.Th>Severity</Table.Th><Table.Th>Threat</Table.Th><Table.Th>Category</Table.Th><Table.Th>Element</Table.Th><Table.Th>Evidence</Table.Th></Table.Tr></Table.Thead>
                  <Table.Tbody>
                    {shown.map((r) => (
                      <Table.Tr key={r.threat.id}>
                        <Table.Td><SeverityBadge severity={r.severity} score={r.score} /></Table.Td>
                        <Table.Td>{r.threat.title}</Table.Td>
                        <Table.Td>{categoryLabel(r.threat.category)}</Table.Td>
                        <Table.Td><Code>{r.threat.subjectId}</Code></Table.Td>
                        <Table.Td><Anchor component="button" type="button" size="sm" onClick={() => setOpen(r)} aria-label={`Show evidence for ${r.threat.title}`}>Show evidence</Anchor></Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            )}
          </Paper>
          <EvidenceDrawer row={open} run={analysis} onClose={() => setOpen(null)} />
        </>
      )}
    </Stack>
  );
}
