import { Alert, Badge, Group, Paper, SimpleGrid, Stack, Text, Title } from "@mantine/core";
import { useModel } from "../model";

function Stat({ label, value, color }: { label: string; value: number; color?: string }) {
  return (
    <Paper withBorder p="md">
      <Text size="xs" c="dimmed" tt="uppercase">{label}</Text>
      <Text fz={28} fw={700} c={color}>{value}</Text>
    </Paper>
  );
}

export function Overview() {
  const { name, model, issues, threats, scores } = useModel();
  const critical = scores.filter((s) => s.severity === "critical").length;
  const high = scores.filter((s) => s.severity === "high").length;

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={3}>{model.name}</Title>
        <Badge variant="light">{name}</Badge>
      </Group>
      <SimpleGrid cols={{ base: 2, sm: 3, lg: 6 }}>
        <Stat label="Components" value={model.components.length} />
        <Stat label="Data flows" value={model.flows.length} />
        <Stat label="Trust boundaries" value={model.boundaries.length} />
        <Stat label="Threats" value={threats.length} />
        <Stat label="Critical / high" value={critical + high} color={critical + high > 0 ? "red" : undefined} />
        <Stat label="Model issues" value={issues.length} color={issues.length > 0 ? "orange" : undefined} />
      </SimpleGrid>
      {issues.length === 0 ? (
        <Alert color="teal" title="Model is well formed">No structural issues found.</Alert>
      ) : (
        <Alert color="orange" title="Structural issues">
          <Stack gap={2}>
            {issues.map((i, idx) => (
              <Text key={idx} size="sm"><b>{i.code}</b>: {i.message}</Text>
            ))}
          </Stack>
        </Alert>
      )}
      <Text size="sm" c="dimmed">
        Every threat and score records the rule, version and reason that produced it. Open
        “Threats” to inspect the evidence.
      </Text>
    </Stack>
  );
}
