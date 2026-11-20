// @vitest-environment jsdom
import "./setup";
import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { ArchitectureModelSchema, type ArchitectureModel } from "@policytwin/shared";
import { controlWarnings, toggleControl, unknownOn } from "../src/lib/controlsView";
import { Controls } from "../src/pages/Controls";
import { EditorProvider, useEditor } from "../src/pages/editorContext";
import { ModelContext } from "../src/pages/modelContext";
import { detail, renderWithApp } from "./utils";
import conflicting from "../../../fixtures/conflicting-controls.json";
import good from "../../../fixtures/good-architecture.json";

const model = (b: unknown): ArchitectureModel => ArchitectureModelSchema.parse(b);

const liar = (): ArchitectureModel => model({
  name: "liar",
  boundaries: [],
  components: [
    { id: "a", name: "Alpha", type: "process", classification: "internal", controls: ["tls", "mtls"] },
    { id: "b", name: "Beta", type: "datastore", classification: "internal", controls: [] },
  ],
  flows: [{ id: "f", from: "a", to: "b", protocol: "http", encrypted: false, authenticated: false, classification: "internal" }],
});

describe("controlWarnings", () => {
  it("is quiet for a sound model", () => {
    const w = controlWarnings(model(good));
    expect(w.total).toBe(0);
    expect(w.perComponent.size).toBe(0);
  });
  it("reports controls that contradict each other", () => {
    const w = controlWarnings(model(conflicting));
    expect(w.conflicts).toHaveLength(2);
    expect(w.perComponent.get("api")).toBe(1);
    expect(w.perComponent.get("logs")).toBe(1);
    expect(w.total).toBe(2);
  });
  it("reports a control the flows disprove, counting each claim on each end", () => {
    const w = controlWarnings(liar());
    expect(w.contradictions.map((c) => c.control).sort()).toEqual(["mtls", "mtls", "tls"]);
    expect(w.perComponent.get("a")).toBe(3);
    expect(w.perComponent.get("b")).toBeUndefined();
  });
});

describe("toggleControl and unknownOn", () => {
  it("adds and removes without disturbing the rest", () => {
    expect(toggleControl(["a", "b"], "c")).toEqual(["a", "b", "c"]);
    expect(toggleControl(["a", "b", "c"], "b")).toEqual(["a", "c"]);
    expect(toggleControl([], "x")).toEqual(["x"]);
  });
  it("finds ids the catalogue does not know", () => {
    expect(unknownOn(["tls", "allow-all", "mfa", "made-up"])).toEqual(["allow-all", "made-up"]);
    expect(unknownOn([])).toEqual([]);
  });
});

function Probe() {
  const { draft, dirty } = useEditor();
  return <p data-testid="draft">{`${draft.components.map((c) => `${c.id}=${c.controls.join(",")}`).join(";")} ${dirty ? "dirty" : "clean"}`}</p>;
}

function setup(body: ArchitectureModel, role: "admin" | "analyst" | "viewer" = "analyst") {
  const m = detail({ owner: role === "viewer" ? "viewer-user" : "analyst-user", latestStatus: "draft", body });
  return renderWithApp(
    <ModelContext.Provider value={{ model: m, reload: () => undefined }}><EditorProvider><Controls /><Probe /></EditorProvider></ModelContext.Provider>,
    { role },
  );
}
const draftText = () => screen.getByTestId("draft").textContent ?? "";

describe("Controls page", () => {
  it("lists every component with its number of controls", async () => {
    setup(model(good));
    expect(await screen.findByRole("button", { name: /Web server/ })).toBeTruthy();
    expect(screen.getAllByRole("button", { pressed: false }).length + screen.getAllByRole("button", { pressed: true }).length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText("No conflicting or contradicted controls were found.")).toBeTruthy();
  });

  it("turns a control on and off for the chosen component", async () => {
    setup(model(good));
    await waitFor(() => expect((screen.getByLabelText("Multi-factor authentication") as HTMLInputElement).disabled).toBe(false));
    fireEvent.click(screen.getByLabelText("Multi-factor authentication"));
    await waitFor(() => expect(draftText()).toContain("mfa"));
    expect(draftText()).toContain("dirty");
    fireEvent.click(screen.getByLabelText("Multi-factor authentication"));
    await waitFor(() => expect(draftText()).not.toContain("mfa"));
    expect(draftText()).toContain("clean");
  });

  it("switches component and edits that one instead", async () => {
    setup(model(good));
    await waitFor(() => expect((screen.getByLabelText("Multi-factor authentication") as HTMLInputElement).disabled).toBe(false));
    fireEvent.change(screen.getByLabelText("Choose component"), { target: { value: "db" } });
    expect(await screen.findByText(/^Controls of /)).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Backups"));
    await waitFor(() => expect(draftText()).toMatch(/db=[^;]*backup/));
  });

  it("warns, live, when a control is claimed that the flows disprove", async () => {
    setup(liar());
    const alert = await screen.findByText(/3 warnings about the controls in this model/);
    expect(alert).toBeTruthy();
    expect(screen.getAllByText(/claims tls, but flow f is marked unencrypted/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("The model disagrees with this control").length).toBe(3);
  });

  it("shows contradicting controls and offers to remove ids it does not know", async () => {
    setup(model(conflicting));
    expect(await screen.findByText(/2 warnings about the controls/)).toBeTruthy();
    expect(screen.getByText("Controls that work against each other")).toBeTruthy();
    const notice = screen.getByText("Not in the catalogue").closest("[role]") ?? document.body;
    expect(within(notice as HTMLElement).getByText("allow-all")).toBeTruthy();
    await waitFor(() => expect((screen.getByRole("button", { name: "Remove them" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Remove them" }));
    await waitFor(() => expect(draftText()).toContain("api=;"));
    expect(screen.getByText(/1 warning about the controls/)).toBeTruthy();
  });

  it("only lets people who may edit change controls", async () => {
    setup(model(good), "viewer");
    await screen.findByText(/Your role can look at models/);
    expect((screen.getByLabelText("Multi-factor authentication") as HTMLInputElement).disabled).toBe(true);
  });

  it("points to the diagram for a model with no components", async () => {
    setup(model({ name: "e", components: [], boundaries: [], flows: [] }));
    expect(await screen.findByText("No components yet")).toBeTruthy();
  });
});
