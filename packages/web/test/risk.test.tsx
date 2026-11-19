// @vitest-environment jsdom
import "./setup";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { ArchitectureModelSchema, type ArchitectureModel } from "@policytwin/shared";
import { DEFAULT_THRESHOLDS, generateThreats, scoreThreats } from "@policytwin/engine";
import type { AnalysisRun } from "../src/api/types";
import { Risk } from "../src/pages/Risk";
import { ModelContext } from "../src/pages/modelContext";
import { detail, renderWithApp } from "./utils";
import bad from "../../../fixtures/adverse-unencrypted-pii.json";

const model = (b: unknown): ArchitectureModel => ArchitectureModelSchema.parse(b);

function runFor(body: ArchitectureModel): AnalysisRun {
  const threats = generateThreats(body);
  const scores = scoreThreats(threats, DEFAULT_THRESHOLDS);
  const bySeverity = { low: 0, medium: 0, high: 0, critical: 0 };
  for (const s of scores) bySeverity[s.severity]++;
  return {
    id: "run-1", modelId: "model-1", version: 1, runBy: "analyst-user", createdAt: "2026-11-19T10:00:00Z", rulesetVersion: "1.1.0",
    thresholds: DEFAULT_THRESHOLDS, disabledRules: [], inputHash: "abc", durationMs: 3,
    summary: { threats: threats.length, issues: 0, conflicts: 0, maxScore: 0, bySeverity, byCategory: {} },
    modelName: "m", versionId: "v1", issues: [], threats, scores, conflicts: [],
  };
}

function setup(body: ArchitectureModel = model(bad), run: AnalysisRun | null = runFor(body)) {
  const analysis = { list: vi.fn().mockResolvedValue({ analyses: run ? [run] : [] }), get: vi.fn().mockResolvedValue(run), run: vi.fn() };
  const m = detail({ id: "model-1", latestVersion: 1, body });
  renderWithApp(<ModelContext.Provider value={{ model: m, reload: () => undefined }}><Risk /></ModelContext.Provider>, { api: { analysis, versions: { get: vi.fn() } } });
  return { run };
}

const cellButtons = () => screen.getAllByRole("button", { name: /^Likelihood \d/ });
const withThreats = () => cellButtons().filter((b) => !/: 0 threats/.test(b.getAttribute("aria-label") ?? ""));

describe("Risk page", () => {
  it("draws a 5x5 matrix whose cell counts add up to the number of threats", async () => {
    const { run } = setup();
    await screen.findByRole("group", { name: /Risk matrix/ });
    expect(cellButtons()).toHaveLength(25);
    const total = cellButtons().reduce((sum, b) => sum + Number(/: (\d+) threat/.exec(b.getAttribute("aria-label") ?? "")?.[1] ?? 0), 0);
    expect(total).toBe(run!.threats.length);
  });

  it("explains the colours with a legend of score ranges", async () => {
    setup();
    const legend = await screen.findByLabelText("Legend");
    expect(within(legend).getByText(/Low 1–/)).toBeTruthy();
    expect(within(legend).getByText(/Critical \d+–25/)).toBeTruthy();
  });

  it("lists only the threats of the clicked cell, and lists all again when it is clicked twice", async () => {
    const { run } = setup();
    await screen.findByRole("group", { name: /Risk matrix/ });
    const cell = withThreats()[0]!;
    const n = Number(/: (\d+) threat/.exec(cell.getAttribute("aria-label")!)![1]);
    fireEvent.click(cell);
    expect(cell.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText(n === 1 ? "1 threat" : `${n} threats`)).toBeTruthy();
    fireEvent.click(cell);
    expect(cell.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByText(`${run!.threats.length} threats`)).toBeTruthy();
  });

  it("says so for a cell with nothing in it, and can show everything again", async () => {
    setup();
    await screen.findByRole("group", { name: /Risk matrix/ });
    const empty = cellButtons().find((b) => /: 0 threats/.test(b.getAttribute("aria-label") ?? ""))!;
    fireEvent.click(empty);
    expect(screen.getByText("No threats in this cell.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(screen.queryByText("No threats in this cell.")).toBeNull();
  });

  it("shows risk before and after controls, and switches the matrix view", async () => {
    setup();
    expect(await screen.findByText("Risk before controls")).toBeTruthy();
    await waitFor(() => expect(screen.queryAllByText("…")).toHaveLength(0));
    expect(screen.getByText("Removed by controls")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("After controls"));
    expect(await screen.findByText("Risk matrix after controls")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Before controls"));
    expect(await screen.findByText("Risk matrix before controls")).toBeTruthy();
  });

  it("asks for an analysis when there is none", async () => {
    setup(model(bad), null);
    expect(await screen.findByText("No analysis yet")).toBeTruthy();
  });

  it("says when there is nothing to plot", async () => {
    setup(model({ name: "e", components: [], boundaries: [], flows: [] }));
    expect(await screen.findByText("No threats found")).toBeTruthy();
  });
});
