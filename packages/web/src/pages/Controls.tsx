import { useMemo, useState } from "react";
import { Alert, Badge, Button, Checkbox, Group, List, NativeSelect, Paper, SimpleGrid, Stack, Table, Text, Title, UnstyledButton, VisuallyHidden } from "@mantine/core";
import { CONTROLS, describeControl } from "@policytwin/engine";
import { EditorBar, EditorNotices } from "../components/EditorBar";
import { EmptyState } from "../components/ui";
import { controlWarnings, toggleControl, unknownOn } from "../lib/controlsView";
import { EditorError, updateComponent } from "../lib/editor";
import { plural } from "../lib/format";
import { categoryLabel } from "../lib/threats";
import { useEditor } from "./editorContext";

const message = (err: unknown) => (err instanceof EditorError || err instanceof Error ? err.message : "That change could not be made.");

/** Which security controls each component has, with warnings for claims the model itself contradicts. */
export function Controls() {
  const { draft, editable, edit } = useEditor();
  const [picked, setPicked] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const canEdit = editable.canEdit;
  const warnings = useMemo(() => controlWarnings(draft), [draft]);

  const selectedId = draft.components.some((c) => c.id === picked) ? picked : draft.components[0]?.id ?? "";
  const component = draft.components.find((c) => c.id === selectedId);

  function change(controls: string[]) {
    if (!component) return;
    try {
      edit((m) => updateComponent(m, component.id, { controls }));
      setProblem(null);
    } catch (err) {
      setProblem(message(err));
    }
  }

  if (draft.components.length === 0) return <EmptyState title="No components yet" text="Add components in the Diagram tab, then map controls to them here." />;

  const mine = {
    conflicts: warnings.conflicts.filter((w) => w.componentId === component?.id),
    contradictions: warnings.contradictions.filter((w) => w.componentId === component?.id),
  };
  const unknown = component ? unknownOn(component.controls) : [];

  return (
    <Stack>
      {!canEdit && <Alert color="gray" role="status">{editable.reason} You can still look around.</Alert>}
      <EditorNotices />
      {problem && <Alert color="red" role="alert" withCloseButton onClose={() => setProblem(null)}>{problem}</Alert>}
      <EditorBar />

      {warnings.total > 0 ? (
        <Alert color="orange" title={`${plural(warnings.total, "warning")} about the controls in this model`} role="status">
          <List size="sm" spacing={2}>
            {warnings.conflicts.map((w) => <List.Item key={`${w.componentId}:${w.controlA}:${w.controlB}`}>{nameOf(draft, w.componentId)}: {w.reason}</List.Item>)}
            {warnings.contradictions.map((w) => <List.Item key={`${w.componentId}:${w.flowId}:${w.control}`}>{w.reason}</List.Item>)}
          </List>
        </Alert>
      ) : (
        <Alert color="teal" role="status">No conflicting or contradicted controls were found.</Alert>
      )}

      <SimpleGrid cols={{ base: 1, md: 3 }} spacing="md">
        <Paper p="md" style={{ gridColumn: "span 1" }}>
          <Title order={4} mb="xs">Components</Title>
          <Stack gap={4}>
            {draft.components.map((c) => {
              const n = warnings.perComponent.get(c.id) ?? 0;
              const active = c.id === selectedId;
              return (
                <UnstyledButton
                  key={c.id} type="button" aria-pressed={active} onClick={() => setPicked(c.id)}
                  style={{ padding: "6px 10px", borderRadius: 6, background: active ? "var(--mantine-primary-color-light)" : undefined }}
                >
                  <Group justify="space-between" wrap="nowrap">
                    <Text size="sm" fw={active ? 600 : 400}>{c.name}</Text>
                    <Group gap={4} wrap="nowrap">
                      <Badge variant="light" size="sm" aria-label={`${plural(c.controls.length, "control")}`}>{c.controls.length}</Badge>
                      {n > 0 && <Badge color="orange" size="sm" aria-label={plural(n, "warning")}>⚠ {n}</Badge>}
                    </Group>
                  </Group>
                </UnstyledButton>
              );
            })}
          </Stack>
        </Paper>

        {component && (
          <Paper p="md" style={{ gridColumn: "span 2" }} aria-label={`Controls of ${component.name}`}>
            <Group justify="space-between" mb="xs">
              <Title order={4}>Controls of {component.name}</Title>
              <NativeSelect aria-label="Choose component" size="xs" value={selectedId} onChange={(e) => setPicked(e.currentTarget.value)} data={draft.components.map((c) => ({ value: c.id, label: c.name }))} />
            </Group>
            {mine.conflicts.map((w) => <Alert key={`${w.controlA}:${w.controlB}`} color="orange" mb="xs" title="Controls that work against each other">{w.reason}</Alert>)}
            {mine.contradictions.map((w) => <Alert key={`${w.flowId}:${w.control}`} color="orange" mb="xs" title="The model disagrees with this control">{w.reason}</Alert>)}
            {unknown.length > 0 && (
              <Alert color="yellow" mb="xs" title="Not in the catalogue">
                <Group gap="xs">
                  {unknown.map((u) => <Badge key={u} variant="outline">{u}</Badge>)}
                  {canEdit && <Button size="xs" variant="default" onClick={() => change(component.controls.filter((c) => !unknown.includes(c)))}>Remove them</Button>}
                </Group>
                <Text size="xs" mt={4}>These cannot lower any risk because the rules do not know them.</Text>
              </Alert>
            )}
            <Table withTableBorder>
              <Table.Thead><Table.Tr><Table.Th w={40}><VisuallyHidden>In place</VisuallyHidden></Table.Th><Table.Th>Control</Table.Th><Table.Th>Helps against</Table.Th></Table.Tr></Table.Thead>
              <Table.Tbody>
                {CONTROLS.map((c) => {
                  const on = component.controls.includes(c.id);
                  return (
                    <Table.Tr key={c.id}>
                      <Table.Td><Checkbox aria-label={c.name} checked={on} disabled={!canEdit} onChange={() => change(toggleControl(component.controls, c.id))} /></Table.Td>
                      <Table.Td><Text size="sm" fw={500}>{c.name}</Text><Text size="xs" c="dimmed">{c.description}</Text></Table.Td>
                      <Table.Td><Group gap={4}>{Object.entries(c.effect).map(([cat, v]) => <Badge key={cat} variant="light" size="sm">{categoryLabel(cat)} −{Math.round((v ?? 0) * 100)}%</Badge>)}</Group></Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
            <Text size="xs" c="dimmed" mt="xs">
              {component.controls.length === 0 ? "No controls in place." : `In place: ${component.controls.map((id) => describeControl(id)?.name ?? id).join(", ")}.`}
            </Text>
          </Paper>
        )}
      </SimpleGrid>
    </Stack>
  );
}

const nameOf = (m: { components: Array<{ id: string; name: string }> }, id: string) => m.components.find((c) => c.id === id)?.name ?? id;
