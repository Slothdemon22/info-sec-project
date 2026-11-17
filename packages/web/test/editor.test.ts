import { describe, expect, it } from "vitest";
import { ArchitectureModelSchema, type ArchitectureModel } from "@policytwin/shared";
import {
  EditorError, LIMITS, addBoundary, addComponent, addFlow, cleanName, componentsIn, editability, flowFieldErrors, flowsOf, removeBoundary,
  removeComponent, removeFlow, renameBoundary, slugId, updateComponent, updateFlow,
} from "../src/lib/editor";
import good from "../../../fixtures/good-architecture.json";

const base = (): ArchitectureModel => ArchitectureModelSchema.parse(good);
const empty = (): ArchitectureModel => ({ name: "m", components: [], boundaries: [], flows: [] });
const code = (fn: () => unknown) => { try { fn(); } catch (e) { return e instanceof EditorError ? e.code : "other"; } return "none"; };

describe("slugId", () => {
  it("makes server-safe ids from names", () => {
    expect(slugId("Web server", [])).toBe("web-server");
    expect(slugId("  Ünïcödé & <script>  ", [])).toBe("unicode-script");
    expect(slugId("---", [])).toBe("item");
    expect(slugId("***", [], "component")).toBe("component");
    expect(slugId("A".repeat(200), []).length).toBeLessThanOrEqual(48);
  });
  it("never repeats an id that is taken", () => {
    expect(slugId("db", ["db"])).toBe("db-2");
    expect(slugId("db", ["db", "db-2", "db-3"])).toBe("db-4");
    expect(slugId("db", new Set(["other"]))).toBe("db");
  });
  it("only produces characters the server accepts", () => {
    for (const name of ["a b", "ключ", "🔒 lock", "x/y\\z", "a.b.c", "tab\tname", "line\nbreak"]) expect(slugId(name, [])).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  });
});

describe("cleanName", () => {
  it("trims and enforces 1 to 120 characters", () => {
    expect(cleanName("  ok  ")).toBe("ok");
    expect(cleanName("x".repeat(120))).toHaveLength(120);
    expect(code(() => cleanName("   "))).toBe("NAME");
    expect(code(() => cleanName("x".repeat(121)))).toBe("NAME");
  });
});

describe("components", () => {
  it("adds a component with a generated id, leaving the old model alone", () => {
    const m = base();
    const before = JSON.stringify(m);
    const { model, id } = addComponent(m, { name: "Cache", type: "datastore", boundaryId: "dmz", classification: "confidential" });
    expect(id).toBe("cache");
    expect(model.components.at(-1)).toEqual({ id: "cache", name: "Cache", type: "datastore", boundaryId: "dmz", classification: "confidential", controls: [] });
    expect(JSON.stringify(m)).toBe(before);
    expect(ArchitectureModelSchema.safeParse(model).success).toBe(true);
  });

  it("gives a second component of the same name a different id", () => {
    const a = addComponent(empty(), { name: "Service", type: "process" });
    const b = addComponent(a.model, { name: "Service", type: "process" });
    expect([a.id, b.id]).toEqual(["service", "service-2"]);
  });

  it("refuses an empty name, an unknown boundary and going over the limit", () => {
    expect(code(() => addComponent(empty(), { name: " ", type: "process" }))).toBe("NAME");
    expect(code(() => addComponent(empty(), { name: "x", type: "process", boundaryId: "ghost" }))).toBe("NOT_FOUND");
    const full = { ...empty(), components: Array.from({ length: LIMITS.components }, (_, i) => ({ id: `c${i}`, name: "c", type: "process" as const, classification: "internal" as const, controls: [] })) };
    expect(code(() => addComponent(full, { name: "one more", type: "process" }))).toBe("LIMIT");
  });

  it("updates only the fields given, validating each", () => {
    const m = updateComponent(base(), "web", { name: "  Web tier ", classification: "confidential", type: "datastore" });
    expect(m.components.find((c) => c.id === "web")).toMatchObject({ name: "Web tier", classification: "confidential", type: "datastore", boundaryId: "dmz", controls: ["waf", "tls"] });
    expect(code(() => updateComponent(base(), "web", { name: "" }))).toBe("NAME");
    expect(code(() => updateComponent(base(), "ghost", { name: "x" }))).toBe("NOT_FOUND");
  });

  it("moves a component into a boundary or out of every boundary", () => {
    const into = updateComponent(base(), "web", { boundaryId: "internal" });
    expect(into.components.find((c) => c.id === "web")?.boundaryId).toBe("internal");
    const out = updateComponent(base(), "web", { boundaryId: null });
    expect(out.components.find((c) => c.id === "web")?.boundaryId).toBeUndefined();
    expect(code(() => updateComponent(base(), "web", { boundaryId: "ghost" }))).toBe("NOT_FOUND");
  });

  it("removes duplicate controls", () => {
    const m = updateComponent(base(), "web", { controls: ["tls", "tls", "waf"] });
    expect(m.components.find((c) => c.id === "web")?.controls).toEqual(["tls", "waf"]);
  });

  it("removes a component together with its flows", () => {
    expect(flowsOf(base(), "web")).toBe(2);
    const m = removeComponent(base(), "web");
    expect(m.components.map((c) => c.id)).toEqual(["user", "db"]);
    expect(m.flows).toEqual([]);
    expect(code(() => removeComponent(base(), "ghost"))).toBe("NOT_FOUND");
  });

  it("keeps the flows that do not touch the removed component", () => {
    const m = removeComponent(base(), "user");
    expect(m.flows.map((f) => f.id)).toEqual(["f2"]);
  });
});

describe("trust boundaries", () => {
  it("adds, renames and removes", () => {
    const { model, id } = addBoundary(empty(), "Internal network");
    expect(id).toBe("internal-network");
    const renamed = renameBoundary(model, id, "  LAN ");
    expect(renamed.boundaries).toEqual([{ id: "internal-network", name: "LAN" }]);
    expect(removeBoundary(renamed, id).boundaries).toEqual([]);
  });

  it("leaves the components of a removed boundary in place but outside any boundary", () => {
    expect(componentsIn(base(), "dmz")).toBe(1);
    const m = removeBoundary(base(), "dmz");
    expect(m.components.find((c) => c.id === "web")?.boundaryId).toBeUndefined();
    expect(m.components).toHaveLength(3);
    expect(m.boundaries.map((b) => b.id)).toEqual(["internet", "internal"]);
  });

  it("refuses bad names, unknown boundaries and going over the limit", () => {
    expect(code(() => addBoundary(empty(), ""))).toBe("NAME");
    expect(code(() => renameBoundary(base(), "ghost", "x"))).toBe("NOT_FOUND");
    expect(code(() => removeBoundary(base(), "ghost"))).toBe("NOT_FOUND");
    const full = { ...empty(), boundaries: Array.from({ length: LIMITS.boundaries }, (_, i) => ({ id: `b${i}`, name: "b" })) };
    expect(code(() => addBoundary(full, "extra"))).toBe("LIMIT");
  });
});

describe("data flows", () => {
  it("adds a flow with defaults, keeping the model valid", () => {
    const { model, id } = addFlow(base(), { from: "db", to: "user" });
    expect(id).toBe("db-to-user");
    expect(model.flows.at(-1)).toMatchObject({ from: "db", to: "user", protocol: "unspecified", encrypted: false, authenticated: false, classification: "internal" });
    expect(ArchitectureModelSchema.safeParse(model).success).toBe(true);
  });

  it("gives a repeated flow a new id", () => {
    const a = addFlow(base(), { from: "db", to: "user" });
    expect(addFlow(a.model, { from: "db", to: "user" }).id).toBe("db-to-user-2");
  });

  it("refuses unknown ends, a flow to itself, long text and going over the limit", () => {
    expect(code(() => addFlow(base(), { from: "ghost", to: "db" }))).toBe("NOT_FOUND");
    expect(code(() => addFlow(base(), { from: "db", to: "db" }))).toBe("INVALID");
    expect(code(() => addFlow(base(), { from: "db", to: "user", protocol: "p".repeat(33) }))).toBe("INVALID");
    expect(code(() => addFlow(base(), { from: "db", to: "user", label: "l".repeat(121) }))).toBe("INVALID");
    const full = { ...base(), flows: Array.from({ length: LIMITS.flows }, (_, i) => ({ id: `x${i}`, from: "db", to: "user", protocol: "p", encrypted: true, authenticated: true, classification: "internal" as const })) };
    expect(code(() => addFlow(full, { from: "db", to: "user" }))).toBe("LIMIT");
  });

  it("updates only the fields given and checks both ends", () => {
    const m = updateFlow(base(), "f1", { encrypted: false, protocol: " http ", label: "  " });
    expect(m.flows.find((f) => f.id === "f1")).toMatchObject({ encrypted: false, protocol: "http", label: undefined });
    expect(code(() => updateFlow(base(), "f1", { to: "ghost" }))).toBe("NOT_FOUND");
    const from = base().flows[0]!.from;
    expect(code(() => updateFlow(base(), "f1", { to: from }))).toBe("INVALID");
    expect(code(() => updateFlow(base(), "ghost", { encrypted: true }))).toBe("NOT_FOUND");
  });

  it("removes a flow", () => {
    expect(removeFlow(base(), "f1").flows.map((f) => f.id)).toEqual(["f2"]);
    expect(code(() => removeFlow(base(), "ghost"))).toBe("NOT_FOUND");
  });

  it("describes what is wrong with a form, field by field", () => {
    expect(flowFieldErrors(base(), { from: "", to: "" })).toEqual({ from: "Choose where the data comes from.", to: "Choose where the data goes." });
    expect(flowFieldErrors(base(), { from: "db", to: "db" }).to).toBe("The two ends must be different.");
    expect(flowFieldErrors(base(), { from: "db", to: "user", protocol: "p".repeat(40) }).protocol).toMatch(/at most 32/);
    expect(flowFieldErrors(base(), { from: "db", to: "user", protocol: "tls" })).toEqual({});
  });
});

describe("every edit keeps the model valid for the server", () => {
  it("a long chain of edits still parses", () => {
    let m = empty();
    const dmz = addBoundary(m, "DMZ"); m = dmz.model;
    const web = addComponent(m, { name: "Web", type: "process", boundaryId: dmz.id }); m = web.model;
    const db = addComponent(m, { name: "DB", type: "datastore" }); m = db.model;
    m = updateComponent(m, db.id, { boundaryId: dmz.id, classification: "restricted", controls: ["backup"] });
    m = removeComponent(m, web.id);
    m = renameBoundary(m, dmz.id, "Perimeter");
    expect(ArchitectureModelSchema.safeParse(m).success).toBe(true);
  });
});

describe("editability", () => {
  const model = { owner: "kim", latestStatus: "draft" };
  it("allows the owner and administrators on a draft", () => {
    expect(editability({ username: "kim", role: "analyst" }, true, model).canEdit).toBe(true);
    expect(editability({ username: "root", role: "admin" }, true, model).canEdit).toBe(true);
  });
  it("explains each refusal", () => {
    expect(editability(null, true, model).reason).toMatch(/look at models/);
    expect(editability({ username: "view", role: "viewer" }, false, model).reason).toMatch(/look at models/);
    expect(editability({ username: "lee", role: "analyst" }, true, model).reason).toBe("Only kim or an administrator can change this model.");
    expect(editability({ username: "kim", role: "analyst" }, true, { ...model, latestStatus: "submitted" }).reason).toMatch(/waiting for review/);
    expect(editability({ username: "kim", role: "analyst" }, true, { ...model, latestStatus: "approved" }).reason).toMatch(/Create a new version/);
    expect(editability({ username: "root", role: "admin" }, true, { ...model, latestStatus: "rejected" }).canEdit).toBe(false);
  });
});
