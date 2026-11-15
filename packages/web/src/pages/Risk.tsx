import { Box, Group, Paper, Stack, Text, Title } from "@mantine/core";
import { DEFAULT_THRESHOLDS, severityFor } from "@policytwin/engine";
import { useModel } from "../model";
import { buildMatrix, SEVERITY_COLOR } from "../lib/matrix";

const LEVELS = [1, 2, 3, 4, 5];

export function Risk() {
  const { threats } = useModel();
  const matrix = buildMatrix(threats);

  return (
    <Stack>
      <Title order={3}>Risk matrix</Title>
      <Text size="sm" c="dimmed">
        Score = likelihood × impact. Cell colour shows severity (medium ≥ {DEFAULT_THRESHOLDS.medium},
        high ≥ {DEFAULT_THRESHOLDS.high}, critical ≥ {DEFAULT_THRESHOLDS.critical}); the number is how
        many threats fall in that cell.
      </Text>
      <Paper withBorder p="md" w="fit-content" maw="100%" style={{ overflowX: "auto" }}>
        <Group gap="xs" align="stretch" wrap="nowrap">
          <Text size="xs" c="dimmed" style={{ writingMode: "vertical-rl", transform: "rotate(180deg)", textAlign: "center" }}>
            Likelihood →
          </Text>
          <Stack gap={4}>
            {[...LEVELS].reverse().map((l) => (
              <Group key={l} gap={4} wrap="nowrap">
                <Text size="xs" w={14} ta="center">{l}</Text>
                {LEVELS.map((i) => {
                  const count = matrix[l - 1]?.[i - 1] ?? 0;
                  const sev = severityFor(l * i, DEFAULT_THRESHOLDS);
                  return (
                    <Box
                      key={i}
                      w={52}
                      h={52}
                      aria-label={`likelihood ${l}, impact ${i}: ${count} threats, ${sev}`}
                      style={{
                        display: "grid",
                        placeItems: "center",
                        borderRadius: 6,
                        fontWeight: 700,
                        background: `var(--mantine-color-${SEVERITY_COLOR[sev]}-${count > 0 ? 6 : 2})`,
                        color: count > 0 ? "white" : "var(--mantine-color-dimmed)",
                      }}
                    >
                      {count > 0 ? count : ""}
                    </Box>
                  );
                })}
              </Group>
            ))}
            <Group gap={4} ml={18} wrap="nowrap">
              {LEVELS.map((i) => <Text key={i} size="xs" w={52} ta="center">{i}</Text>)}
            </Group>
            <Text size="xs" c="dimmed" ta="center" ml={18}>Impact →</Text>
          </Stack>
        </Group>
      </Paper>
    </Stack>
  );
}
