import { useState, type FormEvent } from "react";
import { Alert, Badge, Button, Group, Modal, NativeSelect, Paper, SimpleGrid, Stack, Text, TextInput, Title } from "@mantine/core";
import { useComputedColorScheme } from "@mantine/core";
import type { Component } from "@policytwin/shared";
import { DiagramCanvas, type Selection } from "../components/DiagramCanvas";
import {
  EditorError, addBoundary, addComponent, componentsIn, flowsOf, removeBoundary, removeComponent, renameBoundary, updateComponent,
  type ComponentPatch,
} from "../lib/editor";
import { useEditor } from "./editorContext";

const TYPES: Array<{ value: Component["type"]; label: string }> = [
  { value: "external", label: "External party" },
  { value: "process", label: "Process" },
  { value: "datastore", label: "Datastore" },
];
const CLASSES: Component["classification"][] = ["public", "internal", "confidential", "restricted"];

const message = (err: unknown) => (err instanceof EditorError || err instanceof Error ? err.message : "That change could not be made.");

function AddComponentModal({ opened, onClose, onAdd, boundaries }: { opened: boolean; onClose: () => void; onAdd: (c: { name: string; type: Component["type"]; boundaryId?: string; classification: Component["classification"] }) => string | null; boundaries: Array<{ id: string; name: string }> }) {
  const [name, setName] = useState("");
  const [type, setType] = useState<Component["type"]>("process");
  const [boundaryId, setBoundaryId] = useState("");
  const [classification, setClassification] = useState<Component["classification"]>("internal");
  const [error, setError] = useState<string | null>(null);

  function submit(e: FormEvent) {
    e.preventDefault();
    const problem = onAdd({ name, type, boundaryId: boundaryId || undefined, classification });
    if (problem) return setError(problem);
    setName(""); setError(null);
    onClose();
  }
  return (
    <Modal opened={opened} onClose={onClose} title="Add component">
      <form onSubmit={submit} noValidate>
        <Stack>
          {error && <Alert color="red" role="alert">{error}</Alert>}
          <TextInput label="Name" value={name} onChange={(e) => setName(e.currentTarget.value)} data-autofocus required maxLength={140} />
          <NativeSelect label="Type" value={type} onChange={(e) => setType(e.currentTarget.value as Component["type"])} data={TYPES} />
          <NativeSelect label="Trust boundary" value={boundaryId} onChange={(e) => setBoundaryId(e.currentTarget.value)} data={[{ value: "", label: "None" }, ...boundaries.map((b) => ({ value: b.id, label: b.name }))]} />
          <NativeSelect label="Data it handles" value={classification} onChange={(e) => setClassification(e.currentTarget.value as Component["classification"])} data={CLASSES} />
          <Group justify="flex-end"><Button variant="default" onClick={onClose}>Cancel</Button><Button type="submit" disabled={name.trim() === ""}>Add</Button></Group>
        </Stack>
      </form>
    </Modal>
  );
}

function AddBoundaryModal({ opened, onClose, onAdd }: { opened: boolean; onClose: () => void; onAdd: (name: string) => string | null }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  function submit(e: FormEvent) {
    e.preventDefault();
    const problem = onAdd(name);
    if (problem) return setError(problem);
    setName(""); setError(null);
    onClose();
  }
  return (
    <Modal opened={opened} onClose={onClose} title="Add trust boundary">
      <form onSubmit={submit} noValidate>
        <Stack>
          {error && <Alert color="red" role="alert">{error}</Alert>}
          <TextInput label="Name" description="For example Internet, DMZ or Internal network" value={name} onChange={(e) => setName(e.currentTarget.value)} data-autofocus required maxLength={140} />
          <Group justify="flex-end"><Button variant="default" onClick={onClose}>Cancel</Button><Button type="submit" disabled={name.trim() === ""}>Add</Button></Group>
        </Stack>
      </form>
    </Modal>
  );
}

/** A text field that applies its value when the user finishes (blur or Enter), not on every keystroke. */
function NameField({ label, value, disabled, onCommit }: { label: string; value: string; disabled: boolean; onCommit: (v: string) => string | null }) {
  const [text, setText] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const [seen, setSeen] = useState(value);
  if (seen !== value) { setSeen(value); setText(value); setError(null); }
  const commit = () => {
    if (text === value) return;
    const problem = onCommit(text);
    if (problem) { setError(problem); } else { setError(null); }
  };
  return (
    <TextInput
      label={label} value={text} disabled={disabled} error={error} maxLength={140}
      onChange={(e) => setText(e.currentTarget.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } }}
    />
  );
}

export function Diagram() {
  const { draft, editable, edit } = useEditor();
  const dark = useComputedColorScheme("light") === "dark";
  const [selected, setSelected] = useState<Selection | null>(null);
  const [adding, setAdding] = useState<"component" | "boundary" | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  /** Runs a change and returns the reason it was refused (or null). The caller decides where to show it. */
  const attempt = (change: Parameters<typeof edit>[0]): string | null => {
    try {
      edit(change);
      return null;
    } catch (err) {
      return message(err);
    }
  };
  /** Like attempt, but shows a refusal in the banner at the top of the page. */
  const run = (change: Parameters<typeof edit>[0]): string | null => {
    const refused = attempt(change);
    setProblem(refused);
    return refused;
  };

  const component = selected?.kind === "component" ? draft.components.find((c) => c.id === selected.id) : undefined;
  const boundary = selected?.kind === "boundary" ? draft.boundaries.find((b) => b.id === selected.id) : undefined;
  const canEdit = editable.canEdit;
  const patch = (p: ComponentPatch): string | null => (component ? run((m) => updateComponent(m, component.id, p)) : null);
  const patchInline = (p: ComponentPatch): string | null => (component ? attempt((m) => updateComponent(m, component.id, p)) : null);

  function add(input: Parameters<typeof addComponent>[1]): string | null {
    let newId = "";
    const err = attempt((m) => { const r = addComponent(m, input); newId = r.id; return r.model; });
    if (!err) setSelected({ kind: "component", id: newId });
    return err;
  }
  function addB(name: string): string | null {
    let newId = "";
    const err = attempt((m) => { const r = addBoundary(m, name); newId = r.id; return r.model; });
    if (!err) setSelected({ kind: "boundary", id: newId });
    return err;
  }
  function remove() {
    if (!selected) return;
    run((m) => (selected.kind === "component" ? removeComponent(m, selected.id) : removeBoundary(m, selected.id)));
    setSelected(null);
    setDeleting(false);
  }

  return (
    <Stack>
      {!canEdit && <Alert color="gray" role="status">{editable.reason} You can still look around.</Alert>}
      {problem && <Alert color="red" role="alert" withCloseButton onClose={() => setProblem(null)}>{problem}</Alert>}

      <Group justify="space-between" wrap="wrap">
        <Group gap="xs">
          <Button size="xs" disabled={!canEdit} onClick={() => setAdding("component")}>Add component</Button>
          <Button size="xs" variant="default" disabled={!canEdit} onClick={() => setAdding("boundary")}>Add trust boundary</Button>
          <Button size="xs" variant="subtle" color="red" disabled={!canEdit || !selected || selected.kind === "flow"} onClick={() => setDeleting(true)}>Delete selected</Button>
        </Group>
        <Group gap="xs">
          <Badge variant="dot" color="green">Encrypted flow</Badge>
          <Badge variant="dot" color="red">Unencrypted flow</Badge>
          <Badge variant="dot" color="yellow">Trust boundary</Badge>
        </Group>
      </Group>

      <SimpleGrid cols={{ base: 1, md: 4 }} spacing="md">
        <div style={{ gridColumn: "span 3", minWidth: 0 }}>
          <DiagramCanvas model={draft} selected={selected} onSelect={setSelected} dark={dark} />
          {draft.components.length === 0 && <Text size="sm" c="dimmed" mt="xs">The diagram is empty. {canEdit ? "Start with a trust boundary, then add components." : ""}</Text>}
        </div>
        <Paper p="md" aria-label="Properties">
          <Title order={5} mb="xs">Properties</Title>
          {!component && !boundary && <Text size="sm" c="dimmed">Select a component or a trust boundary.</Text>}
          {component && (
            <Stack gap="xs">
              <NameField label="Name" value={component.name} disabled={!canEdit} onCommit={(v) => patchInline({ name: v })} />
              <NativeSelect label="Type" value={component.type} disabled={!canEdit} onChange={(e) => patch({ type: e.currentTarget.value as Component["type"] })} data={TYPES} />
              <NativeSelect label="Trust boundary" value={component.boundaryId ?? ""} disabled={!canEdit} onChange={(e) => patch({ boundaryId: e.currentTarget.value || null })} data={[{ value: "", label: "None" }, ...draft.boundaries.map((b) => ({ value: b.id, label: b.name }))]} />
              <NativeSelect label="Data it handles" value={component.classification} disabled={!canEdit} onChange={(e) => patch({ classification: e.currentTarget.value as Component["classification"] })} data={CLASSES} />
              <Text size="xs" c="dimmed">Id: <code>{component.id}</code>. {flowsOf(draft, component.id)} data flow(s) connected.</Text>
            </Stack>
          )}
          {boundary && (
            <Stack gap="xs">
              <NameField label="Name" value={boundary.name} disabled={!canEdit} onCommit={(v) => attempt((m) => renameBoundary(m, boundary.id, v))} />
              <Text size="xs" c="dimmed">{componentsIn(draft, boundary.id)} component(s) inside.</Text>
            </Stack>
          )}
        </Paper>
      </SimpleGrid>

      <AddComponentModal opened={adding === "component"} onClose={() => setAdding(null)} onAdd={add} boundaries={draft.boundaries} />
      <AddBoundaryModal opened={adding === "boundary"} onClose={() => setAdding(null)} onAdd={addB} />
      <Modal opened={deleting && !!selected} onClose={() => setDeleting(false)} title="Delete from the diagram?">
        <Stack>
          <Text size="sm">
            {component && <>Delete <b>{component.name}</b>{flowsOf(draft, component.id) > 0 ? ` and the ${flowsOf(draft, component.id)} data flow(s) connected to it` : ""}?</>}
            {boundary && <>Delete the trust boundary <b>{boundary.name}</b>? Its {componentsIn(draft, boundary.id)} component(s) stay, but will no longer be inside any boundary.</>}
          </Text>
          <Text size="xs" c="dimmed">Nothing is saved until you save the draft, and you can undo this.</Text>
          <Group justify="flex-end"><Button variant="default" onClick={() => setDeleting(false)}>Cancel</Button><Button color="red" onClick={remove}>Delete</Button></Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
