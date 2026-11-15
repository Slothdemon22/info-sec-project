import { Alert, Badge, Group, Stack, Table, Text, Title } from "@mantine/core";
import { findConflicts } from "@policytwin/engine";
import { useModel } from "../model";

export function Controls() {
  const { model } = useModel();
  const rows = model.components.map((c) => ({ c, conflicts: findConflicts(c.controls) }));
  const total = rows.reduce((n, r) => n + r.conflicts.length, 0);

  return (
    <Stack>
      <Title order={3}>Control mapping</Title>
      {total > 0 && (
        <Alert color="red" title={`${total} conflicting control pair${total > 1 ? "s" : ""}`}>
          Contradictory controls on the same component weaken it. Review the rows marked below.
        </Alert>
      )}
      <Table striped>
        <Table.Thead>
          <Table.Tr><Table.Th>Component</Table.Th><Table.Th>Type</Table.Th><Table.Th>Controls</Table.Th><Table.Th>Conflicts</Table.Th></Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map(({ c, conflicts }) => (
            <Table.Tr key={c.id}>
              <Table.Td>{c.name}</Table.Td>
              <Table.Td>{c.type}</Table.Td>
              <Table.Td>
                <Group gap={4}>
                  {c.controls.length === 0 ? <Text size="sm" c="dimmed">none</Text> : c.controls.map((k) => <Badge key={k} variant="light">{k}</Badge>)}
                </Group>
              </Table.Td>
              <Table.Td>
                {conflicts.length === 0 ? <Text size="sm" c="dimmed">—</Text> : conflicts.map((x) => (
                  <Text key={x.controlA + x.controlB} size="sm" c="red"><b>{x.controlA}</b> vs <b>{x.controlB}</b>: {x.reason}</Text>
                ))}
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Stack>
  );
}
