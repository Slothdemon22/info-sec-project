// @vitest-environment jsdom
import "./setup";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { ArchitectureModelSchema } from "@policytwin/shared";
import { ApiRequestError } from "../src/api/client";
import type { Comparison, VersionInfo } from "../src/api/types";
import { describeChange, riskDeltaText, structureCounts, valueText } from "../src/lib/diffView";
import { safeFilename, saveBlob } from "../src/lib/saveFile";
import { ModelReports } from "../src/pages/ModelReports";
import { ModelContext } from "../src/pages/modelContext";
import { detail, renderWithApp } from "./utils";
import good from "../../../fixtures/good-architecture.json";

describe("saveFile", () => {
  afterEach(() => vi.restoreAllMocks());
  it("accepts plain names and replaces anything else", () => {
    expect(safeFilename("report-v1.json", "x.json")).toBe("report-v1.json");
    for (const bad of ["../etc/passwd", "a b.json", ".hidden", "x".repeat(101), "", null]) expect(safeFilename(bad, "fallback.md")).toBe("fallback.md");
  });
  it("clicks a temporary link with the file name and cleans it up", () => {
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    saveBlob(new Blob(["hi"]), "a.md");
    expect(click).toHaveBeenCalled();
    expect(document.querySelector("a[download]")).toBeNull();
  });
});

describe("diffView", () => {
  it("writes values and changes as words", () => {
    expect(valueText(null)).toBe("none");
    expect(valueText([])).toBe("none");
    expect(valueText(["a", "b"])).toBe("a, b");
    expect(valueText(true)).toBe("yes");
    expect(valueText(3)).toBe("3");
    expect(describeChange({ field: "encrypted", from: false, to: true })).toBe("encrypted: no → yes");
  });
  it("counts structure changes and lists the severities that moved", () => {
    const d = { addedComponents: ["a"], removedComponents: [], addedFlows: ["f"], removedFlows: ["g"], addedBoundaries: [], removedBoundaries: [], changedComponents: [{ id: "c", changes: [] }], changedFlows: [], changedBoundaries: [], controlChanges: [], identical: false };
    expect(structureCounts(d)).toEqual({ added: 2, removed: 1, changed: 1 });
    expect(riskDeltaText({ critical: -1, high: 2, medium: 0, low: 0 })).toEqual(["−1 critical", "+2 high"]);
    expect(riskDeltaText({})).toEqual([]);
  });
});

const info = (version: number, over: Partial<VersionInfo> = {}): VersionInfo => ({ version, status: "approved", createdBy: "analyst-user", createdAt: "2026-11-20T10:00:00Z", components: 3, flows: 2, analyses: 1, ...over });
const summary = (threats: number) => ({ threats, issues: 0, conflicts: 0, maxScore: 0, bySeverity: { low: 0, medium: 0, high: 0, critical: 0 }, byCategory: {} });
const comparison = (over: Partial<Comparison> = {}): Comparison => ({
  from: { version: 1, status: "approved", summary: summary(5) },
  to: { version: 2, status: "draft", summary: summary(3) },
  thresholds: { medium: 5, high: 10, critical: 20 },
  structure: { addedComponents: ["cache"], removedComponents: [], addedFlows: [], removedFlows: [], addedBoundaries: [], removedBoundaries: [], changedComponents: [{ id: "web", changes: [{ field: "classification", from: "internal", to: "restricted" }] }], changedFlows: [], changedBoundaries: [], controlChanges: [{ componentId: "web", added: ["waf"], removed: [] }], identical: false },
  risk: {
    delta: { high: -2 },
    added: [],
    removed: [{ key: "k1", ruleId: "R", subjectId: "web", title: "Unencrypted flow", severity: "high", score: 15 }],
    changedSeverity: [{ key: "k2", ruleId: "R", subjectId: "db", title: "Open datastore", severity: "medium", score: 6, from: "high", to: "medium" }],
  },
  ...over,
});

function setup(options: { role?: "admin" | "analyst" | "viewer"; versions?: VersionInfo[]; api?: Record<string, unknown> } = {}) {
  const api = {
    versions: { list: vi.fn().mockResolvedValue({ versions: options.versions ?? [info(1), info(2, { status: "draft" })] }), compare: vi.fn().mockResolvedValue(comparison()) },
    reports: { download: vi.fn().mockResolvedValue({ blob: new Blob(["x"]), filename: "report-v2.md" }) },
    ...options.api,
  };
  const m = detail({ id: "model-1", latestVersion: 2, body: ArchitectureModelSchema.parse(good) });
  renderWithApp(<ModelContext.Provider value={{ model: m, reload: () => undefined }}><ModelReports /></ModelContext.Provider>, { role: options.role, api });
  return { api };
}

describe("Reports tab", () => {
  it("downloads a report in the chosen format", async () => {
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const { api } = setup();
    await waitFor(() => expect(screen.getByRole("button", { name: "Download report for version 2 as Markdown" })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Download report for version 2 as Markdown" }));
    await waitFor(() => expect(api.reports.download).toHaveBeenCalledWith("model-1", 2, "md"));
    fireEvent.click(screen.getByRole("button", { name: "Download report for version 1 as JSON" }));
    await waitFor(() => expect(api.reports.download).toHaveBeenCalledWith("model-1", 1, "json"));
  });

  it("shows why a download failed", async () => {
    setup({ api: { reports: { download: vi.fn().mockRejectedValue(new ApiRequestError("CONFLICT", 409)) } } });
    fireEvent.click(await screen.findByRole("button", { name: "Download report for version 2 as JSON" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/.+/);
  });

  it("offers no download without an analysis or without the permission", async () => {
    setup({ versions: [info(1, { analyses: 0 })] });
    expect(await screen.findByText("Run an analysis first.")).toBeTruthy();
  });
  it("tells a viewer their role cannot export", async () => {
    setup({ role: "viewer" });
    expect((await screen.findAllByText("Your role cannot export reports.")).length).toBe(2);
  });

  it("compares two versions and shows the design and risk changes", async () => {
    const { api } = setup();
    await screen.findByText("Compare versions");
    await waitFor(() => expect((screen.getByRole("button", { name: "Compare" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    await waitFor(() => expect(api.versions.compare).toHaveBeenCalledWith("model-1", 1, 2));
    expect(await screen.findByText("classification: internal → restricted")).toBeTruthy();
    expect(screen.getByText("cache")).toBeTruthy();
    expect(screen.getByText(/added waf/)).toBeTruthy();
    expect(screen.getByText("Threats by severity: −2 high.")).toBeTruthy();
    expect(screen.getByText("Unencrypted flow", { exact: false })).toBeTruthy();
    expect(screen.getByText("Changed severity")).toBeTruthy();
  });

  it("says when two versions are the same design", async () => {
    setup({ api: { versions: { list: vi.fn().mockResolvedValue({ versions: [info(1), info(2)] }), compare: vi.fn().mockResolvedValue(comparison({ structure: { ...comparison().structure, identical: true }, risk: { delta: {}, added: [], removed: [], changedSeverity: [] } })) } } });
    await waitFor(() => expect((screen.getByRole("button", { name: "Compare" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    expect(await screen.findByText("The two versions describe the same design.")).toBeTruthy();
    expect(screen.getByText("No change in the number of threats at any severity.")).toBeTruthy();
  });

  it("will not compare a version with itself, and says when there is only one", async () => {
    setup();
    await waitFor(() => expect((screen.getByRole("button", { name: "Compare" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2" } });
    expect((screen.getByRole("button", { name: "Compare" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Choose two different versions.")).toBeTruthy();
  });
  it("explains there is nothing to compare with one version", async () => {
    setup({ versions: [info(1)] });
    expect(await screen.findByText(/only one version so far/)).toBeTruthy();
  });

  it("shows a refused comparison", async () => {
    setup({ api: { versions: { list: vi.fn().mockResolvedValue({ versions: [info(1), info(2)] }), compare: vi.fn().mockRejectedValue(new ApiRequestError("NOT_FOUND", 404)) } } });
    await waitFor(() => expect((screen.getByRole("button", { name: "Compare" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/.+/);
  });
});
