// @vitest-environment jsdom
import "./setup";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { ArchitectureModelSchema } from "@policytwin/shared";
import { ApiRequestError } from "../src/api/client";
import { EditorProvider, useEditor } from "../src/pages/editorContext";
import { ModelContext } from "../src/pages/modelContext";
import { addBoundary, removeBoundary } from "../src/lib/editor";
import { writeStoredDraft } from "../src/lib/draftStore";
import { detail, renderWithApp } from "./utils";
import good from "../../../fixtures/good-architecture.json";

function Probe() {
  const e = useEditor();
  return (
    <div>
      <p data-testid="state">{`${e.draft.boundaries.length}b ${e.dirty ? "dirty" : "clean"} undo:${e.canUndo} redo:${e.canRedo} saving:${e.saving}`}</p>
      <p data-testid="can">{String(e.editable.canEdit)}</p>
      <p data-testid="error">{e.saveError ?? ""}</p>
      <p data-testid="recovered">{e.recovered ? `${e.recovered.boundaries.length}b` : "none"}</p>
      <button onClick={() => e.edit((m) => addBoundary(m, "Extra").model)}>add</button>
      <button onClick={() => e.edit((m) => removeBoundary(m, "dmz"))}>remove</button>
      <button onClick={() => e.edit((m) => m)}>noop</button>
      <button onClick={e.undo}>undo</button>
      <button onClick={e.redo}>redo</button>
      <button onClick={() => void e.save()}>save</button>
      <button onClick={e.discard}>discard</button>
      <button onClick={e.restoreRecovered}>restore</button>
      <button onClick={e.dismissRecovered}>dismiss</button>
    </div>
  );
}

const body = ArchitectureModelSchema.parse(good);
const KEY = "policytwin:draft:model-1:1";

function setup(options: { saveBody?: ReturnType<typeof vi.fn>; status?: string } = {}) {
  const reload = vi.fn();
  const saveBody = options.saveBody ?? vi.fn().mockResolvedValue({});
  const model = detail({ id: "model-1", owner: "analyst-user", latestStatus: options.status ?? "draft", latestVersion: 1, body });
  const utils = renderWithApp(
    <ModelContext.Provider value={{ model, reload }}><EditorProvider><Probe /></EditorProvider></ModelContext.Provider>,
    { api: { models: { saveBody } } },
  );
  return { ...utils, reload, saveBody };
}
const ready = () => waitFor(() => expect(screen.getByTestId("can").textContent).toBe("true"));
const state = () => screen.getByTestId("state").textContent;
const click = (name: string) => act(() => { fireEvent.click(screen.getByRole("button", { name })); });

describe("undo and redo", () => {
  beforeEach(() => localStorage.clear());

  it("steps back and forward through edits", async () => {
    setup();
    await ready();
    await waitFor(() => expect(state()).toBe("3b clean undo:false redo:false saving:false"));
    click("add");
    click("remove");
    expect(state()).toBe("3b dirty undo:true redo:false saving:false"); // 3 + 1 - 1
    click("undo");
    expect(state()).toBe("4b dirty undo:true redo:true saving:false");
    click("undo");
    expect(state()).toBe("3b clean undo:false redo:true saving:false");
    click("redo");
    click("redo");
    expect(state()).toBe("3b dirty undo:true redo:false saving:false");
  });

  it("drops the redo history when a new edit is made", async () => {
    setup();
    await ready();
    click("add");
    click("undo");
    expect(state()).toContain("redo:true");
    click("remove");
    expect(state()).toContain("redo:false");
  });

  it("ignores undo or redo with nothing to do, and edits that change nothing", async () => {
    setup();
    await ready();
    click("undo"); click("redo"); click("noop");
    expect(state()).toBe("3b clean undo:false redo:false saving:false");
  });

  it("forgets its history when changes are discarded", async () => {
    setup();
    await ready();
    click("add");
    click("discard");
    expect(state()).toBe("3b clean undo:false redo:false saving:false");
  });
});

describe("saving", () => {
  beforeEach(() => localStorage.clear());

  it("sends the draft, reloads the model and removes the backup", async () => {
    const { saveBody, reload } = setup();
    await ready();
    click("add");
    await waitFor(() => expect(localStorage.getItem(KEY)).not.toBeNull(), { timeout: 3000 });
    click("save");
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(saveBody).toHaveBeenCalledWith("model-1", expect.objectContaining({ boundaries: expect.arrayContaining([expect.objectContaining({ name: "Extra" })]) }));
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("shows the server's reason and keeps the draft when saving fails", async () => {
    const saveBody = vi.fn().mockRejectedValue(new ApiRequestError("CONFLICT", 409));
    const { reload } = setup({ saveBody });
    await ready();
    click("add");
    click("save");
    await waitFor(() => expect(screen.getByTestId("error").textContent).not.toBe(""));
    expect(reload).not.toHaveBeenCalled();
    expect(state()).toContain("dirty");
    expect(state()).toContain("saving:false");
  });

  it("does not send anything for a version nobody may change", async () => {
    const { saveBody } = setup({ status: "approved" });
    await waitFor(() => expect(screen.getByTestId("state")).toBeTruthy());
    click("save");
    expect(saveBody).not.toHaveBeenCalled();
  });
});

describe("backup of unsaved work", () => {
  beforeEach(() => localStorage.clear());

  it("offers an earlier unsaved copy, which can be restored", async () => {
    writeStoredDraft("model-1:1", removeBoundary(body, "dmz"));
    setup();
    await ready();
    await waitFor(() => expect(screen.getByTestId("recovered").textContent).toBe("2b"));
    click("restore");
    expect(state()).toBe("2b dirty undo:true redo:false saving:false");
    expect(screen.getByTestId("recovered").textContent).toBe("none");
    click("undo");
    expect(state()).toContain("3b clean");
  });

  it("lets the person throw the old copy away", async () => {
    writeStoredDraft("model-1:1", removeBoundary(body, "dmz"));
    setup();
    await ready();
    await waitFor(() => expect(screen.getByTestId("recovered").textContent).toBe("2b"));
    click("dismiss");
    expect(screen.getByTestId("recovered").textContent).toBe("none");
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("ignores a backup that matches what the server already has", async () => {
    writeStoredDraft("model-1:1", body);
    setup();
    await ready();
    await waitFor(() => expect(localStorage.getItem(KEY)).toBeNull());
    expect(screen.getByTestId("recovered").textContent).toBe("none");
  });

  it("writes a backup shortly after an edit, and removes it when the work is undone", async () => {
    setup();
    await ready();
    click("add");
    await waitFor(() => expect(localStorage.getItem(KEY)).not.toBeNull(), { timeout: 3000 });
    click("undo");
    await waitFor(() => expect(localStorage.getItem(KEY)).toBeNull());
  });
});
