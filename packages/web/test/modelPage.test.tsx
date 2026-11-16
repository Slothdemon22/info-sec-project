// @vitest-environment jsdom
import "./setup";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { Navigate, Route, Routes } from "react-router-dom";
import { ArchitectureModelSchema } from "@policytwin/shared";
import { ApiRequestError } from "../src/api";
import { ModelLayout } from "../src/pages/ModelLayout";
import { ModelOverview } from "../src/pages/ModelOverview";
import { renderWithApp, detail } from "./utils";
import missing from "../../../fixtures/missing-boundary.json";
import good from "../../../fixtures/good-architecture.json";

function setup(options: { model?: ReturnType<typeof detail>; role?: "admin" | "analyst" | "viewer"; get?: ReturnType<typeof vi.fn>; route?: string } = {}) {
  const model = options.model ?? detail();
  const api = {
    models: {
      get: options.get ?? vi.fn(async () => model),
      rename: vi.fn(async (_id: string, name: string) => ({ ...model, name })),
    },
  };
  renderWithApp(
    <Routes>
      <Route path="/" element={<p>all models</p>} />
      <Route path="/models/:modelId" element={<ModelLayout />}>
        <Route index element={<ModelOverview />} />
        <Route path="*" element={<Navigate to=".." relative="path" replace />} />
      </Route>
    </Routes>,
    { api, role: options.role, route: options.route ?? "/models/m1" },
  );
  return api;
}

describe("model page", () => {
  it("shows the model's name, owner, version and status", async () => {
    setup({ model: detail({ name: "Shop", owner: "kim", latestVersion: 3, latestStatus: "approved" }) });
    expect(await screen.findByRole("heading", { name: "Shop" })).toBeTruthy();
    expect(screen.getByText("Owner kim")).toBeTruthy();
    expect(screen.getByText("Version 3")).toBeTruthy();
    expect(screen.getByText("Approved")).toBeTruthy();
    expect(screen.getByRole("link", { name: "← All models" })).toBeTruthy();
  });

  it("shows a loading state first", async () => {
    setup();
    expect(screen.getByRole("status", { name: "Loading model" })).toBeTruthy();
    await screen.findByRole("heading", { name: "Alpha" });
  });

  it("says when the model does not exist and offers a way back", async () => {
    setup({ get: vi.fn().mockRejectedValue(new ApiRequestError("NOT_FOUND", 404)) });
    expect((await screen.findByRole("alert")).textContent).toContain("That item no longer exists.");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull(); // retrying cannot help
    expect(screen.getByRole("link", { name: "Back to all models" })).toBeTruthy();
  });

  it("offers to retry when the server could not be reached", async () => {
    const get = vi.fn().mockRejectedValueOnce(new ApiRequestError("NETWORK", 0)).mockResolvedValue(detail());
    setup({ get });
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Alpha" })).toBeTruthy();
  });

  it("sends an unknown tab back to the overview", async () => {
    setup({ route: "/models/m1/nonsense" });
    await screen.findByRole("heading", { name: "Alpha" });
    expect(await screen.findByText("Structure check")).toBeTruthy();
  });
});

describe("overview", () => {
  it("counts components, flows and boundaries", async () => {
    setup({ model: detail({ body: ArchitectureModelSchema.parse(good) }) });
    await screen.findByText("Structure check");
    const card = (label: string) => screen.getByText(label).parentElement?.textContent;
    expect(card("Components")).toContain("3");
    expect(card("Data flows")).toContain("2");
    expect(card("Trust boundaries")).toContain("3");
    expect(card("Structure issues")).toContain("0");
    expect(screen.getByText("The model is well formed")).toBeTruthy();
  });

  it("lists structural issues with their severity", async () => {
    setup({ model: detail({ body: ArchitectureModelSchema.parse(missing) }) });
    expect(await screen.findByText("The model defines no trust boundaries.")).toBeTruthy();
    expect(screen.getAllByText("warning").length).toBeGreaterThan(0);
    expect(screen.queryByText("The model is well formed")).toBeNull();
  });

  it("shows the details of the model", async () => {
    setup({ model: detail({ latestVersion: 2, latestStatus: "submitted" }) });
    await screen.findByText("Details");
    expect(screen.getByText(/Latest version: 2 \(submitted\)/)).toBeTruthy();
  });
});

describe("renaming", () => {
  it("is offered to the owner and to administrators only", async () => {
    setup({ role: "analyst", model: detail({ owner: "analyst-user" }) });
    expect(await screen.findByRole("button", { name: "Rename" })).toBeTruthy();
  });

  it("is not offered to someone else's analyst or to a viewer", async () => {
    setup({ role: "analyst", model: detail({ owner: "someone-else" }) });
    await screen.findByText("Structure check");
    expect(screen.queryByRole("button", { name: "Rename" })).toBeNull();
  });

  it("is not offered to a viewer, even for their own model", async () => {
    setup({ role: "viewer", model: detail({ owner: "viewer-user" }) });
    await screen.findByText("Structure check");
    expect(screen.queryByRole("button", { name: "Rename" })).toBeNull();
  });

  it("saves the new name and reloads the model", async () => {
    const get = vi.fn().mockResolvedValueOnce(detail({ name: "Old name" })).mockResolvedValue(detail({ name: "New name" }));
    const api = setup({ get });
    fireEvent.click(await screen.findByRole("button", { name: "Rename" }));
    const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true); // unchanged
    fireEvent.change(screen.getByLabelText(/^name/i), { target: { value: "  New name  " } });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(api.models.rename).toHaveBeenCalledWith("m1", "New name"));
    expect(await screen.findByRole("heading", { name: "New name" })).toBeTruthy();
  });

  it("will not save an empty name and shows a refusal from the server", async () => {
    const api = setup();
    api.models.rename.mockRejectedValueOnce(new ApiRequestError("CONFLICT", 409));
    fireEvent.click(await screen.findByRole("button", { name: "Rename" }));
    fireEvent.change(screen.getByLabelText(/^name/i), { target: { value: " " } });
    expect(screen.getByText("Enter a name.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/^name/i), { target: { value: "Taken" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toContain("clashes with the current state");
  });
});
