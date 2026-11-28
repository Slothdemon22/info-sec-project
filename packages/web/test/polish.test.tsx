// @vitest-environment jsdom
import "./setup";
import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { ArchitectureModelSchema } from "@policytwin/shared";
import { DEFAULT_THRESHOLDS, generateThreats, scoreThreats } from "@policytwin/engine";
import { ModelOverview } from "../src/pages/ModelOverview";
import { NotFound } from "../src/pages/NotFound";
import { ModelContext } from "../src/pages/modelContext";
import { detail, renderUi, renderWithApp } from "./utils";
import bad from "../../../fixtures/adverse-unencrypted-pii.json";
import good from "../../../fixtures/good-architecture.json";

describe("page not found", () => {
  it("says so and offers the way back, instead of redirecting silently", () => {
    renderUi(<Routes><Route path="*" element={<NotFound />} /></Routes>, "/nowhere/at/all");
    expect(screen.getByText("Page not found")).toBeTruthy();
    expect((screen.getByRole("link", { name: "Back to your models" }) as HTMLAnchorElement).getAttribute("href")).toBe("/");
  });
});

function overview(body: unknown, run: "none" | "analysed" | "fails") {
  const parsed = ArchitectureModelSchema.parse(body);
  const threats = generateThreats(parsed);
  const scores = scoreThreats(threats, DEFAULT_THRESHOLDS);
  const bySeverity = { low: 0, medium: 0, high: 0, critical: 0 };
  for (const s of scores) bySeverity[s.severity]++;
  const analysis = {
    id: "run-1", version: 1,
    summary: { threats: threats.length, issues: 0, conflicts: 0, maxScore: Math.max(0, ...scores.map((s) => s.score)), bySeverity, byCategory: {} },
  };
  const api = {
    analysis: {
      list: run === "fails" ? vi.fn().mockRejectedValue(new Error("down")) : vi.fn().mockResolvedValue({ analyses: run === "none" ? [] : [analysis] }),
      get: vi.fn().mockResolvedValue(analysis),
    },
  };
  const model = detail({ id: "m1", body: parsed, latestVersion: 1 });
  renderWithApp(<ModelContext.Provider value={{ model, reload: () => undefined }}><ModelOverview /></ModelContext.Provider>, { api });
  return { threats: threats.length };
}

describe("model overview risk card", () => {
  it("shows the number of threats by severity and links to the threats", async () => {
    const { threats } = overview(bad, "analysed");
    expect(await screen.findByText(`${threats} threats found:`)).toBeTruthy();
    expect(screen.getByText(/Highest score \d+ of 25/)).toBeTruthy();
    expect((screen.getByRole("link", { name: "See the threats" }) as HTMLAnchorElement).getAttribute("href")).toBe("/models/m1/threats");
  });

  it("says a sound design has no threats", async () => {
    overview(good, "analysed");
    expect(await screen.findByText("No threats found")).toBeTruthy();
  });

  it("invites the first analysis when there is none", async () => {
    overview(bad, "none");
    expect(await screen.findByText(/has not been analysed yet/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Run the analysis" })).toBeTruthy();
  });

  it("leaves the card out, and the rest of the page working, when the analysis cannot be read", async () => {
    overview(bad, "fails");
    expect(await screen.findByText("Structure check")).toBeTruthy();
    expect(screen.queryByText("Risk")).toBeNull();
  });
});
