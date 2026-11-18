import { Alert, Button, Group, Text } from "@mantine/core";
import { useEditor } from "../pages/editorContext";

/** Undo, redo, discard and save for the draft, shared by every tab that edits the model. */
export function EditorBar() {
  const { editable, dirty, undo, redo, canUndo, canRedo, save, saving, discard } = useEditor();
  const canEdit = editable.canEdit;
  return (
    <Group gap="xs">
      <Button size="xs" variant="default" disabled={!canEdit || !canUndo} onClick={undo} title="Undo (Ctrl+Z)">Undo</Button>
      <Button size="xs" variant="default" disabled={!canEdit || !canRedo} onClick={redo} title="Redo (Ctrl+Shift+Z)">Redo</Button>
      <Button size="xs" variant="default" disabled={!canEdit || !dirty || saving} onClick={discard}>Discard changes</Button>
      <Button size="xs" disabled={!canEdit || !dirty} loading={saving} onClick={() => void save()} title="Save (Ctrl+S)">Save</Button>
      <Text size="xs" c="dimmed" aria-live="polite">{dirty ? "Unsaved changes" : "All changes saved"}</Text>
    </Group>
  );
}

/** Banners for a failed save and for unsaved work found from an earlier visit. */
export function EditorNotices() {
  const { editable, saveError, recovered, restoreRecovered, dismissRecovered } = useEditor();
  return (
    <>
      {recovered && editable.canEdit && (
        <Alert color="yellow" role="status" title="Unsaved work found">
          <Group justify="space-between" wrap="wrap">
            <Text size="sm">This browser has changes from an earlier visit that were never saved.</Text>
            <Group gap="xs"><Button size="xs" onClick={restoreRecovered}>Restore them</Button><Button size="xs" variant="default" onClick={dismissRecovered}>Throw them away</Button></Group>
          </Group>
        </Alert>
      )}
      {saveError && <Alert color="red" role="alert" title="Could not save">{saveError}</Alert>}
    </>
  );
}
