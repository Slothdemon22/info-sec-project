import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ArchitectureModel } from "@policytwin/shared";
import { useAuth } from "../auth";
import { editability, type Editability } from "../lib/editor";
import { useModelPage } from "./modelContext";

/**
 * The model being edited, shared by every tab of a model page. `draft` is what is on screen;
 * `saved` is what the server has. They differ while there are unsaved changes.
 */
export interface EditorState {
  draft: ArchitectureModel;
  saved: ArchitectureModel;
  dirty: boolean;
  editable: Editability;
  /** Applies a change. Throws (for example an EditorError) if the change is not allowed, leaving the draft alone. */
  edit: (change: (m: ArchitectureModel) => ArchitectureModel) => void;
  /** Throws away unsaved changes. */
  discard: () => void;
}

const EditorContext = createContext<EditorState | null>(null);

export function EditorProvider({ children }: { children: ReactNode }) {
  const { model } = useModelPage();
  const { user, has } = useAuth();
  const [draft, setDraft] = useState<ArchitectureModel>(model.body);
  const draftRef = useRef(draft);
  const saved = model.body;
  const dirty = draft !== saved && JSON.stringify(draft) !== JSON.stringify(saved);

  // Start again from the server's copy when a different model or version is opened.
  useEffect(() => {
    draftRef.current = model.body;
    setDraft(model.body);
  }, [model.id, model.latestVersion]);

  const editable = useMemo(() => editability(user, has("model:write"), model), [user, has, model]);

  const edit = useCallback((change: (m: ArchitectureModel) => ArchitectureModel) => {
    if (!editable.canEdit) throw new Error(editable.reason);
    const next = change(draftRef.current); // may throw: nothing changes then
    draftRef.current = next;
    setDraft(next);
  }, [editable]);

  const discard = useCallback(() => {
    draftRef.current = saved;
    setDraft(saved);
  }, [saved]);

  const value = useMemo<EditorState>(() => ({ draft, saved, dirty, editable, edit, discard }), [draft, saved, dirty, editable, edit, discard]);
  return <EditorContext.Provider value={value}>{children}</EditorContext.Provider>;
}

export function useEditor(): EditorState {
  const ctx = useContext(EditorContext);
  if (!ctx) throw new Error("useEditor must be used inside a model page");
  return ctx;
}
