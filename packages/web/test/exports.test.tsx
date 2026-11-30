// @vitest-environment jsdom
import "./setup";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { ArchitectureModelSchema } from "@policytwin/shared";
import { DEFAULT_THRESHOLDS, generateThreats, scoreThreats } from "@policytwin/engine";
import { csvCell, exportFilename, THREAT_CSV_HEADER, threatsCsv, toCsv } from "../src/lib/csv";
import { threatRows } from "../src/lib/threats";
import { ModelOverview } from "../src/pages/ModelOverview";
import { Threats } from "../src/pages/Threats";
import { EditorProvider } from "../src/pages/editorContext";
import { ModelContext } from "../src/pages/modelContext";
import { detail, renderWithApp } from "./utils";
import bad from "../../../fixtures/adverse-unencrypted-pii.json";

describe("csvCell", () => {
  it("quotes values with commas, quotes and line breaks, and doubles inner quotes", () => {
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("two\nlines")).toBe('"two\nlines"');
    expect(csvCell(12)).toBe("12");
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
    expect(csvCell(true)).toBe("true");
  });
  it("defuses values a spreadsheet would run as a formula", () => {
    for (const bad of ["=cmd|' /C calc'!A0", "+1+1", "-2+3", "@SUM(A1)", "\tTAB", "\rCR"]) {
      const out = csvCell(bad);
      expect(out.replace(/^"/, "").startsWith("'"), bad).toBe(true);
    }
    expect(csvCell("-")).toBe("'-");
    expect(csvCell(-5)).toBe("-5"); // a real number is not text and stays a number
    expect(csvCell("fine = value")).toBe("fine = value");
  });
});

describe("toCsv and threatsCsv", () => {
  it("joins rows with CRLF and ends with a line break", () => {
    expect(toCsv(["a", "b"], [[1, "x,y"]])).toBe('a,b\r\n1,"x,y"\r\n');
  });
  it("has one line per threat and the documented columns", () => {
    const model = ArchitectureModelSchema.parse(bad);
    const threats = generateThreats(model);
    const rows = threatRows({ threats, scores: scoreThreats(threats, DEFAULT_THRESHOLDS) });
    const lines = threatsCsv(rows).trimEnd().split("\r\n");
    expect(lines[0]).toBe(THREAT_CSV_HEADER.join(","));
    expect(lines.length).toBeGreaterThanOrEqual(rows.length + 1);
    expect(threatsCsv(rows)).toContain("STRIDE-");
  });
  it("makes hostile text in a threat harmless", () => {
    const model = ArchitectureModelSchema.parse(bad);
    const [t] = generateThreats(model);
    const hostile = { ...t!, title: "=HYPERLINK(\"http://evil\")", evidence: { ...t!.evidence, reason: "@bad, \"quoted\"" } };
    const csv = threatsCsv(threatRows({ threats: [hostile], scores: [] }));
    expect(csv).toContain("\"'=HYPERLINK(");
    expect(csv).toContain("\"'@bad, \"\"quoted\"\"\"");
    expect(csv).not.toMatch(/(^|,)=HYPERLINK/m);
  });
});

describe("exportFilename", () => {
  it("makes a plain file name from any model name", () => {
    expect(exportFilename("Web shop (v2)", "threats", 3, "csv")).toBe("web-shop-v2-threats-v3.csv");
    expect(exportFilename("../../etc/passwd", "model", 1, "json")).toBe("etc-passwd-model-v1.json");
    expect(exportFilename("日本語", "model", 1, "json")).toBe("model-model-v1.json");
    expect(exportFilename("x".repeat(200), "model", 1, "json").length).toBeLessThan(70);
    expect(exportFilename("Ünï", "model", 2, "json")).toBe("uni-model-v2.json");
  });
});

afterEach(() => vi.restoreAllMocks());

function stubDownload() {
  const urls: Blob[] = [];
  URL.createObjectURL = vi.fn((b: Blob) => { urls.push(b); return "blob:x"; });
  URL.revokeObjectURL = vi.fn();
  const names: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
  return { urls, names };
}

describe("Overview: download and duplicate", () => {
  const body = ArchitectureModelSchema.parse(bad);
  const model = () => detail({ id: "m1", name: "Portal", owner: "analyst-user", latestVersion: 2, body });
  const mount = (api: Record<string, unknown> = {}, role: "admin" | "analyst" | "viewer" = "analyst") =>
    renderWithApp(<ModelContext.Provider value={{ model: model(), reload: () => undefined }}><ModelOverview /></ModelContext.Provider>, { role, api });

  it("downloads the saved model as formatted JSON with a plain file name", async () => {
    const { urls, names } = stubDownload();
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Download JSON" }));
    expect(names).toEqual(["portal-model-v2.json"]);
    const text = await urls[0]!.text();
    expect(JSON.parse(text)).toEqual(body);
    expect(text.endsWith("}\n")).toBe(true);
  });

  it("makes a copy under a new name and opens it", async () => {
    const create = vi.fn().mockResolvedValue({ id: "copy-id" });
    mount({ models: { create } });
    fireEvent.click(await screen.findByRole("button", { name: "Duplicate" }));
    expect((screen.getByLabelText(/name of the copy/i) as HTMLInputElement).value).toBe("Copy of Portal");
    fireEvent.change(screen.getByLabelText(/name of the copy/i), { target: { value: "  Portal v2  " } });
    fireEvent.click(screen.getByRole("button", { name: "Create copy" }));
    await waitFor(() => expect(create).toHaveBeenCalledWith("Portal v2", body));
  });

  it("will not create a copy with an empty name, and shows a refusal from the server", async () => {
    const { ApiRequestError } = await import("../src/api/client");
    const create = vi.fn().mockRejectedValue(new ApiRequestError("CONFLICT", 409));
    mount({ models: { create } });
    fireEvent.click(await screen.findByRole("button", { name: "Duplicate" }));
    fireEvent.change(screen.getByLabelText(/name of the copy/i), { target: { value: "   " } });
    expect((screen.getByRole("button", { name: "Create copy" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/name of the copy/i), { target: { value: "Fine" } });
    fireEvent.click(screen.getByRole("button", { name: "Create copy" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/.+/);
  });

  it("offers a viewer the download but not the copy", async () => {
    mount({}, "viewer");
    expect(await screen.findByRole("button", { name: "Download JSON" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Duplicate" })).toBeNull();
  });
});

describe("Threats: download CSV", () => {
  it("downloads what is shown, with the version in the file name", async () => {
    const { urls, names } = stubDownload();
    const parsed = ArchitectureModelSchema.parse(bad);
    const threats = generateThreats(parsed);
    const scores = scoreThreats(threats, DEFAULT_THRESHOLDS);
    const run = {
      id: "r1", version: 1, runBy: "analyst-user", createdAt: "2026-11-30T10:00:00Z", rulesetVersion: "1.1.0", thresholds: DEFAULT_THRESHOLDS, threats, scores, issues: [], conflicts: [],
      summary: { threats: threats.length, issues: 0, conflicts: 0, maxScore: 15, bySeverity: { low: 0, medium: 0, high: 0, critical: 0 }, byCategory: {} },
    };
    const api = { analysis: { list: vi.fn().mockResolvedValue({ analyses: [run] }), get: vi.fn().mockResolvedValue(run), run: vi.fn() }, versions: { get: vi.fn() } };
    const m = detail({ id: "m1", name: "Portal", owner: "analyst-user", latestVersion: 1, body: parsed });
    renderWithApp(<ModelContext.Provider value={{ model: m, reload: () => undefined }}><EditorProvider><Threats /></EditorProvider></ModelContext.Provider>, { api });
    fireEvent.click(await screen.findByRole("button", { name: "Download CSV" }));
    expect(names).toEqual(["portal-threats-v1.csv"]);
    const text = await urls[0]!.text();
    expect(text.split("\r\n")[0]).toBe(THREAT_CSV_HEADER.join(","));
    expect(text.trimEnd().split("\r\n").length).toBeGreaterThan(threats.length);
    fireEvent.change(screen.getByLabelText("Search threats"), { target: { value: "no such thing anywhere" } });
    expect((screen.getByRole("button", { name: "Download CSV" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
