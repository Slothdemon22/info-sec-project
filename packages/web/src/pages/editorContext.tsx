import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ArchitectureModel } from "@policytwin/shared";
import { useApi } from "../api/context";
import { friendlyMessage } from "../api/client";
import { useAuth } from "../auth";
import { editability, type Editability } from "../lib/editor";
import { clearStoredDraft, readStoredDraft, writeStoredDraft } from "../lib/draftStore";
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
  /** Throws away unsaved changes (and the browser's backup copy). */
  discard: () => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  /** Sends the draft to the server. Resolves true when it was saved. */
  save: () => Promise<boolean>;
  saving: boolean;
  saveError: string | null;
  /** An unsaved copy found in this browser from an earlier visit, if any. */
  recovered: ArchitectureModel | null;
  restoreRecovered: () => void;
  dismissRecovered: () => void;
}

const EditorContext = createContext<EditorState | null>(null);

export const HISTORY_LIMIT = 100;
export const AUTOSAVE_DELAY_MS = 800;

const same = (a: ArchitectureModel, b: ArchitectureModel) => a === b || JSON.stringify(a) === JSON.stringify(b);

export function EditorProvider({ children }: { children: ReactNode }) {
  const { model, reload } = useModelPage();
  const { api } = useApi();
  const { user, has } = useAuth();
  const [draft, setDraft] = useState<ArchitectureModel>(model.body);
  const draftRef = useRef(draft);
  const histRef = useRef<{ past: ArchitectureModel[]; future: ArchitectureModel[] }>({ past: [], future: [] });
  const [hist, setHistState] = useState(histRef.current);
  const setHist = useCallback((next: { past: ArchitectureModel[]; future: ArchitectureModel[] }) => {
    histRef.current = next;
    setHistState(next);
  }, []);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [recovered, setRecovered] = useState<ArchitectureModel | null>(null);
  const saved = model.body;
  const dirty = !same(draft, saved);
  const storageKey = `${model.id}:${model.latestVersion}`;

  const put = useCallback((next: ArchitectureModel) => {
    draftRef.current = next;
    setDraft(next);
  }, []);

  // Start again from the server's copy when a different model or version is opened, and look for
  // a backup of unsaved work from an earlier visit.
  useEffect(() => {
    put(model.body);
    setHist({ past: [], future: [] });
    setSaveError(null);
    const backup = readStoredDraft(storageKey);
    setRecovered(backup && !same(backup, model.body) ? backup : null);
    if (backup && same(backup, model.body)) clearStoredDraft(storageKey);
  }, [model.id, model.latestVersion]);

  const editable = useMemo(() => editability(user, has("model:write"), model), [user, has, model]);

  // Keep a backup of unsaved work in this browser, so a closed tab or a crash does not lose it.
  useEffect(() => {
    if (!editable.canEdit || recovered) return;
    if (!dirty) {
      clearStoredDraft(storageKey);
      return;
    }
    const timer = setTimeout(() => writeStoredDraft(storageKey, draft), AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [draft, dirty, editable.canEdit, storageKey, recovered]);

  // Warn before the page is closed with unsaved changes.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const edit = useCallback((change: (m: ArchitectureModel) => ArchitectureModel) => {
    if (!editable.canEdit) throw new Error(editable.reason);
    const before = draftRef.current;
    const next = change(before); // may throw: nothing changes then
    if (same(before, next)) return;
    setHist({ past: [...histRef.current.past.slice(-(HISTORY_LIMIT - 1)), before], future: [] });
    put(next);
  }, [editable, put, setHist]);

  const undo = useCallback(() => {
    const { past, future } = histRef.current;
    const previous = past.at(-1);
    if (!previous) return;
    setHist({ past: past.slice(0, -1), future: [draftRef.current, ...future] });
    put(previous);
  }, [put, setHist]);

  const redo = useCallback(() => {
    const { past, future } = histRef.current;
    const next = future[0];
    if (!next) return;
    setHist({ past: [...past, draftRef.current], future: future.slice(1) });
    put(next);
  }, [put, setHist]);

  const discard = useCallback(() => {
    clearStoredDraft(storageKey);
    setHist({ past: [], future: [] });
    setSaveError(null);
    put(saved);
  }, [saved, storageKey, put, setHist]);

  const save = useCallback(async (): Promise<boolean> => {
    if (!editable.canEdit) return false;
    setSaving(true);
    setSaveError(null);
    try {
      await api.models.saveBody(model.id, draftRef.current);
      clearStoredDraft(storageKey);
      reload();
      return true;
    } catch (err) {
      setSaveError(friendlyMessage(err));
      return false;
    } finally {
      setSaving(false);
    }
  }, [api, editable.canEdit, model.id, reload, storageKey]);

  const restoreRecovered = useCallback(() => {
    if (!recovered) return;
    setHist({ past: [...histRef.current.past, draftRef.current], future: [] });
    put(recovered);
    setRecovered(null);
  }, [recovered, put, setHist]);

  const dismissRecovered = useCallback(() => {
    clearStoredDraft(storageKey);
    setRecovered(null);
  }, [storageKey]);

  const value = useMemo<EditorState>(
    () => ({
      draft, saved, dirty, editable, edit, discard, undo, redo, canUndo: hist.past.length > 0, canRedo: hist.future.length > 0,
      save, saving, saveError, recovered, restoreRecovered, dismissRecovered,
    }),
    [draft, saved, dirty, editable, edit, discard, undo, redo, hist, save, saving, saveError, recovered, restoreRecovered, dismissRecovered],
  );
  return <EditorContext.Provider value={value}>{children}</EditorContext.Provider>;
}

export function useEditor(): EditorState {
  const ctx = useContext(EditorContext);
  if (!ctx) throw new Error("useEditor must be used inside a model page");
  return ctx;
}
