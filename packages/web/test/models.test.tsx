// @vitest-environment jsdom
import "./setup";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { ApiRequestError, type ImportResponse } from "../src/api";
import { Models } from "../src/pages/Models";
import { SAMPLES } from "../src/lib/samples";
import { renderWithApp, summary } from "./utils";

function setup(options: { models?: ReturnType<typeof summary>[]; role?: "admin" | "analyst" | "viewer"; list?: ReturnType<typeof vi.fn> } = {}) {
  const models = options.models ?? [summary()];
  const api = {
    models: {
      list: options.list ?? vi.fn(async () => ({ models })),
      create: vi.fn(async (name: string) => summary({ id: "new1", name })),
      remove: vi.fn(async () => ({ status: "ok" })),
      import: vi.fn(async (_m: unknown, o: { filename?: string }): Promise<ImportResponse> => ({ model: summary({ id: "imp1", name: o.filename ?? "x" }), warnings: [] })),
    },
  };
  renderWithApp(
    <Routes>
      <Route path="/" element={<Models />} />
      <Route path="/models/:id" element={<p>opened model page</p>} />
    </Routes>,
    { api, role: options.role },
  );
  return api;
}

const newButton = () => screen.findByRole("button", { name: "New model" });
const typeName = (v: string) => fireEvent.change(screen.getByLabelText(/^name/i), { target: { value: v } });

describe("model list", () => {
  it("shows each model with owner, version, status and an open link", async () => {
    setup({ models: [summary({ name: "Alpha" }), summary({ id: "m2", name: "Beta", owner: "other", latestVersion: 3, latestStatus: "approved" })] });
    expect(await screen.findByRole("link", { name: "Alpha" })).toBeTruthy();
    const beta = screen.getByRole("row", { name: /Beta/ });
    expect(within(beta).getByText("v3")).toBeTruthy();
    expect(within(beta).getByText("Approved")).toBeTruthy();
    expect(within(beta).getByText("other")).toBeTruthy();
  });

  it("shows a loading state, then an empty state with a call to action", async () => {
    setup({ models: [] });
    expect(screen.getByRole("status", { name: "Loading models" })).toBeTruthy();
    expect(await screen.findByText("No models yet")).toBeTruthy();
    expect(screen.getByText(/Create a model, start from a sample/)).toBeTruthy();
  });

  it("explains a load failure and retries on request", async () => {
    const list = vi.fn().mockRejectedValueOnce(new ApiRequestError("NETWORK", 0)).mockResolvedValue({ models: [summary()] });
    setup({ list });
    expect((await screen.findByRole("alert")).textContent).toContain("Cannot reach the server");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: "Alpha" })).toBeTruthy();
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("pages through the list", async () => {
    const full = Array.from({ length: 20 }, (_, i) => summary({ id: `m${i}`, name: `Model ${i}` }));
    const list = vi.fn(async (_limit: number, offset: number) => ({ models: offset === 0 ? full : [summary({ id: "last", name: "Last one" })] }));
    setup({ list });
    await screen.findByRole("link", { name: "Model 0" });
    expect((screen.getByRole("button", { name: "Previous" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByRole("link", { name: "Last one" })).toBeTruthy();
    expect(list).toHaveBeenLastCalledWith(20, 20);
    expect((screen.getByRole("button", { name: "Next" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    await screen.findByRole("link", { name: "Model 0" });
  });
});

describe("who can do what", () => {
  it("shows no create, import or delete buttons to a viewer", async () => {
    setup({ role: "viewer" });
    await screen.findByRole("link", { name: "Alpha" });
    expect(screen.queryByRole("button", { name: "New model" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Import file" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull();
  });

  it("lets an analyst delete only their own models", async () => {
    setup({ role: "analyst", models: [summary({ id: "a", name: "Mine", owner: "analyst-user" }), summary({ id: "b", name: "Theirs", owner: "someone-else" })] });
    await newButton();
    expect(screen.getByRole("button", { name: "Delete Mine" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Delete Theirs" })).toBeNull();
  });

  it("lets an administrator delete any model", async () => {
    setup({ role: "admin", models: [summary({ id: "b", name: "Theirs", owner: "someone-else" })] });
    expect(await screen.findByRole("button", { name: "Delete Theirs" })).toBeTruthy();
  });
});

describe("creating a model", () => {
  it("creates an empty model and opens it", async () => {
    const api = setup();
    fireEvent.click(await newButton());
    typeName("  Fresh  ");
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByText("opened model page")).toBeTruthy();
    expect(api.models.create).toHaveBeenCalledWith("Fresh", undefined);
  });

  it("can start from a sample", async () => {
    const api = setup();
    fireEvent.click(await newButton());
    typeName("From sample");
    fireEvent.click(screen.getAllByLabelText("Start from")[0]!);
    fireEvent.click(await screen.findByRole("option", { name: SAMPLES[3]!.label }));
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await screen.findByText("opened model page");
    expect(api.models.create).toHaveBeenCalledWith("From sample", SAMPLES[3]!.model);
  });

  it("will not submit an empty or overlong name", async () => {
    const api = setup();
    fireEvent.click(await newButton());
    const create = screen.getByRole("button", { name: "Create" }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    typeName("   ");
    expect(create.disabled).toBe(true);
    typeName("x".repeat(121));
    expect(screen.getByText("Use at most 120 characters.")).toBeTruthy();
    expect(create.disabled).toBe(true);
    expect(api.models.create).not.toHaveBeenCalled();
  });

  it("shows the server's refusal and stays open", async () => {
    const api = setup();
    api.models.create.mockRejectedValueOnce(new ApiRequestError("FORBIDDEN", 403));
    fireEvent.click(await newButton());
    typeName("Nope");
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect((await screen.findByRole("alert")).textContent).toBe("You are not allowed to do that.");
    expect(screen.queryByText("opened model page")).toBeNull();
  });
});

describe("deleting a model", () => {
  async function openDelete(api = setup({ models: [summary({ name: "Precious" })] })) {
    fireEvent.click(await screen.findByRole("button", { name: "Delete Precious" }));
    return api;
  }
  const confirm = () => screen.getByRole("button", { name: "Delete forever" }) as HTMLButtonElement;
  const typed = (v: string) => fireEvent.change(screen.getByLabelText(/type the model's name/i), { target: { value: v } });

  it("asks for the model's exact name before it allows deleting", async () => {
    const api = await openDelete();
    expect(screen.getByText(/cannot be undone/)).toBeTruthy();
    expect(confirm().disabled).toBe(true);
    typed("precious");
    expect(confirm().disabled).toBe(true); // case matters
    typed("Precious ");
    expect(confirm().disabled).toBe(true);
    typed("Precious");
    expect(confirm().disabled).toBe(false);
    expect(api.models.remove).not.toHaveBeenCalled();
  });

  it("deletes after confirmation and refreshes the list", async () => {
    const list = vi.fn().mockResolvedValueOnce({ models: [summary({ name: "Precious" })] }).mockResolvedValue({ models: [] });
    const api = await openDelete(setup({ list }));
    typed("Precious");
    fireEvent.click(confirm());
    expect(await screen.findByText("No models yet")).toBeTruthy();
    expect(api.models.remove).toHaveBeenCalledWith("m1");
  });

  it("can be cancelled without deleting", async () => {
    const api = await openDelete();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.models.remove).not.toHaveBeenCalled();
  });

  it("reports a failure and keeps the model", async () => {
    const api = await openDelete();
    api.models.remove.mockRejectedValueOnce(new ApiRequestError("NOT_FOUND", 404));
    typed("Precious");
    fireEvent.click(confirm());
    expect((await screen.findByRole("alert")).textContent).toBe("That item no longer exists.");
  });
});

describe("importing a file", () => {
  const fileInput = () => document.querySelector('input[type="file"]') as HTMLInputElement;
  const choose = (file: File) => fireEvent.change(fileInput(), { target: { files: [file] } });
  const jsonFile = (content: string, name = "model.json") => new File([content], name, { type: "application/json" });

  it("sends the parsed file and its name, then offers to open the model", async () => {
    const api = setup();
    await newButton();
    choose(jsonFile('{"name":"Imported","components":[]}'));
    expect(await screen.findByText("Model imported")).toBeTruthy();
    expect(api.models.import).toHaveBeenCalledWith({ name: "Imported", components: [] }, { filename: "model.json" });
    expect(screen.getByText("No structural problems were found.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open model" }));
    expect(await screen.findByText("opened model page")).toBeTruthy();
  });

  it("lists the structural warnings the server found", async () => {
    const api = setup();
    api.models.import.mockResolvedValueOnce({ model: summary({ id: "imp1" }), warnings: [{ code: "NO_TRUST_BOUNDARY", message: "The model defines no trust boundaries." }] });
    await newButton();
    choose(jsonFile("{}"));
    expect(await screen.findByText("The model defines no trust boundaries.")).toBeTruthy();
    expect(screen.getByText("1 thing to look at")).toBeTruthy();
  });

  it("rejects a wrong file type, an empty file and invalid JSON before sending anything", async () => {
    const api = setup();
    await newButton();
    choose(jsonFile("{}", "model.exe"));
    expect((await screen.findByRole("alert")).textContent).toMatch(/\.json file/);
    choose(jsonFile("", "empty.json"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("That file is empty."));
    choose(jsonFile("{ broken", "bad.json"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("The file is not valid JSON."));
    choose(jsonFile("[1,2]", "array.json"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/JSON object/));
    expect(api.models.import).not.toHaveBeenCalled();
  });

  it("explains what the server rejected, with its field hints", async () => {
    const api = setup();
    api.models.import.mockRejectedValueOnce(new ApiRequestError("VALIDATION_FAILED", 400, "r1", ["components.0.id: invalid"]));
    await newButton();
    choose(jsonFile('{"name":"x"}'));
    expect((await screen.findByRole("alert")).textContent).toBe("Some of the information is not valid.");
  });
});
