import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ArchitectureModelSchema } from "@policytwin/shared";
import {
  RULES, RULESET_MANIFEST, RULESET_VERSION, buildManifest, canonicalJson, rulesetHash, rulesetId, sha256Hex,
} from "../src";
import { behaviourFingerprints } from "./behaviour";

const GOLDEN = JSON.parse(readFileSync(join(__dirname, "golden/ruleset.json"), "utf8")) as { version: string; hash: string; behaviour: Record<string, string> };
const FIXTURES_DIR = join(__dirname, "../../../fixtures");

describe("canonicalJson", () => {
  it("sorts keys at every level and ignores insertion order", () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: null } })).toBe('{"a":{"c":null,"d":[3,{"y":2,"z":1}]},"b":1}');
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
  });
  it("drops undefined values and keeps arrays in order", () => {
    expect(canonicalJson({ a: undefined, b: 1 })).toBe('{"b":1}');
    expect(canonicalJson([2, 1])).not.toBe(canonicalJson([1, 2]));
  });
});

describe("sha256Hex", () => {
  it("matches the known SHA-256 of 'abc' and of the empty string", async () => {
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(await sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });
});

describe("manifest contents", () => {
  const m = RULESET_MANIFEST;

  it("carries the rule set version", () => {
    expect(m.version).toBe(RULESET_VERSION);
    expect(m.version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("lists every rule exactly once, sorted by id, with its description and recommended controls", () => {
    expect(m.rules.map((r) => r.id)).toEqual(RULES.map((r) => r.id).sort());
    for (const r of m.rules) {
      expect(r.summary.length).toBeGreaterThan(20);
      expect(r.recommendedControls.length).toBeGreaterThan(0);
      expect(["flow", "component"]).toContain(r.scope);
    }
  });

  it("includes every parameter that changes a result", () => {
    const p = m.parameters;
    expect(Object.keys(p.controlLists).sort()).toEqual(["atRest", "audit", "availability", "denialOfService", "integrity", "privilege"]);
    expect(p.hubThreshold).toBe(3);
    expect(p.impactByClassification).toEqual({ public: 2, internal: 3, confidential: 4, restricted: 5 });
    expect(p.impactFloorByClassification).toEqual({ public: 3, internal: 3, confidential: 4, restricted: 5 });
    expect(p.maxResidualReduction).toBe(0.8);
    expect(p.defaultThresholds).toEqual({ medium: 6, high: 12, critical: 20 });
    expect(Object.keys(p.controlEffects).length).toBeGreaterThanOrEqual(20);
    expect(p.defaultConflictRules.length).toBeGreaterThanOrEqual(5);
  });

  it("is rebuilt identically every time", () => {
    expect(buildManifest()).toEqual(RULESET_MANIFEST);
  });
});

describe("rulesetHash", () => {
  it("is a stable 64-character hex string", async () => {
    const [a, b] = [await rulesetHash(), await rulesetHash()];
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toBe(b);
  });

  it("changes when a rule, a parameter, the version or a control effect changes", async () => {
    const base = await rulesetHash();
    const variants = [
      (m: ReturnType<typeof buildManifest>) => void (m.version = "9.9.9"),
      (m: ReturnType<typeof buildManifest>) => void (m.rules[0] = { ...m.rules[0]!, summary: m.rules[0]!.summary + "!" }),
      (m: ReturnType<typeof buildManifest>) => void m.rules.pop(),
      (m: ReturnType<typeof buildManifest>) => void (m.parameters.hubThreshold = 4),
      (m: ReturnType<typeof buildManifest>) => void (m.parameters.defaultThresholds.critical = 21),
      (m: ReturnType<typeof buildManifest>) => void m.parameters.controlLists.audit?.push("extra-control"),
      (m: ReturnType<typeof buildManifest>) => void (m.parameters.controlEffects.mfa = { Spoofing: 0.6 }),
      (m: ReturnType<typeof buildManifest>) => void m.parameters.defaultConflictRules.pop(),
      (m: ReturnType<typeof buildManifest>) => void (m.parameters.maxResidualReduction = 0.9),
    ];
    const seen = new Set([base]);
    for (const change of variants) {
      const copy = structuredClone(buildManifest());
      change(copy);
      const h = await rulesetHash(copy);
      expect(seen.has(h)).toBe(false);
      seen.add(h);
    }
  });

  it("does not depend on key order", async () => {
    const m = buildManifest();
    const reordered = { parameters: m.parameters, rules: m.rules, version: m.version } as typeof m;
    expect(await rulesetHash(reordered)).toBe(await rulesetHash(m));
  });

  it("makes a short id of the form version+hash prefix", async () => {
    const id = await rulesetId();
    expect(id).toBe(`${RULESET_VERSION}+${(await rulesetHash()).slice(0, 12)}`);
    expect(id).toMatch(/^\d+\.\d+\.\d+\+[0-9a-f]{12}$/);
  });
});

describe("golden record (reproducibility guard)", () => {
  const HOW = "If this was intentional: bump RULESET_VERSION in packages/engine/src/stride.ts, then run `npm run golden -w @policytwin/engine` and commit test/golden/ruleset.json.";

  it("records the current rule set version", () => {
    expect(GOLDEN.version, `The rule set version changed without updating the golden record. ${HOW}`).toBe(RULESET_VERSION);
  });

  it("has a manifest hash that matches, so no rule or parameter changed without a new version", async () => {
    expect(await rulesetHash(), `A rule or parameter changed but the version stayed ${RULESET_VERSION}. ${HOW}`).toBe(GOLDEN.hash);
  });

  it("has the same behaviour on every fixture, so no rule logic changed without a new version", async () => {
    const files = readdirSync(FIXTURES_DIR).filter((f) => f.endsWith(".json") && f !== "manifest.json").sort();
    const models = files.flatMap((file) => {
      const parsed = ArchitectureModelSchema.safeParse(JSON.parse(readFileSync(join(FIXTURES_DIR, file), "utf8")));
      return parsed.success ? [{ file, model: parsed.data }] : [];
    });
    const now = await behaviourFingerprints(models);
    expect(Object.keys(now).sort(), "The set of fixtures changed. Regenerate the golden record with `npm run golden -w @policytwin/engine` (adding or removing a fixture needs no version bump).").toEqual(Object.keys(GOLDEN.behaviour).sort());
    for (const [file, fingerprint] of Object.entries(now)) {
      expect(fingerprint, `Rule behaviour on ${file} changed but the version stayed ${RULESET_VERSION}. ${HOW}`).toBe(GOLDEN.behaviour[file]);
    }
  });

  it("really notices a behaviour change (the guard itself works)", async () => {
    const files = readdirSync(FIXTURES_DIR).filter((f) => f === "adverse-weak-process.json");
    const model = ArchitectureModelSchema.parse(JSON.parse(readFileSync(join(FIXTURES_DIR, files[0]!), "utf8")));
    const original = await behaviourFingerprints([{ file: "x", model }]);
    const changed = await behaviourFingerprints([{ file: "x", model: { ...model, components: model.components.map((c) => (c.id === "worker" ? { ...c, controls: ["least-privilege"] } : c)) } }]);
    expect(changed.x).not.toBe(original.x);
  });
});
