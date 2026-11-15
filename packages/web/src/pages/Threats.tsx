import { useState } from "react";
import { Badge, Code, Group, Modal, ScrollArea, Select, Stack, Table, Text, Title } from "@mantine/core";
import { STRIDE, type Threat } from "@policytwin/shared";
import { useModel } from "../model";
import { SEVERITY_COLOR } from "../lib/matrix";

export function Threats() {
  const { threats, scores } = useModel();
  const [category, setCategory] = useState<string | null>(null);
  const [open, setOpen] = useState<Threat | null>(null);

  const rows = threats.filter((t) => !category || t.category === category);
  const scoreOf = (id: string) => scores.find((s) => s.threatId === id);
  const openScore = open ? scoreOf(open.id) : undefined;

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={3}>Threats (STRIDE)</Title>
        <Select
          aria-label="Filter by STRIDE category"
          placeholder="All categories"
          clearable
          data={[...STRIDE]}
          value={category}
          onChange={setCategory}
          w={220}
        />
      </Group>
      {rows.length === 0 ? (
        <Text c="dimmed">No threats generated for this selection.</Text>
      ) : (
        <ScrollArea>
          <Table highlightOnHover striped miw={640}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>ID</Table.Th><Table.Th>Category</Table.Th><Table.Th>Threat</Table.Th>
                <Table.Th style={{ minWidth: 130 }}>Severity</Table.Th><Table.Th>Rule</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((t) => {
                const s = scoreOf(t.id);
                return (
                  <Table.Tr key={t.id} onClick={() => setOpen(t)} style={{ cursor: "pointer" }}>
                    <Table.Td>{t.id}</Table.Td>
                    <Table.Td>{t.category}</Table.Td>
                    <Table.Td>{t.title}</Table.Td>
                    <Table.Td style={{ whiteSpace: "nowrap" }}>
                      {s && <Badge color={SEVERITY_COLOR[s.severity]}>{s.severity} ({s.score})</Badge>}
                    </Table.Td>
                    <Table.Td><Code>{t.evidence.ruleId}</Code></Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </ScrollArea>
      )}

      <Modal opened={open !== null} onClose={() => setOpen(null)} title={open?.title} size="lg">
        {open && (
          <Stack gap="xs">
            <Text size="sm"><b>Why this was flagged:</b> {open.evidence.reason}</Text>
            <Text size="sm"><b>Rule:</b> <Code>{open.evidence.ruleId}</Code> v{open.evidence.ruleVersion}</Text>
            <Text size="sm"><b>Subject:</b> {open.evidence.subjectId}</Text>
            <Text size="sm">
              <b>Score:</b> likelihood {open.likelihood} × impact {open.impact} = {openScore?.score}
              {openScore && ` (${openScore.severity}; thresholds medium ≥ ${openScore.thresholds.medium}, high ≥ ${openScore.thresholds.high}, critical ≥ ${openScore.thresholds.critical})`}
            </Text>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}
