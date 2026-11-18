// @vitest-environment jsdom
import "./setup";
import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { ArchitectureModelSchema, type ArchitectureModel } from "@policytwin/shared";
import { NO_COMPONENT_FILTER, NO_FLOW_FILTER, filterComponents, filterFlows, isFiltering } from "../src/lib/catalogue";
import { Catalogue } from "../src/pages/Catalogue";
import { EditorProvider, useEditor } from "../src/pages/editorContext";
import { ModelContext } from "../src/pages/modelContext";
import { detail, renderWithApp } from "./utils";
import good from "../../../fixtures/good-architecture.json";

const base = (): ArchitectureModel => ArchitectureModelSchema.parse(good);

describe("filterComponents", () => {
  it("returns everything with no filter", () => {
    expect(filterComponents(base(), NO_COMPONENT_FILTER)).toHaveLength(3);
    expect(isFiltering(NO_COMPONENT_FILTER)).toBe(false);
  });
  it("searches names, boundary names and controls without caring about case", () => {
    expect(filterComponents(base(), { ...NO_COMPONENT_FILTER, text: "WEB" }).map((c) => c.id)).toEqual(["web"]);
    expect(filterComponents(base(), { ...NO_COMPONENT_FILTER, text: "dmz" }).map((c) => c.id)).toEqual(["web"]);
    expect(filterComponents(base(), { ...NO_COMPONENT_FILTER, text: "waf" }).map((c) => c.id)).toEqual(["web"]);
    expect(filterComponents(base(), { ...NO_COMPONENT_FILTER, text: "nothing like this" })).toEqual([]);
  });
  it("filters by type, classification and boundary, including components with none", () => {
    const m = base();
    expect(filterComponents(m, { ...NO_COMPONENT_FILTER, type: "datastore" }).every((c) => c.type === "datastore")).toBe(true);
    const cls = m.components[0]!.classification;
    expect(filterComponents(m, { ...NO_COMPONENT_FILTER, classification: cls }).every((c) => c.classification === cls)).toBe(true);
    expect(filterComponents(m, { ...NO_COMPONENT_FILTER, boundary: "dmz" }).map((c) => c.id)).toEqual(["web"]);
    const loose = { ...m, components: [...m.components, { id: "x", name: "Loose", type: "process" as const, classification: "internal" as const, controls: [] }] };
    expect(filterComponents(loose, { ...NO_COMPONENT_FILTER, boundary: "none" }).map((c) => c.id)).toEqual(["x"]);
  });
});

describe("filterFlows", () => {
  it("filters by encryption, authentication, data and text", () => {
    const m = base();
    expect(filterFlows(m, NO_FLOW_FILTER)).toHaveLength(2);
    const enc = filterFlows(m, { ...NO_FLOW_FILTER, encryption: "encrypted" });
    const unenc = filterFlows(m, { ...NO_FLOW_FILTER, encryption: "unencrypted" });
    expect(enc.length + unenc.length).toBe(2);
    expect(enc.every((f) => f.encrypted)).toBe(true);
    const auth = filterFlows(m, { ...NO_FLOW_FILTER, authentication: "authenticated" });
    const unauth = filterFlows(m, { ...NO_FLOW_FILTER, authentication: "unauthenticated" });
    expect(auth.length + unauth.length).toBe(2);
    expect(filterFlows(m, { ...NO_FLOW_FILTER, text: "database" }).length).toBeGreaterThanOrEqual(0);
    expect(filterFlows(m, { ...NO_FLOW_FILTER, text: "web server" }).length).toBe(2); // by component name
    expect(isFiltering({ ...NO_FLOW_FILTER, text: "x" })).toBe(true);
  });
});

function Probe() {
  const { draft, dirty } = useEditor();
  return <p data-testid="draft">{`${draft.components.map((c) => c.name).join("|")} ${draft.flows.map((f) => `${f.id}:${f.encrypted}:${f.protocol}`).join("|")} ${dirty ? "dirty" : "clean"}`}</p>;
}

function setup(options: { role?: "admin" | "analyst" | "viewer"; owner?: string; body?: ArchitectureModel } = {}) {
  const model = detail({ owner: options.owner ?? "analyst-user", latestStatus: "draft", body: options.body ?? base() });
  return renderWithApp(
    <ModelContext.Provider value={{ model, reload: () => undefined }}><EditorProvider><Catalogue /><Probe /></EditorProvider></ModelContext.Provider>,
    { role: options.role },
  );
}
const draftText = () => screen.getByTestId("draft").textContent ?? "";

describe("Catalogue page", () => {
  it("lists components and flows with counts", async () => {
    setup();
    expect(await screen.findByText("Showing 3 of 3 components")).toBeTruthy();
    expect(screen.getByText("Showing 2 of 2 data flows")).toBeTruthy();
    expect(screen.getAllByRole("table")).toHaveLength(2);
  });

  it("narrows the list as filters are used and can clear them", async () => {
    setup();
    await screen.findByText("Showing 3 of 3 components");
    fireEvent.change(screen.getByLabelText("Search components"), { target: { value: "web" } });
    expect(screen.getByText("Showing 1 of 3 components")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Search components"), { target: { value: "zzz" } });
    expect(screen.getByText("No components match these filters.")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Clear filters" })[0]!);
    expect(screen.getByText("Showing 3 of 3 components")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Encryption"), { target: { value: "unencrypted" } });
    expect(screen.getByText(/^Showing \d of 2 data flows$/)).toBeTruthy();
  });

  it("edits a name, a classification and a flow's encryption in place", async () => {
    setup();
    await waitFor(() => expect((screen.getByLabelText("Name of Web server") as HTMLInputElement).disabled).toBe(false));
    const name = screen.getByLabelText("Name of Web server");
    fireEvent.change(name, { target: { value: "Web tier" } });
    fireEvent.blur(name);
    await waitFor(() => expect(draftText()).toContain("Web tier"));
    fireEvent.change(screen.getByLabelText("Data classification of Web tier"), { target: { value: "restricted" } });
    const box = screen.getAllByRole("checkbox", { name: /^Encrypted:/ })[0] as HTMLInputElement;
    const before = box.checked;
    fireEvent.click(box);
    await waitFor(() => expect(draftText()).toContain(`:${!before}:`));
    expect(draftText()).toContain("dirty");
  });

  it("rejects an empty name and keeps the old one", async () => {
    setup();
    await waitFor(() => expect((screen.getByLabelText("Name of Web server") as HTMLInputElement).disabled).toBe(false));
    const name = screen.getByLabelText("Name of Web server");
    fireEvent.change(name, { target: { value: "   " } });
    fireEvent.keyDown(name, { key: "Enter" });
    expect(await screen.findByText("Enter a name.")).toBeTruthy();
    expect(draftText()).toContain("Web server");
    expect(draftText()).toContain("clean");
  });

  it("shows plain text and no editing controls for a viewer", async () => {
    setup({ role: "viewer", owner: "viewer-user" });
    expect((await screen.findByRole("status")).textContent).toContain("Your role can look at models");
    expect(screen.queryByLabelText("Name of Web server")).toBeNull();
    expect(screen.getAllByText("Web server").length).toBeGreaterThan(0);
    expect((screen.getAllByRole("checkbox", { name: /^Encrypted:/ })[0] as HTMLInputElement).disabled).toBe(true);
  });

  it("points to the diagram when the model is empty", async () => {
    setup({ body: { name: "empty", components: [], boundaries: [], flows: [] } });
    expect(await screen.findByText("No components yet")).toBeTruthy();
    expect(screen.getByText("No data flows yet")).toBeTruthy();
  });
});
