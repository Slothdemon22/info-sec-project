// @vitest-environment jsdom
import "./setup";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { ArchitectureModelSchema } from "@policytwin/shared";
import { canvasId, parseCanvasId, desiredElements } from "../src/components/DiagramCanvas";
import { Diagram } from "../src/pages/Diagram";
import { EditorProvider, useEditor } from "../src/pages/editorContext";
import { ModelContext } from "../src/pages/modelContext";
import { detail, renderWithApp } from "./utils";
import good from "../../../fixtures/good-architecture.json";

// The real canvas needs a browser. This stand-in lists the elements as buttons, which is enough to select them.
vi.mock("../src/components/DiagramCanvas", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/components/DiagramCanvas")>();
  return {
    ...original,
    DiagramCanvas: ({ model, onSelect }: { model: { components: Array<{ id: string; name: string }>; boundaries: Array<{ id: string; name: string }>; flows: Array<{ id: string }> }; onSelect: (s: { kind: "component" | "boundary" | "flow"; id: string } | null) => void }) => (
      <div>
        {model.components.map((c) => <button key={c.id} onClick={() => onSelect({ kind: "component", id: c.id })}>pick {c.name}</button>)}
        {model.boundaries.map((b) => <button key={b.id} onClick={() => onSelect({ kind: "boundary", id: b.id })}>pick boundary {b.name}</button>)}
        {model.flows.map((f) => <button key={f.id} onClick={() => onSelect({ kind: "flow", id: f.id })}>pick flow {f.id}</button>)}
        <button onClick={() => onSelect(null)}>pick nothing</button>
      </div>
    ),
  };
});

function DraftProbe() {
  const { draft, dirty } = useEditor();
  return <p data-testid="draft">{`${draft.components.length}c ${draft.boundaries.length}b ${draft.flows.length}f ${dirty ? "dirty" : "clean"}`}</p>;
}

function setup(options: { role?: "admin" | "analyst" | "viewer"; owner?: string; status?: string; body?: unknown } = {}) {
  const model = detail({ owner: options.owner ?? "analyst-user", latestStatus: options.status ?? "draft", body: ArchitectureModelSchema.parse(options.body ?? good) });
  return renderWithApp(
    <ModelContext.Provider value={{ model, reload: () => undefined }}>
      <EditorProvider><Diagram /><DraftProbe /></EditorProvider>
    </ModelContext.Provider>,
    { role: options.role },
  );
}
const draft = () => screen.getByTestId("draft").textContent;
const toolbar = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const field = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement;

describe("canvas helpers", () => {
  it("round-trips element ids", () => {
    for (const kind of ["component", "boundary", "flow"] as const) expect(parseCanvasId(canvasId({ kind, id: "a:b" }))).toEqual({ kind, id: "a:b" });
    expect(parseCanvasId("x:y")).toBeNull();
    expect(parseCanvasId("c:")).toBeNull();
    expect(parseCanvasId("")).toBeNull();
  });

  it("builds one element per component, boundary and drawable flow", () => {
    const m = ArchitectureModelSchema.parse(good);
    const wanted = desiredElements(m);
    expect([...wanted.keys()].sort()).toEqual(["b:dmz", "b:internal", "b:internet", "c:db", "c:user", "c:web", "f:f1", "f:f2"]);
    expect(wanted.get("c:web")?.data.parent).toBe("b:dmz");
    expect(wanted.get("f:f1")?.classes).toBe("secure");
  });

  it("marks unencrypted flows, skips dangling flows and ignores unknown boundaries", () => {
    const m = ArchitectureModelSchema.parse({
      name: "x", boundaries: [{ id: "b", name: "B" }],
      components: [{ id: "a", name: "A", type: "process", boundaryId: "ghost" }, { id: "c", name: "C", type: "datastore" }],
      flows: [{ id: "ok", from: "a", to: "c", encrypted: false }, { id: "dangling", from: "a", to: "nobody" }],
    });
    const wanted = desiredElements(m);
    expect(wanted.has("f:dangling")).toBe(false);
    expect(wanted.get("f:ok")?.classes).toBe("insecure");
    expect(wanted.get("c:a")?.data.parent).toBeUndefined();
  });
});

describe("adding", () => {
  it("adds a component and selects it", async () => {
    setup();
    await screen.findByRole("button", { name: "Add component" }).then((b) => expect((b as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(toolbar("Add component"));
    fireEvent.change(field(/^name/i), { target: { value: "Message queue" } });
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "datastore" } });
    fireEvent.change(screen.getByLabelText("Trust boundary"), { target: { value: "internal" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(draft()).toBe("4c 3b 2f dirty"));
    expect((screen.getByLabelText(/^name/i) as HTMLInputElement).value).toBe("Message queue"); // selected, so its properties show
    expect(screen.getByText(/Id:/).textContent).toContain("message-queue");
  });

  it("will not add a component without a name", async () => {
    setup();
    await waitFor(() => expect(toolbar("Add component").disabled).toBe(false));
    fireEvent.click(toolbar("Add component"));
    expect((screen.getByRole("button", { name: "Add" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(field(/^name/i), { target: { value: "x".repeat(130) } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Use at most 120 characters.");
    expect(draft()).toBe("3c 3b 2f clean");
  });

  it("adds a trust boundary", async () => {
    setup();
    await waitFor(() => expect(toolbar("Add trust boundary").disabled).toBe(false));
    fireEvent.click(toolbar("Add trust boundary"));
    fireEvent.change(field(/^name/i), { target: { value: "Partner network" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(draft()).toBe("3c 4b 2f dirty"));
  });
});

describe("data flows", () => {
  const pick = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

  it("adds a flow between two components and selects it", async () => {
    setup();
    await waitFor(() => expect(toolbar("Add data flow").disabled).toBe(false));
    fireEvent.click(toolbar("Add data flow"));
    pick("From", "db"); pick("To", "user");
    fireEvent.change(screen.getByLabelText("Protocol"), { target: { value: "tls" } });
    fireEvent.click(screen.getByLabelText("Encrypted in transit"));
    fireEvent.click(screen.getByRole("button", { name: "Add flow" }));
    await waitFor(() => expect(draft()).toBe("3c 3b 3f dirty"));
    expect(screen.getByText(/Id:/).textContent).toContain("db-to-user");
  });

  it("marks the fields that are wrong and adds nothing", async () => {
    setup();
    await waitFor(() => expect(toolbar("Add data flow").disabled).toBe(false));
    fireEvent.click(toolbar("Add data flow"));
    fireEvent.click(screen.getByRole("button", { name: "Add flow" }));
    expect(await screen.findByText("Choose where the data comes from.")).toBeTruthy();
    expect(screen.getByText("Choose where the data goes.")).toBeTruthy();
    pick("From", "db"); pick("To", "db");
    fireEvent.click(screen.getByRole("button", { name: "Add flow" }));
    expect(await screen.findByText("The two ends must be different.")).toBeTruthy();
    expect(draft()).toBe("3c 3b 2f clean");
  });

  it("edits the selected flow", async () => {
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "pick flow f1" }));
    fireEvent.click(screen.getByLabelText("Encrypted in transit"));
    await waitFor(() => expect(draft()).toContain("dirty"));
    expect((screen.getByLabelText("Encrypted in transit") as HTMLInputElement).checked).toBe(false);
    fireEvent.change(field(/^protocol/i), { target: { value: "mqtt" } });
    fireEvent.blur(field(/^protocol/i));
    await waitFor(() => expect(field(/^protocol/i).value).toBe("mqtt"));
  });

  it("will not point a flow at the same component on both ends", async () => {
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "pick flow f1" }));
    const from = (screen.getByLabelText("From") as HTMLSelectElement).value;
    pick("To", from);
    expect((await screen.findByRole("alert")).textContent).toBe("A flow needs two different ends.");
  });

  it("deletes the selected flow after confirming", async () => {
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "pick flow f1" }));
    fireEvent.click(toolbar("Delete selected"));
    expect(screen.getByText(/Delete the data flow from/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(draft()).toBe("3c 3b 1f dirty"));
  });
});

describe("undo, redo and saving", () => {
  it("undoes and redoes from the toolbar and says whether there is unsaved work", async () => {
    setup();
    await waitFor(() => expect(toolbar("Add trust boundary").disabled).toBe(false));
    expect(screen.getByText("All changes saved")).toBeTruthy();
    expect(toolbar("Undo").disabled).toBe(true);
    expect(toolbar("Save").disabled).toBe(true);
    fireEvent.click(toolbar("Add trust boundary"));
    fireEvent.change(field(/^name/i), { target: { value: "Partner" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(draft()).toBe("3c 4b 2f dirty"));
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
    expect(toolbar("Save").disabled).toBe(false);
    fireEvent.click(toolbar("Undo"));
    await waitFor(() => expect(draft()).toBe("3c 3b 2f clean"));
    expect(toolbar("Redo").disabled).toBe(false);
    fireEvent.click(toolbar("Redo"));
    await waitFor(() => expect(draft()).toBe("3c 4b 2f dirty"));
    fireEvent.click(toolbar("Discard changes"));
    await waitFor(() => expect(draft()).toBe("3c 3b 2f clean"));
  });

  it("undoes with Ctrl+Z", async () => {
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "pick Web server" }));
    fireEvent.change(screen.getByLabelText("Data it handles"), { target: { value: "restricted" } });
    await waitFor(() => expect(draft()).toContain("dirty"));
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    await waitFor(() => expect(draft()).toContain("clean"));
  });

  it("keeps the undo, redo and save buttons off for a viewer", async () => {
    setup({ role: "viewer", owner: "viewer-user" });
    await screen.findByRole("status");
    for (const name of ["Undo", "Redo", "Save", "Discard changes"]) expect(toolbar(name).disabled).toBe(true);
  });
});

describe("changing the selection", () => {
  async function select(name: string) {
    await waitFor(() => expect(screen.getByRole("button", { name: `pick ${name}` })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: `pick ${name}` }));
  }

  it("shows the properties of the selected component and applies changes", async () => {
    setup();
    await select("Web server");
    expect(field(/^name/i).value).toBe("Web server");
    fireEvent.change(screen.getByLabelText("Data it handles"), { target: { value: "confidential" } });
    fireEvent.change(screen.getByLabelText("Trust boundary"), { target: { value: "internal" } });
    await waitFor(() => expect(draft()).toContain("dirty"));
    expect((screen.getByLabelText("Data it handles") as HTMLSelectElement).value).toBe("confidential");
    expect((screen.getByLabelText("Trust boundary") as HTMLSelectElement).value).toBe("internal");
  });

  it("renames on blur or Enter, and rejects an empty name", async () => {
    setup();
    await select("Web server");
    fireEvent.change(field(/^name/i), { target: { value: "Web tier" } });
    fireEvent.blur(field(/^name/i));
    await waitFor(() => expect(screen.getByRole("button", { name: "pick Web tier" })).toBeTruthy());
    fireEvent.change(field(/^name/i), { target: { value: "  " } });
    fireEvent.keyDown(field(/^name/i), { key: "Enter" });
    expect(await screen.findByText("Enter a name.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "pick Web tier" })).toBeTruthy();
  });

  it("renames a boundary and lists how many components it holds", async () => {
    setup();
    await select("boundary DMZ");
    expect(screen.getByText("1 component(s) inside.")).toBeTruthy();
    fireEvent.change(field(/^name/i), { target: { value: "Perimeter" } });
    fireEvent.blur(field(/^name/i));
    await waitFor(() => expect(screen.getByRole("button", { name: "pick boundary Perimeter" })).toBeTruthy());
  });

  it("says what to do when nothing is selected", async () => {
    setup();
    expect(await screen.findByText("Select a component, a data flow or a trust boundary.")).toBeTruthy();
  });
});

describe("deleting", () => {
  it("is only possible with something selected, and warns about the flows that go with a component", async () => {
    setup();
    await waitFor(() => expect(toolbar("Delete selected").disabled).toBe(true));
    fireEvent.click(await screen.findByRole("button", { name: "pick Web server" }));
    expect(toolbar("Delete selected").disabled).toBe(false);
    fireEvent.click(toolbar("Delete selected"));
    expect(screen.getByText(/and the 2 data flow\(s\) connected to it/)).toBeTruthy();
    expect(screen.getByText(/you can undo this/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(draft()).toBe("2c 3b 0f dirty"));
  });

  it("can be cancelled", async () => {
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "pick Web server" }));
    fireEvent.click(toolbar("Delete selected"));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(draft()).toBe("3c 3b 2f clean");
  });

  it("removes a boundary but keeps its components", async () => {
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "pick boundary DMZ" }));
    fireEvent.click(toolbar("Delete selected"));
    expect(screen.getByText(/Its 1 component\(s\) stay/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(draft()).toBe("3c 2b 2f dirty"));
  });
});

describe("who may edit", () => {
  it("disables every editing control and says why for a viewer", async () => {
    setup({ role: "viewer", owner: "viewer-user" });
    expect((await screen.findByRole("status")).textContent).toContain("Your role can look at models but not change them.");
    for (const name of ["Add component", "Add trust boundary", "Add data flow", "Delete selected"]) expect(toolbar(name).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "pick Web server" }));
    expect(field(/^name/i).disabled).toBe(true);
    expect((screen.getByLabelText("Type") as HTMLSelectElement).disabled).toBe(true);
  });

  it("explains that another person's model or a reviewed version cannot be changed", async () => {
    setup({ role: "analyst", owner: "someone-else" });
    expect((await screen.findByRole("status")).textContent).toContain("Only someone-else or an administrator can change this model.");
  });

  it("refuses edits to a version that is under review", async () => {
    setup({ status: "submitted" });
    expect((await screen.findByRole("status")).textContent).toContain("waiting for review");
    expect(toolbar("Add component").disabled).toBe(true);
  });
});
