import { useState } from "react";
import { Alert, Badge, Group, List, Paper, Select, SimpleGrid, Stack, Text, Title } from "@mantine/core";
import { diffModels, generateThreats, scoreThreats } from "@policytwin/engine";
import { FIXTURES, type FixtureName } from "../model";

const NAMES = Object.keys(FIXTURES) as FixtureName[];

function Summary({ title, name }: { title: string; name: FixtureName }) {
  const model = FIXTURES[name];
  const scores = scoreThreats(generateThreats(model));
  const count = (sev: string) => scores.filter((s) => s.severity === sev).length;
  return (
    <Paper withBorder p="md">
      <Text size="xs" c="dimmed" tt="uppercase">{title}</Text>
      <Text fw={600}>{model.name}</Text>
      <Group gap="xs" mt="xs">
        <Badge variant="light">{scores.length} threats</Badge>
        <Badge color="red" variant="light">{count("critical")} critical</Badge>
        <Badge color="orange" variant="light">{count("high")} high</Badge>
      </Group>
    </Paper>
  );
}

export function Reports() {
  const [before, setBefore] = useState<FixtureName>("Good architecture");
  const [after, setAfter] = useState<FixtureName>("Missing trust boundary");
  const diff = diffModels(FIXTURES[before], FIXTURES[after]);
  const unchanged = Object.values(diff).every((l) => l.length === 0);

  return (
    <Stack>
      <Title order={3}>Version comparison</Title>
      <Group>
        <Select label="Before" data={NAMES} value={before} onChange={(v) => v && setBefore(v as FixtureName)} allowDeselect={false} />
        <Select label="After" data={NAMES} value={after} onChange={(v) => v && setAfter(v as FixtureName)} allowDeselect={false} />
      </Group>
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <Summary title="Before" name={before} />
        <Summary title="After" name={after} />
      </SimpleGrid>
      <Paper withBorder p="md">
        <Title order={5} mb="xs">Structural changes</Title>
        {unchanged ? (
          <Text size="sm" c="dimmed">No components or flows were added or removed (properties may still differ).</Text>
        ) : (
          <List size="sm">
            {diff.addedComponents.map((x) => <List.Item key={`ac${x}`}>Component added: {x}</List.Item>)}
            {diff.removedComponents.map((x) => <List.Item key={`rc${x}`}>Component removed: {x}</List.Item>)}
            {diff.addedFlows.map((x) => <List.Item key={`af${x}`}>Flow added: {x}</List.Item>)}
            {diff.removedFlows.map((x) => <List.Item key={`rf${x}`}>Flow removed: {x}</List.Item>)}
          </List>
        )}
      </Paper>
      <Alert color="gray" title="Next phase">Sanitized PDF/JSON export with every claim linked to its evidence.</Alert>
    </Stack>
  );
}
