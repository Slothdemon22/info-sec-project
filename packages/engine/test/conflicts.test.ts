import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ArchitectureModelSchema } from "@policytwin/shared";
import {
  ConflictRulesSchema, DEFAULT_CONFLICT_RULES, MAX_CONFLICT_RULES, findAllConflicts, findConflicts, findControlContradictions,
  parseConflictRules, resolveConflictRules,
} from "../src";
import { build } from "./helpers";

const fixture = (file: string) => ArchitectureModelSchema.parse(JSON.parse(readFileSync(join(__dirname, "../../../fixtures", file), "utf8")));

describe("default conflict rules", () => {
  it("are themselves valid", () => {
    expect(ConflictRulesSchema.safeParse(DEFAULT_CONFLICT_RULES).success).toBe(true);
    expect(DEFAULT_CONFLICT_RULES.length).toBeGreaterThanOrEqual(5);
  });
});

describe("findConflicts", () => {
  it("finds each contradictory pair", () => {
    expect(findConflicts(["allow-all", "deny-all"])).toEqual([{ controlA: "allow-all", controlB: "deny-all", reason: "Allow-all and deny-all policies contradict each other." }]);
    expect(findConflicts(["http-only", "tls"])).toHaveLength(1);
    expect(findConflicts(["no-auth", "mfa"])).toHaveLength(1);
    expect(findConflicts(["unencrypted-storage", "encryption-at-rest"])).toHaveLength(1);
  });

  it("matches a pair in either order and ignores repeats", () => {
    expect(findConflicts(["deny-all", "allow-all"])).toHaveLength(1);
    expect(findConflicts(["allow-all", "allow-all", "deny-all", "deny-all"])).toHaveLength(1);
  });

  it("reports several conflicts at once, in rule order", () => {
    const found = findConflicts(["pii-redaction", "tls", "plaintext-logging", "http-only"]);
    expect(found.map((c) => `${c.controlA}/${c.controlB}`)).toEqual(["plaintext-logging/pii-redaction", "http-only/tls"]);
  });

  it("finds nothing among harmless controls, or with only one side of a pair", () => {
    expect(findConflicts(["mfa", "tls", "waf"])).toEqual([]);
    expect(findConflicts(["allow-all"])).toEqual([]);
    expect(findConflicts([])).toEqual([]);
  });

  it("is case-sensitive, because control ids are lowercase", () => {
    expect(findConflicts(["ALLOW-ALL", "DENY-ALL"])).toEqual([]);
  });

  it("uses a custom list instead of the defaults", () => {
    const custom = [{ a: "cache", b: "no-store", reason: "Caching contradicts no-store." }];
    expect(findConflicts(["cache", "no-store"], custom)).toEqual([{ controlA: "cache", controlB: "no-store", reason: "Caching contradicts no-store." }]);
    expect(findConflicts(["allow-all", "deny-all"], custom)).toEqual([]);
    expect(findConflicts(["allow-all", "deny-all"], [])).toEqual([]);
  });
});

describe("parseConflictRules", () => {
  const rule = (a: string, b: string, reason = "They cannot both hold.") => ({ a, b, reason });

  it("accepts valid lists, including an empty one", () => {
    expect(parseConflictRules([])).toEqual({ ok: true, rules: [] });
    expect(parseConflictRules([rule("a-control", "b-control")]).ok).toBe(true);
    expect(parseConflictRules(DEFAULT_CONFLICT_RULES).ok).toBe(true);
  });

  it("rejects bad shapes and bad entries with a path and rule name", () => {
    const cases: Array<[unknown, RegExp]> = [
      [undefined, /rules/],
      [null, /rules/],
      ["allow-all,deny-all", /rules/],
      [{ a: "x", b: "y" }, /rules/],
      [[rule("x", "x")], /0\.b.*itself/],
      [[rule("x", "y"), rule("y", "x")], /1.*already listed/],
      [[rule("x", "y"), rule("x", "y")], /1.*already listed/],
      [[rule("Upper", "y")], /0\.a/],
      [[rule("has space", "y")], /0\.a/],
      [[rule("x", "y'; DROP TABLE")], /0\.b/],
      [[rule("x".repeat(65), "y")], /0\.a/],
      [[rule("x", "y", "no")], /0\.reason/],
      [[rule("x", "y", "r".repeat(201))], /0\.reason/],
      [[{ a: "x", b: "y" }], /0\.reason/],
      [[{ a: "x", b: "y", reason: "long enough", extra: 1 }], /./],
      [[null], /0/],
      [[1, 2], /0/],
    ];
    for (const [input, pattern] of cases) {
      const result = parseConflictRules(input);
      expect(result.ok, JSON.stringify(input)).toBe(false);
      if (!result.ok) expect(result.errors.join(" "), JSON.stringify(input)).toMatch(pattern);
    }
  });

  it("limits the list size", () => {
    const many = Array.from({ length: MAX_CONFLICT_RULES + 1 }, (_, i) => rule(`left-${i}`, `right-${i}`));
    expect(parseConflictRules(many.slice(0, MAX_CONFLICT_RULES)).ok).toBe(true);
    expect(parseConflictRules(many).ok).toBe(false);
  });

  it("never echoes a rejected value", () => {
    const result = parseConflictRules([rule("Secret-Value-123", "y")]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join(" ")).not.toContain("Secret-Value-123");
  });
});

describe("resolveConflictRules", () => {
  it("uses a valid list and the defaults for anything else", () => {
    const custom = [{ a: "x", b: "y", reason: "Cannot both hold." }];
    expect(resolveConflictRules(custom)).toEqual({ rules: custom, source: "config" });
    expect(resolveConflictRules("bad")).toEqual({ rules: DEFAULT_CONFLICT_RULES, source: "default" });
    expect(resolveConflictRules([{ a: "x", b: "x", reason: "nope nope" }]).source).toBe("default");
  });
});

describe("findAllConflicts", () => {
  it("names the component of each conflict", () => {
    const found = findAllConflicts(fixture("conflicting-controls.json"));
    expect(found.map((c) => `${c.componentId}: ${c.controlA} vs ${c.controlB}`)).toEqual(["api: allow-all vs deny-all", "logs: plaintext-logging vs pii-redaction"]);
  });
  it("finds none in the good fixtures", () => {
    for (const f of ["good-architecture.json", "good-microservices.json", "good-iot.json"]) expect(findAllConflicts(fixture(f)), f).toEqual([]);
  });
  it("honours a custom list", () => {
    expect(findAllConflicts(fixture("conflicting-controls.json"), [])).toEqual([]);
  });
});

describe("findControlContradictions", () => {
  it("flags tls on a component with an unencrypted flow", () => {
    const m = build([{ id: "a", controls: ["tls"] }, { id: "b" }], [{ id: "f", from: "a", to: "b", encrypted: false }]);
    expect(findControlContradictions(m)).toEqual([{ componentId: "a", flowId: "f", control: "tls", reason: '"a" claims tls, but flow f is marked unencrypted.' }]);
  });
  it("checks both ends of the flow", () => {
    const m = build([{ id: "a" }, { id: "b", controls: ["mtls"] }], [{ id: "f", from: "a", to: "b", encrypted: false, authenticated: false }]);
    expect(findControlContradictions(m).map((c) => `${c.componentId} ${c.control} ${c.reason.includes("unauthenticated") ? "auth" : "enc"}`).sort()).toEqual(["b mtls auth", "b mtls enc"]);
  });
  it("finds nothing when the claims match the flows", () => {
    const m = build([{ id: "a", controls: ["tls", "mtls"] }, { id: "b" }], [{ id: "f", from: "a", to: "b" }]);
    expect(findControlContradictions(m)).toEqual([]);
  });
  it("finds nothing in any good fixture", () => {
    for (const f of ["good-architecture.json", "good-microservices.json", "good-iot.json"]) expect(findControlContradictions(fixture(f)), f).toEqual([]);
  });
  it("copes with flows that point at components that do not exist", () => {
    const m = build([{ id: "a", controls: ["tls"] }], [{ id: "f", from: "a", to: "ghost", encrypted: false }]);
    expect(findControlContradictions(m)).toHaveLength(1);
  });
});
