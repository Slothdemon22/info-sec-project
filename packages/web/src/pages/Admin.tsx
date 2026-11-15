import { Alert, NumberInput, Paper, SimpleGrid, Stack, Table, Text, Title } from "@mantine/core";
import { DEFAULT_THRESHOLDS } from "@policytwin/engine";

export function Admin() {
  return (
    <Stack>
      <Title order={3}>Admin &amp; audit</Title>
      <Alert color="gray" title="Next phase">
        Loads the hash-chained audit log and saves threshold changes through admin-only endpoints.
        Every configuration change is itself recorded in the audit log.
      </Alert>

      <Paper withBorder p="md">
        <Title order={5} mb="xs">Risk thresholds (read-only preview)</Title>
        <SimpleGrid cols={{ base: 1, sm: 3 }}>
          <NumberInput label="Medium ≥" value={DEFAULT_THRESHOLDS.medium} readOnly />
          <NumberInput label="High ≥" value={DEFAULT_THRESHOLDS.high} readOnly />
          <NumberInput label="Critical ≥" value={DEFAULT_THRESHOLDS.critical} readOnly />
        </SimpleGrid>
      </Paper>

      <Paper withBorder p="md">
        <Title order={5} mb="xs">Audit log</Title>
        <Table>
          <Table.Thead>
            <Table.Tr><Table.Th>Time</Table.Th><Table.Th>Actor</Table.Th><Table.Th>Action</Table.Th><Table.Th>Outcome</Table.Th></Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            <Table.Tr><Table.Td colSpan={4}><Text size="sm" c="dimmed">No events loaded.</Text></Table.Td></Table.Tr>
          </Table.Tbody>
        </Table>
      </Paper>
    </Stack>
  );
}
