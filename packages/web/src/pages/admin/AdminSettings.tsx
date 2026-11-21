import { useState } from "react";
import { Alert, Button, Checkbox, Group, Paper, SimpleGrid, Skeleton, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { friendlyMessage } from "../../api";
import { useApi } from "../../api/context";
import { ErrorState } from "../../components/ErrorState";
import { formatWhen } from "../../lib/format";
import { MAX_DISABLED_RULES, RULE_LIST, parseThresholdForm, sameSet, sameThresholds, toForm, type ThresholdForm } from "../../lib/admin";
import { useAsync } from "../../lib/useAsync";
import { categoryLabel } from "../../lib/threats";
import type { ConfigResponse } from "../../api/types";

function Thresholds({ config, onSaved }: { config: ConfigResponse; onSaved: () => void }) {
  const { api } = useApi();
  const [form, setForm] = useState<ThresholdForm>(toForm(config.thresholds));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const parsed = parseThresholdForm(form);
  const unchanged = parsed.ok && sameThresholds(parsed.thresholds, config.thresholds);

  async function save() {
    if (!parsed.ok) return;
    setBusy(true);
    setError(null);
    try {
      await api.config.setThresholds(parsed.thresholds);
      notifications.show({ message: "Thresholds saved. New analyses will use them.", color: "teal" });
      onSaved();
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  }
  const field = (key: keyof ThresholdForm, label: string) => (
    <TextInput label={label} inputMode="numeric" value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.currentTarget.value })} />
  );
  return (
    <Paper p="md">
      <Title order={4}>Risk thresholds</Title>
      <Text size="sm" c="dimmed" mb="sm">A threat scores likelihood × impact (1 to 25). Scores from each level up are that severity. Changes apply to new analyses only; old results keep the values they used.</Text>
      {error && <Alert color="red" role="alert" mb="sm">{error}</Alert>}
      <SimpleGrid cols={{ base: 1, sm: 3 }}>{field("medium", "Medium from")}{field("high", "High from")}{field("critical", "Critical from")}</SimpleGrid>
      {!parsed.ok && <Alert color="orange" role="alert" mt="sm">{parsed.errors.join(" ")}</Alert>}
      <Group justify="space-between" mt="sm">
        <Text size="xs" c="dimmed">{config.updated.thresholds ? `Last changed ${formatWhen(config.updated.thresholds.updatedAt)}${config.updated.thresholds.updatedBy ? ` by ${config.updated.thresholds.updatedBy}` : ""}.` : "Using the defaults."}</Text>
        <Group gap="xs">
          <Button variant="default" disabled={unchanged} onClick={() => setForm(toForm(config.thresholds))}>Reset</Button>
          <Button loading={busy} disabled={!parsed.ok || unchanged} onClick={() => void save()}>Save thresholds</Button>
        </Group>
      </Group>
    </Paper>
  );
}

function Rules({ config, onSaved }: { config: ConfigResponse; onSaved: () => void }) {
  const { api } = useApi();
  const [off, setOff] = useState<string[]>(config.disabledRules);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const unchanged = sameSet(off, config.disabledRules);
  const tooMany = off.length > MAX_DISABLED_RULES;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api.config.setDisabledRules(off);
      notifications.show({ message: "Rules saved. New analyses will use them.", color: "teal" });
      onSaved();
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Paper p="md">
      <Title order={4}>Rules</Title>
      <Text size="sm" c="dimmed" mb="sm">Switch off a rule only if it does not apply to how you work. A disabled rule finds nothing, so its threats will not appear in new analyses.</Text>
      {error && <Alert color="red" role="alert" mb="sm">{error}</Alert>}
      <Table.ScrollContainer minWidth={420}>
        <Table withTableBorder striped>
          <Table.Thead><Table.Tr><Table.Th w={40}>On</Table.Th><Table.Th>Rule</Table.Th><Table.Th>Category</Table.Th><Table.Th>Applies to</Table.Th></Table.Tr></Table.Thead>
          <Table.Tbody>
            {RULE_LIST.map((r) => (
              <Table.Tr key={r.id}>
                <Table.Td><Checkbox aria-label={`Rule ${r.id} is on`} checked={!off.includes(r.id)} onChange={(e) => setOff(e.currentTarget.checked ? off.filter((x) => x !== r.id) : [...off, r.id])} /></Table.Td>
                <Table.Td>{r.id}</Table.Td><Table.Td>{categoryLabel(r.category)}</Table.Td><Table.Td>{r.scope}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
      <Group justify="space-between" mt="sm">
        <Text size="xs" c="dimmed">{off.length === 0 ? "Every rule is on." : `${off.length} rule(s) switched off.`}</Text>
        <Group gap="xs">
          <Button variant="default" disabled={unchanged} onClick={() => setOff(config.disabledRules)}>Reset</Button>
          <Button loading={busy} disabled={unchanged || tooMany} onClick={() => void save()}>Save rules</Button>
        </Group>
      </Group>
    </Paper>
  );
}

export function AdminSettings() {
  const { api } = useApi();
  const state = useAsync(() => api.config.get(), []);
  if (state.loading && !state.data && state.error == null) return <Skeleton h={220} aria-label="Loading settings" />;
  if (!state.data) return <ErrorState error={state.error} onRetry={state.reload} />;
  const key = JSON.stringify([state.data.thresholds, state.data.disabledRules]);
  return (
    <Stack>
      <Thresholds key={`t${key}`} config={state.data} onSaved={state.reload} />
      <Rules key={`r${key}`} config={state.data} onSaved={state.reload} />
    </Stack>
  );
}
