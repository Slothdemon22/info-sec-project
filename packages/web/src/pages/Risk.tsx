import { useMemo, useState } from "react";
import { Alert, Badge, Box, Button, Group, Paper, SegmentedControl, SimpleGrid, Skeleton, Stack, Table, Text, Title, UnstyledButton } from "@mantine/core";
import { computeResidual, severityBands, severityMatrix, summarizeResidual, type ResidualRisk } from "@policytwin/engine";
import type { Severity } from "@policytwin/shared";
import { ErrorState } from "../components/ErrorState";
import { EmptyState, SeverityBadge, StatCard } from "../components/ui";
import { buildMatrix, threatsInCell, type RiskView } from "../lib/matrix";
import { plural } from "../lib/format";
import { categoryLabel, threatRows } from "../lib/threats";
import { useAnalysedBody, useLatestAnalysis } from "../lib/useAnalysis";
import { SEVERITY_COLOR, SEVERITY_LABEL } from "../theme";
import { useModelPage } from "./modelContext";

const SEVERITIES: Severity[] = ["low", "medium", "high", "critical"];
const SCALE = [1, 2, 3, 4, 5];
const LIKELIHOOD = ["Rare", "Unlikely", "Possible", "Likely", "Almost certain"];
const IMPACT = ["Minor", "Moderate", "Serious", "Major", "Severe"];

/** The 5x5 matrix as a grid of buttons: clicking a cell lists its threats, clicking again clears it. */
function Matrix({ counts, severities, selected, onSelect }: { counts: number[][]; severities: Severity[][]; selected: { l: number; i: number } | null; onSelect: (c: { l: number; i: number } | null) => void }) {
  return (
    <div role="group" aria-label="Risk matrix: likelihood by impact">
      <Group gap={4} wrap="nowrap" align="stretch">
        <Text size="xs" c="dimmed" style={{ writingMode: "vertical-rl", transform: "rotate(180deg)", textAlign: "center" }}>Likelihood</Text>
        <Stack gap={4} style={{ flex: 1 }}>
          {[...SCALE].reverse().map((l) => (
            <Group key={l} gap={4} wrap="nowrap">
              <Text size="xs" c="dimmed" w={20} ta="right" aria-hidden>{l}</Text>
              {SCALE.map((i) => {
                const n = counts[l - 1]?.[i - 1] ?? 0;
                const sev = severities[l - 1]?.[i - 1] ?? "low";
                const active = selected?.l === l && selected.i === i;
                return (
                  <UnstyledButton
                    key={i}
                    type="button"
                    aria-pressed={active}
                    aria-label={`Likelihood ${l} (${LIKELIHOOD[l - 1]}), impact ${i} (${IMPACT[i - 1]}): ${plural(n, "threat")}, ${SEVERITY_LABEL[sev]} band`}
                    onClick={() => onSelect(active ? null : { l, i })}
                    style={{
                      flex: 1, minWidth: 44, height: 48, borderRadius: 6, display: "grid", placeItems: "center", fontWeight: 600,
                      // Empty cells are a faint tint of their band; cells with threats are solid, with ink-dark numbers.
                      background: n > 0 ? `var(--mantine-color-${SEVERITY_COLOR[sev]}-6)` : `var(--mantine-color-${SEVERITY_COLOR[sev]}-light)`,
                      color: n > 0 ? "var(--site-ink)" : "var(--mantine-color-dimmed)",
                      outline: active ? "3px solid var(--mantine-primary-color-filled)" : "none", outlineOffset: 2,
                    }}
                  >
                    {n > 0 ? n : ""}
                  </UnstyledButton>
                );
              })}
            </Group>
          ))}
          <Group gap={4} wrap="nowrap" aria-hidden>
            <Box w={20} />
            {SCALE.map((i) => <Text key={i} size="xs" c="dimmed" ta="center" style={{ flex: 1, minWidth: 44 }}>{i}</Text>)}
          </Group>
          <Text size="xs" c="dimmed" ta="center">Impact</Text>
        </Stack>
      </Group>
    </div>
  );
}

/** Where the risk is, before and after the controls already in the model. */
export function Risk() {
  const { model } = useModelPage();
  const analysis = useLatestAnalysis(model);
  const run = analysis.data ?? null;
  const analysed = useAnalysedBody(model, run);
  const [view, setView] = useState<RiskView>("inherent");
  const [cell, setCell] = useState<{ l: number; i: number } | null>(null);

  const rows = useMemo(() => (run ? threatRows(run) : []), [run]);
  const residuals = useMemo<ResidualRisk[]>(() => (run && analysed.data ? computeResidual(analysed.data, run.threats, run.thresholds) : []), [run, analysed.data]);
  const residualMap = useMemo(() => new Map(residuals.map((r) => [r.threatId, r])), [residuals]);
  const summary = useMemo(() => summarizeResidual(residuals), [residuals]);
  const severities = useMemo(() => (run ? severityMatrix(run.thresholds) : []), [run]);
  const counts = useMemo(() => buildMatrix(run?.threats ?? [], view, residualMap), [run, view, residualMap]);
  const listed = useMemo(() => (cell ? threatsInCell(rows, cell.l, cell.i, view, residualMap) : rows), [rows, cell, view, residualMap]);

  if (analysis.loading && !run && analysis.error == null) return <Stack role="status" aria-label="Loading risk"><Skeleton h={60} /><Skeleton h={300} /></Stack>;
  if (analysis.error != null && !run) return <ErrorState error={analysis.error} onRetry={analysis.reload} />;
  if (!run) return <EmptyState title="No analysis yet" text="Run the analysis in the Threats tab to see where the risk sits." />;
  if (rows.length === 0) return <Alert color="teal" title="No threats found">There is nothing to plot for this version.</Alert>;

  const bands = severityBands(run.thresholds);
  const ready = analysed.data != null;

  return (
    <Stack>
      <Group justify="space-between" wrap="wrap">
        <Text size="sm" c="dimmed">Risk score is likelihood × impact, from 1 to 25. Controls already in the model lower the likelihood, never below 1.</Text>
        <SegmentedControl
          aria-label="Which risk to show"
          value={view}
          onChange={(v) => { setView(v as RiskView); setCell(null); }}
          data={[{ value: "inherent", label: "Before controls" }, { value: "residual", label: "After controls" }]}
        />
      </Group>

      {analysed.error != null && <ErrorState error={analysed.error} onRetry={analysed.reload} />}

      <SimpleGrid cols={{ base: 2, sm: 4 }}>
        <StatCard label="Risk before controls" value={summary.inherentTotal} />
        <StatCard label="Risk after controls" value={ready ? summary.residualTotal : "…"} />
        <StatCard label="Removed by controls" value={ready ? `${summary.reductionPercent}%` : "…"} tone={ready && summary.reductionPercent > 0 ? "teal" : undefined} />
        <StatCard label="Threats" value={run.threats.length} />
      </SimpleGrid>

      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
        <Paper p="md">
          <Title order={4} mb="sm">{view === "inherent" ? "Risk matrix before controls" : "Risk matrix after controls"}</Title>
          <Matrix counts={counts} severities={severities} selected={cell} onSelect={setCell} />
          <Group gap="xs" mt="sm" aria-label="Legend">
            {bands.map((b) => <Badge key={b.severity} color={SEVERITY_COLOR[b.severity]} variant="filled">{SEVERITY_LABEL[b.severity]} {b.min === b.max ? b.min : `${b.min}–${b.max}`}</Badge>)}
          </Group>
        </Paper>

        <Paper p="md">
          <Title order={4} mb="sm">Threats by severity</Title>
          <Table withTableBorder>
            <Table.Thead><Table.Tr><Table.Th>Severity</Table.Th><Table.Th ta="right">Before controls</Table.Th><Table.Th ta="right">After controls</Table.Th></Table.Tr></Table.Thead>
            <Table.Tbody>
              {SEVERITIES.slice().reverse().map((s) => (
                <Table.Tr key={s}>
                  <Table.Td><SeverityBadge severity={s} /></Table.Td>
                  <Table.Td ta="right">{ready ? summary.inherent[s] : run.summary.bySeverity[s] ?? 0}</Table.Td>
                  <Table.Td ta="right">{ready ? summary.residual[s] : "…"}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Paper>
      </SimpleGrid>

      <Paper p="md">
        <Group justify="space-between" mb="xs">
          <Title order={4}>{cell ? `Likelihood ${cell.l}, impact ${cell.i}` : "All threats"}</Title>
          <Group gap="xs">
            <Text size="sm" c="dimmed" aria-live="polite">{plural(listed.length, "threat")}</Text>
            {cell && <Button size="xs" variant="subtle" onClick={() => setCell(null)}>Show all</Button>}
          </Group>
        </Group>
        {listed.length === 0 ? (
          <Text size="sm" c="dimmed" role="status">No threats in this cell.</Text>
        ) : (
          <Table.ScrollContainer minWidth={560}>
            <Table striped withTableBorder>
              <Table.Thead><Table.Tr><Table.Th>Threat</Table.Th><Table.Th>Category</Table.Th><Table.Th>Before</Table.Th><Table.Th>After</Table.Th></Table.Tr></Table.Thead>
              <Table.Tbody>
                {listed.map((r) => {
                  const res = residualMap.get(r.threat.id);
                  return (
                    <Table.Tr key={r.threat.id}>
                      <Table.Td>{r.threat.title}</Table.Td>
                      <Table.Td>{categoryLabel(r.threat.category)}</Table.Td>
                      <Table.Td><SeverityBadge severity={r.severity} score={r.score} /></Table.Td>
                      <Table.Td>{res ? <SeverityBadge severity={res.residualSeverity} score={res.residualScore} /> : "…"}</Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </Paper>
    </Stack>
  );
}
