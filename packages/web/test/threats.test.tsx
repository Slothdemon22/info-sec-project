// @vitest-environment jsdom
import "./setup";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { ArchitectureModelSchema, type ArchitectureModel } from "@policytwin/shared";
import { DEFAULT_THRESHOLDS, generateThreats, scoreThreats } from "@policytwin/engine";
import type { AnalysisRun } from "../src/api/types";
import { NO_THREAT_FILTER, categoryLabel, filterThreats, threatRows } from "../src/lib/threats";
import { Threats } from "../src/pages/Threats";
import { EditorProvider } from "../src/pages/editorContext";
import { ModelContext } from "../src/pages/modelContext";
import { detail, renderWithApp } from "./utils";
import bad from "../../../fixtures/adverse-unencrypted-pii.json";
import good from "../../../fixtures/good-architecture.json";

const model = (b: unknown): ArchitectureModel => ArchitectureModelSchema.parse(b);

function runFor(body: ArchitectureModel, over: Partial<AnalysisRun> = {}): AnalysisRun {
  const threats = generateThreats(body);
  const scores = scoreThreats(threats, DEFAULT_THRESHOLDS);
  const bySeverity = { low: 0, medium: 0, high: 0, critical: 0 };
  for (const s of scores) bySeverity[s.severity]++;
  return {
    id: "run-1", modelId: "model-1", version: 1, runBy: "analyst-user", createdAt: "2026-11-18T10:00:00Z", rulesetVersion: "1.1.0",
    thresholds: DEFAULT_THRESHOLDS, disabledRules: [], inputHash: "abc", durationMs: 3,
    summary: { threats: threats.length, issues: 0, conflicts: 0, maxScore: Math.max(0, ...scores.map((s) => s.score)), bySeverity, byCategory: {} },
    modelName: "m", versionId: "v1", issues: [], threats, scores, conflicts: [], ...over,
  };
}

describe("threatRows and filterThreats", () => {
  const run = runFor(model(bad));
  it("orders the most serious first, with equal scores kept in a stable order", () => {
    const rows = threatRows(run);
    expect(rows).toHaveLength(run.threats.length);
    const order = { critical: 3, high: 2, medium: 1, low: 0 } as const;
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1]!, b = rows[i]!;
      expect(order[a.severity] >= order[b.severity]).toBe(true);
      if (a.severity === b.severity) expect(a.score >= b.score).toBe(true);
    }
    expect(threatRows(run).map((r) => r.threat.id)).toEqual(rows.map((r) => r.threat.id));
  });
  it("falls back to likelihood x impact when a score is missing", () => {
    const rows = threatRows({ threats: run.threats.slice(0, 1), scores: [] });
    expect(rows[0]!.score).toBe(run.threats[0]!.likelihood * run.threats[0]!.impact);
  });
  it("filters by text, severity and category", () => {
    const rows = threatRows(run);
    expect(filterThreats(rows, NO_THREAT_FILTER)).toHaveLength(rows.length);
    const first = rows[0]!;
    expect(filterThreats(rows, { ...NO_THREAT_FILTER, severity: first.severity }).every((r) => r.severity === first.severity)).toBe(true);
    expect(filterThreats(rows, { ...NO_THREAT_FILTER, category: first.threat.category }).every((r) => r.threat.category === first.threat.category)).toBe(true);
    expect(filterThreats(rows, { ...NO_THREAT_FILTER, text: first.threat.evidence.ruleId.toLowerCase() }).length).toBeGreaterThan(0);
    expect(filterThreats(rows, { ...NO_THREAT_FILTER, text: "no such thing anywhere" })).toEqual([]);
  });
  it("writes categories as words", () => {
    expect(categoryLabel("InformationDisclosure")).toBe("Information disclosure");
    expect(categoryLabel("DenialOfService")).toBe("Denial of service");
    expect(categoryLabel("Spoofing")).toBe("Spoofing");
  });
});

function setup(options: { role?: "admin" | "analyst" | "viewer"; body?: ArchitectureModel; run?: AnalysisRun | null; api?: Record<string, unknown> } = {}) {
  const body = options.body ?? model(bad);
  const run = options.run === undefined ? runFor(body) : options.run;
  const analysis = {
    list: vi.fn().mockResolvedValue({ analyses: run ? [{ ...run }] : [] }),
    get: vi.fn().mockResolvedValue(run),
    run: vi.fn().mockResolvedValue(run),
  };
  const m = detail({ id: "model-1", owner: "analyst-user", latestVersion: 1, body });
  const utils = renderWithApp(
    <ModelContext.Provider value={{ model: m, reload: () => undefined }}><EditorProvider><Threats /></EditorProvider></ModelContext.Provider>,
    { role: options.role, api: { analysis, versions: { get: vi.fn() }, ...options.api } },
  );
  return { ...utils, analysis, run };
}

describe("Threats page", () => {
  it("lists the threats of the latest analysis with counts by severity", async () => {
    const { run } = setup();
    expect(await screen.findByText(`Showing ${run!.threats.length} of ${run!.threats.length}`)).toBeTruthy();
    expect(screen.getByText(/Analysis of version 1 by analyst-user/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Show evidence for/ })).toHaveLength(run!.threats.length);
  });

  it("filters the list", async () => {
    const { run } = setup();
    await screen.findByText(`Showing ${run!.threats.length} of ${run!.threats.length}`);
    fireEvent.change(screen.getByLabelText("Search threats"), { target: { value: "no such thing anywhere" } });
    expect(screen.getByText("No threats match these filters.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByText(`Showing ${run!.threats.length} of ${run!.threats.length}`)).toBeTruthy();
  });

  it("opens the evidence for a threat: reason, steps, controls and actions", async () => {
    const { run } = setup();
    const first = threatRows(run!)[0]!;
    fireEvent.click(await screen.findByRole("button", { name: `Show evidence for ${first.threat.title}` }));
    const drawer = await screen.findByRole("dialog");
    expect(within(drawer).getByText("Why this was raised")).toBeTruthy();
    expect(within(drawer).getByText(first.threat.evidence.reason)).toBeTruthy();
    expect(await within(drawer).findByText("Evidence, step by step")).toBeTruthy();
    expect(within(drawer).getByText("What to do")).toBeTruthy();
    expect(within(drawer).getByText("Recommended")).toBeTruthy();
  });

  it("loads the analysed version when it is not the latest", async () => {
    const body = model(bad);
    const run = runFor(body, { version: 1 });
    const get = vi.fn().mockResolvedValue({ version: 1, status: "draft", createdBy: "x", createdAt: "", components: 0, flows: 0, analyses: 1, body });
    const m = detail({ id: "model-1", owner: "analyst-user", latestVersion: 2, body: model(good) });
    renderWithApp(
      <ModelContext.Provider value={{ model: m, reload: () => undefined }}><EditorProvider><Threats /></EditorProvider></ModelContext.Provider>,
      { api: { analysis: { list: vi.fn().mockResolvedValue({ analyses: [run] }), get: vi.fn().mockResolvedValue({ ...run, version: 1 }), run: vi.fn() }, versions: { get } } },
    );
    fireEvent.click((await screen.findAllByRole("button", { name: /Show evidence for/ }))[0]!);
    await waitFor(() => expect(get).toHaveBeenCalledWith("model-1", 1));
    expect(await screen.findByText("Evidence, step by step")).toBeTruthy();
  });

  it("offers to run the analysis when there is none, and shows the result", async () => {
    const body = model(bad);
    const run = runFor(body);
    const list = vi.fn().mockResolvedValueOnce({ analyses: [] }).mockResolvedValue({ analyses: [run] });
    const runFn = vi.fn().mockResolvedValue(run);
    setup({ body, api: { analysis: { list, get: vi.fn().mockResolvedValue(run), run: runFn } } });
    expect(await screen.findByText("No analysis yet")).toBeTruthy();
    await waitFor(() => expect((screen.getAllByRole("button", { name: "Run analysis" })[0] as HTMLButtonElement)).toBeTruthy());
    fireEvent.click(screen.getAllByRole("button", { name: "Run analysis" })[0]!);
    await waitFor(() => expect(runFn).toHaveBeenCalledWith("model-1", 1));
    expect(await screen.findByText(`Showing ${run.threats.length} of ${run.threats.length}`)).toBeTruthy();
  });

  it("does not offer to run the analysis to a viewer", async () => {
    setup({ role: "viewer", run: null });
    expect(await screen.findByText("No analysis yet")).toBeTruthy();
    expect(screen.getByText(/Someone with the analyst role/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Run analysis/ })).toBeNull();
  });

  it("says so when a model has no threats", async () => {
    const empty = model({ name: "e", components: [], boundaries: [], flows: [] });
    setup({ body: empty });
    expect(await screen.findByText("No threats found")).toBeTruthy();
  });

  it("shows a refused run and keeps the page usable", async () => {
    const { ApiRequestError } = await import("../src/api/client");
    const body = model(bad);
    const run = runFor(body);
    setup({ body, api: { analysis: { list: vi.fn().mockResolvedValue({ analyses: [run] }), get: vi.fn().mockResolvedValue(run), run: vi.fn().mockRejectedValue(new ApiRequestError("RATE_LIMITED", 429, undefined, [], 30)) } } });
    fireEvent.click(await screen.findByRole("button", { name: "Run analysis again" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/.+/);
    expect(screen.getByRole("button", { name: "Run analysis again" })).toBeTruthy();
  });

  it("shows an error with a retry when the analysis cannot be loaded", async () => {
    const { ApiRequestError } = await import("../src/api/client");
    setup({ api: { analysis: { list: vi.fn().mockRejectedValue(new ApiRequestError("INTERNAL", 500)), get: vi.fn(), run: vi.fn() } } });
    expect(await screen.findByRole("button", { name: /try again|retry/i })).toBeTruthy();
  });
});
