import { useEffect, useState, type FormEvent } from "react";
import { Alert, Badge, Button, Group, Modal, NativeSelect, Paper, SimpleGrid, Stack, Switch, Text, TextInput, Title } from "@mantine/core";
import { useComputedColorScheme } from "@mantine/core";
import type { Component, DataFlow } from "@policytwin/shared";
import { DiagramCanvas, type Selection } from "../components/DiagramCanvas";
import {
  EditorError, addBoundary, addComponent, addFlow, componentsIn, flowFieldErrors, flowsOf, removeBoundary, removeComponent, removeFlow,
  renameBoundary, updateComponent, updateFlow, type ComponentPatch, type FlowPatch,
} from "../lib/editor";
import { useEditor } from "./editorContext";

const TYPES: Array<{ value: Component["type"]; label: string }> = [
  { value: "external", label: "External party" },
  { value: "process", label: "Process" },
  { value: "datastore", label: "Datastore" },
];
const CLASSES: Component["classification"][] = ["public", "internal", "confidential", "restricted"];

const message = (err: unknown) => (err instanceof EditorError || err instanceof Error ? err.message : "That change could not be made.");

type Comp = { id: string; name: string };
const endOptions = (components: Comp[], placeholder: string) => [{ value: "", label: placeholder }, ...components.map((c) => ({ value: c.id, label: c.name }))];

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

interface FlowForm { from: string; to: string; label: string; protocol: string; encrypted: boolean; authenticated: boolean; classification: DataFlow["classification"] }
const BLANK_FLOW: FlowForm = { from: "", to: "", label: "", protocol: "", encrypted: false, authenticated: false, classification: "internal" };

function AddFlowModal({ opened, onClose, onAdd, components }: { opened: boolean; onClose: () => void; onAdd: (f: FlowForm) => string | null; components: Comp[] }) {
  const [form, setForm] = useState<FlowForm>(BLANK_FLOW);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof FlowForm>(k: K, v: FlowForm[K]) => setForm((f) => ({ ...f, [k]: v }));
  const { draft } = useEditor();

  function submit(e: FormEvent) {
    e.preventDefault();
    const fieldProblems = flowFieldErrors(draft, form);
    setErrors(fieldProblems);
    if (Object.keys(fieldProblems).length > 0) return;
    const problem = onAdd(form);
    if (problem) return setError(problem);
    setForm(BLANK_FLOW); setErrors({}); setError(null);
    onClose();
  }
  return (
    <Modal opened={opened} onClose={onClose} title="Add data flow">
      <form onSubmit={submit} noValidate>
        <Stack>
          {error && <Alert color="red" role="alert">{error}</Alert>}
          <NativeSelect label="From" value={form.from} onChange={(e) => set("from", e.currentTarget.value)} data={endOptions(components, "Choose…")} error={errors.from} />
          <NativeSelect label="To" value={form.to} onChange={(e) => set("to", e.currentTarget.value)} data={endOptions(components, "Choose…")} error={errors.to} />
          <TextInput label="Label" description="Optional, for example Login requests" value={form.label} onChange={(e) => set("label", e.currentTarget.value)} error={errors.label} maxLength={140} />
          <TextInput label="Protocol" description="For example https, tls or mqtt" value={form.protocol} onChange={(e) => set("protocol", e.currentTarget.value)} error={errors.protocol} maxLength={40} />
          <NativeSelect label="Data it carries" value={form.classification} onChange={(e) => set("classification", e.currentTarget.value as DataFlow["classification"])} data={CLASSES} />
          <Switch label="Encrypted in transit" checked={form.encrypted} onChange={(e) => set("encrypted", e.currentTarget.checked)} />
          <Switch label="Both ends are authenticated" checked={form.authenticated} onChange={(e) => set("authenticated", e.currentTarget.checked)} />
          <Group justify="flex-end"><Button variant="default" onClick={onClose}>Cancel</Button><Button type="submit">Add flow</Button></Group>
        </Stack>
      </form>
    </Modal>
  );
}

/** A text field that applies its value when the user finishes (blur or Enter), not on every keystroke. */
function CommitField({ label, value, disabled, onCommit }: { label: string; value: string; disabled: boolean; onCommit: (v: string) => string | null }) {
  const [text, setText] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const [seen, setSeen] = useState(value);
  if (seen !== value) { setSeen(value); setText(value); setError(null); }
  const commit = () => {
    if (text === value) return;
    setError(onCommit(text));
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
  const { draft, editable, edit, dirty, undo, redo, canUndo, canRedo, save, saving, saveError, discard, recovered, restoreRecovered, dismissRecovered } = useEditor();
  const dark = useComputedColorScheme("light") === "dark";
  const [selected, setSelected] = useState<Selection | null>(null);
  const [adding, setAdding] = useState<"component" | "boundary" | "flow" | null>(null);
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

  // Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z or Ctrl+Y, and Ctrl/Cmd+S. Text fields keep their own undo.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || !editable.canEdit) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      const key = e.key.toLowerCase();
      if (key === "s") { e.preventDefault(); if (dirty) void save(); }
      else if (!typing && key === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (!typing && key === "y") { e.preventDefault(); redo(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editable.canEdit, dirty, save, undo, redo]);

  const component = selected?.kind === "component" ? draft.components.find((c) => c.id === selected.id) : undefined;
  const boundary = selected?.kind === "boundary" ? draft.boundaries.find((b) => b.id === selected.id) : undefined;
  const flow = selected?.kind === "flow" ? draft.flows.find((f) => f.id === selected.id) : undefined;
  const canEdit = editable.canEdit;
  const patch = (p: ComponentPatch): string | null => (component ? run((m) => updateComponent(m, component.id, p)) : null);
  const patchInline = (p: ComponentPatch): string | null => (component ? attempt((m) => updateComponent(m, component.id, p)) : null);
  const patchFlow = (p: FlowPatch): string | null => (flow ? run((m) => updateFlow(m, flow.id, p)) : null);
  const patchFlowInline = (p: FlowPatch): string | null => (flow ? attempt((m) => updateFlow(m, flow.id, p)) : null);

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
  function addF(input: FlowForm): string | null {
    let newId = "";
    const err = attempt((m) => { const r = addFlow(m, input); newId = r.id; return r.model; });
    if (!err) setSelected({ kind: "flow", id: newId });
    return err;
  }
  function remove() {
    if (!selected) return;
    run((m) => (selected.kind === "component" ? removeComponent(m, selected.id) : selected.kind === "flow" ? removeFlow(m, selected.id) : removeBoundary(m, selected.id)));
    setSelected(null);
    setDeleting(false);
  }

  const ends = draft.components.map((c) => ({ id: c.id, name: c.name }));
  const endName = (id: string) => draft.components.find((c) => c.id === id)?.name ?? id;

  return (
    <Stack>
      {!canEdit && <Alert color="gray" role="status">{editable.reason} You can still look around.</Alert>}
      {recovered && canEdit && (
        <Alert color="yellow" role="status" title="Unsaved work found">
          <Group justify="space-between" wrap="wrap">
            <Text size="sm">This browser has changes from an earlier visit that were never saved.</Text>
            <Group gap="xs"><Button size="xs" onClick={restoreRecovered}>Restore them</Button><Button size="xs" variant="default" onClick={dismissRecovered}>Throw them away</Button></Group>
          </Group>
        </Alert>
      )}
      {saveError && <Alert color="red" role="alert" title="Could not save">{saveError}</Alert>}
      {problem && <Alert color="red" role="alert" withCloseButton onClose={() => setProblem(null)}>{problem}</Alert>}

      <Group justify="space-between" wrap="wrap">
        <Group gap="xs">
          <Button size="xs" disabled={!canEdit} onClick={() => setAdding("component")}>Add component</Button>
          <Button size="xs" variant="default" disabled={!canEdit} onClick={() => setAdding("boundary")}>Add trust boundary</Button>
          <Button size="xs" variant="default" disabled={!canEdit || draft.components.length < 2} onClick={() => setAdding("flow")} title={draft.components.length < 2 ? "Add at least two components first" : undefined}>Add data flow</Button>
          <Button size="xs" variant="subtle" color="red" disabled={!canEdit || !selected} onClick={() => setDeleting(true)}>Delete selected</Button>
        </Group>
        <Group gap="xs">
          <Button size="xs" variant="default" disabled={!canEdit || !canUndo} onClick={undo} title="Undo (Ctrl+Z)">Undo</Button>
          <Button size="xs" variant="default" disabled={!canEdit || !canRedo} onClick={redo} title="Redo (Ctrl+Shift+Z)">Redo</Button>
          <Button size="xs" variant="default" disabled={!canEdit || !dirty || saving} onClick={discard}>Discard changes</Button>
          <Button size="xs" disabled={!canEdit || !dirty} loading={saving} onClick={() => void save()} title="Save (Ctrl+S)">Save</Button>
          <Text size="xs" c="dimmed" aria-live="polite">{dirty ? "Unsaved changes" : "All changes saved"}</Text>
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
          {!component && !boundary && !flow && <Text size="sm" c="dimmed">Select a component, a data flow or a trust boundary.</Text>}
          {component && (
            <Stack gap="xs">
              <CommitField label="Name" value={component.name} disabled={!canEdit} onCommit={(v) => patchInline({ name: v })} />
              <NativeSelect label="Type" value={component.type} disabled={!canEdit} onChange={(e) => patch({ type: e.currentTarget.value as Component["type"] })} data={TYPES} />
              <NativeSelect label="Trust boundary" value={component.boundaryId ?? ""} disabled={!canEdit} onChange={(e) => patch({ boundaryId: e.currentTarget.value || null })} data={[{ value: "", label: "None" }, ...draft.boundaries.map((b) => ({ value: b.id, label: b.name }))]} />
              <NativeSelect label="Data it handles" value={component.classification} disabled={!canEdit} onChange={(e) => patch({ classification: e.currentTarget.value as Component["classification"] })} data={CLASSES} />
              <Text size="xs" c="dimmed">Id: <code>{component.id}</code>. {flowsOf(draft, component.id)} data flow(s) connected.</Text>
            </Stack>
          )}
          {boundary && (
            <Stack gap="xs">
              <CommitField label="Name" value={boundary.name} disabled={!canEdit} onCommit={(v) => attempt((m) => renameBoundary(m, boundary.id, v))} />
              <Text size="xs" c="dimmed">{componentsIn(draft, boundary.id)} component(s) inside.</Text>
            </Stack>
          )}
          {flow && (
            <Stack gap="xs">
              <NativeSelect label="From" value={flow.from} disabled={!canEdit} onChange={(e) => patchFlow({ from: e.currentTarget.value })} data={endOptions(ends, "Choose…")} />
              <NativeSelect label="To" value={flow.to} disabled={!canEdit} onChange={(e) => patchFlow({ to: e.currentTarget.value })} data={endOptions(ends, "Choose…")} />
              <CommitField label="Label" value={flow.label ?? ""} disabled={!canEdit} onCommit={(v) => patchFlowInline({ label: v })} />
              <CommitField label="Protocol" value={flow.protocol} disabled={!canEdit} onCommit={(v) => patchFlowInline({ protocol: v })} />
              <NativeSelect label="Data it carries" value={flow.classification} disabled={!canEdit} onChange={(e) => patchFlow({ classification: e.currentTarget.value as DataFlow["classification"] })} data={CLASSES} />
              <Switch label="Encrypted in transit" checked={flow.encrypted} disabled={!canEdit} onChange={(e) => patchFlow({ encrypted: e.currentTarget.checked })} />
              <Switch label="Both ends are authenticated" checked={flow.authenticated} disabled={!canEdit} onChange={(e) => patchFlow({ authenticated: e.currentTarget.checked })} />
              <Text size="xs" c="dimmed">Id: <code>{flow.id}</code>. {endName(flow.from)} → {endName(flow.to)}.</Text>
            </Stack>
          )}
        </Paper>
      </SimpleGrid>

      <AddComponentModal opened={adding === "component"} onClose={() => setAdding(null)} onAdd={add} boundaries={draft.boundaries} />
      <AddBoundaryModal opened={adding === "boundary"} onClose={() => setAdding(null)} onAdd={addB} />
      <AddFlowModal opened={adding === "flow"} onClose={() => setAdding(null)} onAdd={addF} components={ends} />
      <Modal opened={deleting && !!selected} onClose={() => setDeleting(false)} title="Delete from the diagram?">
        <Stack>
          <Text size="sm">
            {component && <>Delete <b>{component.name}</b>{flowsOf(draft, component.id) > 0 ? ` and the ${flowsOf(draft, component.id)} data flow(s) connected to it` : ""}?</>}
            {boundary && <>Delete the trust boundary <b>{boundary.name}</b>? Its {componentsIn(draft, boundary.id)} component(s) stay, but will no longer be inside any boundary.</>}
            {flow && <>Delete the data flow from <b>{endName(flow.from)}</b> to <b>{endName(flow.to)}</b>?</>}
          </Text>
          <Text size="xs" c="dimmed">Nothing is saved until you save the draft, and you can undo this.</Text>
          <Group justify="flex-end"><Button variant="default" onClick={() => setDeleting(false)}>Cancel</Button><Button color="red" onClick={remove}>Delete</Button></Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
