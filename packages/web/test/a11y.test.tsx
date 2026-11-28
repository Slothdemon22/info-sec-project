// @vitest-environment jsdom
import "./setup";
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { ArchitectureModelSchema } from "@policytwin/shared";
import { documentTitle, titleFor } from "../src/lib/pageTitle";
import { Shell } from "../src/components/Shell";
import { Catalogue } from "../src/pages/Catalogue";
import { Controls } from "../src/pages/Controls";
import { Reviews } from "../src/pages/Reviews";
import { Admin } from "../src/pages/Admin";
import { EditorProvider } from "../src/pages/editorContext";
import { ModelContext } from "../src/pages/modelContext";
import { detail, renderWithApp } from "./utils";
import good from "../../../fixtures/good-architecture.json";

/** The accessible name of a control: aria-label, aria-labelledby, an associated label, its text or a title. */
function nameOf(el: Element): string {
  const aria = el.getAttribute("aria-label")?.trim();
  if (aria) return aria;
  const by = el.getAttribute("aria-labelledby");
  if (by) return by.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
  const id = el.getAttribute("id");
  const label = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`) : el.closest("label");
  if (label?.textContent?.trim()) return label.textContent.trim();
  return (el.textContent ?? "").trim() || el.getAttribute("title")?.trim() || "";
}

/** Every control a person can operate must have a name a screen reader can say. */
export function unnamedControls(root: ParentNode = document.body): string[] {
  const found: string[] = [];
  root.querySelectorAll("button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab]").forEach((el) => {
    if (!nameOf(el)) found.push(el.outerHTML.slice(0, 120));
  });
  return found;
}

describe("page titles", () => {
  it("names every screen", () => {
    expect(titleFor("/")).toBe("Models");
    expect(titleFor("/login")).toBe("Sign in");
    expect(titleFor("/admin")).toBe("Admin & audit");
    expect(titleFor("/reviews")).toBe("Reviews");
    expect(titleFor("/models/abc")).toBe("Model overview");
    for (const [tab, name] of [["diagram", "Diagram"], ["catalogue", "Catalogue"], ["threats", "Threats"], ["risk", "Risk"], ["controls", "Controls"], ["review", "Review"], ["reports", "Reports"]]) {
      expect(titleFor(`/models/abc/${tab}`)).toBe(name);
    }
    expect(titleFor("/")).toBe("Models");
    expect(documentTitle("/nowhere-at-all")).toBe("Page not found · PolicyTwin");
  });
});

describe("Shell", () => {
  it("has a skip link, a labelled navigation and a focusable main area, and sets the tab title", async () => {
    renderWithApp(<Shell><p>content</p></Shell>, { route: "/reviews" });
    const skip = await screen.findByRole("link", { name: "Skip to main content" });
    expect(skip.getAttribute("href")).toBe("#main");
    expect(screen.getByRole("navigation", { name: "Main" })).toBeTruthy();
    expect(document.getElementById("main")?.getAttribute("tabindex")).toBe("-1");
    expect(document.title).toBe("Reviews · PolicyTwin");
    expect(unnamedControls()).toEqual([]);
  });
});

const model = () => detail({ owner: "analyst-user", latestStatus: "draft", body: ArchitectureModelSchema.parse(good) });
const inModel = (ui: React.ReactElement) => (
  <ModelContext.Provider value={{ model: model(), reload: () => undefined }}><EditorProvider>{ui}</EditorProvider></ModelContext.Provider>
);

describe("every control has a name", () => {
  it("catalogue", async () => {
    renderWithApp(inModel(<Catalogue />));
    await screen.findByText(/Showing 3 of 3 components/);
    await waitFor(() => expect(screen.getAllByRole("checkbox").length).toBeGreaterThan(0));
    expect(unnamedControls()).toEqual([]);
  });
  it("controls", async () => {
    renderWithApp(inModel(<Controls />));
    await screen.findByText(/^Controls of /);
    expect(unnamedControls()).toEqual([]);
  });
  it("review queue", async () => {
    const reviews = { list: vi.fn().mockResolvedValue({ reviews: [{ id: "r", status: "submitted", modelId: "m", modelName: "Shop", version: 1, submittedBy: "kim", submittedAt: "2026-11-20T10:00:00Z", decidedBy: null, decidedAt: null, comment: null, versionId: "v" }] }), get: vi.fn(), decide: vi.fn() };
    renderWithApp(<Reviews />, { role: "admin", api: { reviews } });
    await screen.findByText("Shop");
    expect(unnamedControls()).toEqual([]);
  });
  it("admin", async () => {
    const api = { audit: { list: vi.fn().mockResolvedValue({ events: [], nextBefore: null }), verify: vi.fn() } };
    renderWithApp(<Admin />, { role: "admin", api });
    await screen.findByText("No events match.");
    expect(unnamedControls()).toEqual([]);
  });
  it("the checker itself finds an unnamed control", () => {
    document.body.innerHTML = '<button></button><button aria-label="ok"></button><input id="a"><label for="a">Name</label>';
    expect(unnamedControls()).toHaveLength(1);
    document.body.innerHTML = "";
  });
});
