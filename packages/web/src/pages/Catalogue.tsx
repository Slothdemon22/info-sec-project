import { useMemo, useState } from "react";
import { Alert, Badge, Button, Checkbox, Group, NativeSelect, Paper, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import type { ArchitectureModel, Component, DataFlow } from "@policytwin/shared";
import { EditorBar, EditorNotices } from "../components/EditorBar";
import { EmptyState } from "../components/ui";
import {
  NO_COMPONENT_FILTER, NO_FLOW_FILTER, filterComponents, filterFlows, isFiltering, type ComponentFilter, type FlowFilter,
} from "../lib/catalogue";
import { EditorError, updateComponent, updateFlow } from "../lib/editor";
import { plural } from "../lib/format";
import { useEditor } from "./editorContext";

const CLASSES: Component["classification"][] = ["public", "internal", "confidential", "restricted"];
const TYPE_LABEL: Record<Component["type"], string> = { external: "External party", process: "Process", datastore: "Datastore" };
const anyOption = (label: string) => ({ value: "", label });

type Applier = (change: (m: ArchitectureModel) => ArchitectureModel) => string | null;
const message = (err: unknown) => (err instanceof EditorError || err instanceof Error ? err.message : "That change could not be made.");

/** A cell that shows text and turns into a field when edited. The change applies on blur or Enter. */
function EditableText({ label, value, disabled, onCommit }: { label: string; value: string; disabled: boolean; onCommit: (v: string) => string | null }) {
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  const [error, setError] = useState<string | null>(null);
  if (seen !== value) { setSeen(value); setText(value); setError(null); }
  if (disabled) return <Text size="sm">{value || "–"}</Text>;
  const commit = () => { if (text !== value) setError(onCommit(text)); };
  return (
    <TextInput
      size="xs" aria-label={label} value={text} error={error} maxLength={140}
      onChange={(e) => setText(e.currentTarget.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } }}
    />
  );
}

function ComponentsTable({ model, filter, canEdit, apply, attempt }: { model: ArchitectureModel; filter: ComponentFilter; canEdit: boolean; apply: Applier; attempt: Applier }) {
  const rows = filterComponents(model, filter);
  const boundaryName = (id?: string) => model.boundaries.find((b) => b.id === id)?.name ?? "None";
  if (model.components.length === 0) return <EmptyState title="No components yet" text="Add components in the Diagram tab." />;
  if (rows.length === 0) return <Text size="sm" c="dimmed" role="status">No components match these filters.</Text>;
  return (
    <Table.ScrollContainer minWidth={640}>
      <Table striped withTableBorder>
        <Table.Thead><Table.Tr><Table.Th>Name</Table.Th><Table.Th>Type</Table.Th><Table.Th>Trust boundary</Table.Th><Table.Th>Data</Table.Th><Table.Th>Controls</Table.Th></Table.Tr></Table.Thead>
        <Table.Tbody>
          {rows.map((c) => (
            <Table.Tr key={c.id}>
              <Table.Td><EditableText label={`Name of ${c.name}`} value={c.name} disabled={!canEdit} onCommit={(v) => attempt((m) => updateComponent(m, c.id, { name: v }))} /></Table.Td>
              <Table.Td>{TYPE_LABEL[c.type]}</Table.Td>
              <Table.Td>{boundaryName(c.boundaryId)}</Table.Td>
              <Table.Td>
                {canEdit
                  ? <NativeSelect size="xs" aria-label={`Data classification of ${c.name}`} value={c.classification} data={CLASSES} onChange={(e) => apply((m) => updateComponent(m, c.id, { classification: e.currentTarget.value as Component["classification"] }))} />
                  : c.classification}
              </Table.Td>
              <Table.Td>{c.controls.length === 0 ? <Text size="sm" c="dimmed">None</Text> : <Group gap={4}>{c.controls.map((k) => <Badge key={k} variant="light">{k}</Badge>)}</Group>}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}

function FlowsTable({ model, filter, canEdit, apply, attempt }: { model: ArchitectureModel; filter: FlowFilter; canEdit: boolean; apply: Applier; attempt: Applier }) {
  const rows = filterFlows(model, filter);
  const name = (id: string) => model.components.find((c) => c.id === id)?.name ?? id;
  if (model.flows.length === 0) return <EmptyState title="No data flows yet" text="Draw flows between components in the Diagram tab." />;
  if (rows.length === 0) return <Text size="sm" c="dimmed" role="status">No data flows match these filters.</Text>;
  const label = (f: DataFlow) => `${name(f.from)} to ${name(f.to)}`;
  return (
    <Table.ScrollContainer minWidth={760}>
      <Table striped withTableBorder>
        <Table.Thead><Table.Tr><Table.Th>From</Table.Th><Table.Th>To</Table.Th><Table.Th>Label</Table.Th><Table.Th>Protocol</Table.Th><Table.Th>Data</Table.Th><Table.Th>Encrypted</Table.Th><Table.Th>Authenticated</Table.Th></Table.Tr></Table.Thead>
        <Table.Tbody>
          {rows.map((f) => (
            <Table.Tr key={f.id}>
              <Table.Td>{name(f.from)}</Table.Td>
              <Table.Td>{name(f.to)}</Table.Td>
              <Table.Td><EditableText label={`Label of ${label(f)}`} value={f.label ?? ""} disabled={!canEdit} onCommit={(v) => attempt((m) => updateFlow(m, f.id, { label: v }))} /></Table.Td>
              <Table.Td><EditableText label={`Protocol of ${label(f)}`} value={f.protocol} disabled={!canEdit} onCommit={(v) => attempt((m) => updateFlow(m, f.id, { protocol: v }))} /></Table.Td>
              <Table.Td>
                {canEdit
                  ? <NativeSelect size="xs" aria-label={`Data classification of ${label(f)}`} value={f.classification} data={CLASSES} onChange={(e) => apply((m) => updateFlow(m, f.id, { classification: e.currentTarget.value as DataFlow["classification"] }))} />
                  : f.classification}
              </Table.Td>
              <Table.Td><Checkbox aria-label={`Encrypted: ${label(f)}`} checked={f.encrypted} disabled={!canEdit} onChange={(e) => apply((m) => updateFlow(m, f.id, { encrypted: e.currentTarget.checked }))} /></Table.Td>
              <Table.Td><Checkbox aria-label={`Authenticated: ${label(f)}`} checked={f.authenticated} disabled={!canEdit} onChange={(e) => apply((m) => updateFlow(m, f.id, { authenticated: e.currentTarget.checked }))} /></Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}

/** The model as two tables, with filters and inline editing. Everything here is also in the diagram. */
export function Catalogue() {
  const { draft, editable, edit } = useEditor();
  const [cf, setCf] = useState<ComponentFilter>(NO_COMPONENT_FILTER);
  const [ff, setFf] = useState<FlowFilter>(NO_FLOW_FILTER);
  const [problem, setProblem] = useState<string | null>(null);

  /** Runs a change and returns why it was refused (or null). */
  const attempt = (change: (m: ArchitectureModel) => ArchitectureModel): string | null => {
    try {
      edit(change);
      return null;
    } catch (err) {
      return message(err);
    }
  };
  /** Like attempt, but shows a refusal in the banner. Used by controls with no place for their own message. */
  const apply = (change: (m: ArchitectureModel) => ArchitectureModel): string | null => {
    const refused = attempt(change);
    setProblem(refused);
    return refused;
  };
  const shownC = useMemo(() => filterComponents(draft, cf).length, [draft, cf]);
  const shownF = useMemo(() => filterFlows(draft, ff).length, [draft, ff]);
  const canEdit = editable.canEdit;

  return (
    <Stack>
      {!canEdit && <Alert color="gray" role="status">{editable.reason} You can still look around.</Alert>}
      <EditorNotices />
      {problem && <Alert color="red" role="alert" withCloseButton onClose={() => setProblem(null)}>{problem}</Alert>}
      <EditorBar />

      <Paper p="md">
        <Group justify="space-between" mb="xs">
          <Title order={4}>Components</Title>
          <Text size="sm" c="dimmed" aria-live="polite">Showing {shownC} of {plural(draft.components.length, "component")}</Text>
        </Group>
        <Group align="end" mb="sm" wrap="wrap">
          <TextInput label="Search components" placeholder="Name, boundary or control" value={cf.text} onChange={(e) => setCf({ ...cf, text: e.currentTarget.value })} />
          <NativeSelect label="Type" value={cf.type} onChange={(e) => setCf({ ...cf, type: e.currentTarget.value as ComponentFilter["type"] })} data={[anyOption("Any"), ...Object.entries(TYPE_LABEL).map(([value, label]) => ({ value, label }))]} />
          <NativeSelect label="Data" value={cf.classification} onChange={(e) => setCf({ ...cf, classification: e.currentTarget.value as ComponentFilter["classification"] })} data={[anyOption("Any"), ...CLASSES]} />
          <NativeSelect label="Trust boundary" value={cf.boundary} onChange={(e) => setCf({ ...cf, boundary: e.currentTarget.value })} data={[anyOption("Any"), { value: "none", label: "None" }, ...draft.boundaries.map((b) => ({ value: b.id, label: b.name }))]} />
          <Button variant="subtle" disabled={!isFiltering(cf)} onClick={() => setCf(NO_COMPONENT_FILTER)}>Clear filters</Button>
        </Group>
        <ComponentsTable model={draft} filter={cf} canEdit={canEdit} apply={apply} attempt={attempt} />
      </Paper>

      <Paper p="md">
        <Group justify="space-between" mb="xs">
          <Title order={4}>Data flows</Title>
          <Text size="sm" c="dimmed" aria-live="polite">Showing {shownF} of {plural(draft.flows.length, "data flow")}</Text>
        </Group>
        <Group align="end" mb="sm" wrap="wrap">
          <TextInput label="Search data flows" placeholder="Component, label or protocol" value={ff.text} onChange={(e) => setFf({ ...ff, text: e.currentTarget.value })} />
          <NativeSelect label="Encryption" value={ff.encryption} onChange={(e) => setFf({ ...ff, encryption: e.currentTarget.value as FlowFilter["encryption"] })} data={[anyOption("Any"), { value: "encrypted", label: "Encrypted" }, { value: "unencrypted", label: "Not encrypted" }]} />
          <NativeSelect label="Authentication" value={ff.authentication} onChange={(e) => setFf({ ...ff, authentication: e.currentTarget.value as FlowFilter["authentication"] })} data={[anyOption("Any"), { value: "authenticated", label: "Authenticated" }, { value: "unauthenticated", label: "Not authenticated" }]} />
          <NativeSelect label="Flow data" value={ff.classification} onChange={(e) => setFf({ ...ff, classification: e.currentTarget.value as FlowFilter["classification"] })} data={[anyOption("Any"), ...CLASSES]} />
          <Button variant="subtle" disabled={!isFiltering(ff)} onClick={() => setFf(NO_FLOW_FILTER)}>Clear filters</Button>
        </Group>
        <FlowsTable model={draft} filter={ff} canEdit={canEdit} apply={apply} attempt={attempt} />
      </Paper>
    </Stack>
  );
}
