import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ArchitectureModelSchema } from "@policytwin/shared";
import { findConflicts, generateThreats, scoreThreats, validateModel } from "../src";

const DIR = join(__dirname, "../../../fixtures");
const manifest = JSON.parse(readFileSync(join(DIR, "manifest.json"), "utf8")) as {
  fixtures: Array<{ file: string; kind: "good" | "adverse" | "malformed"; summary: string }>;
};
const load = (file: string): unknown => JSON.parse(readFileSync(join(DIR, file), "utf8"));
const ofKind = (kind: string) => manifest.fixtures.filter((f) => f.kind === kind);

describe("fixture manifest", () => {
  it("lists every fixture file and nothing else", () => {
    const onDisk = readdirSync(DIR).filter((f) => f.endsWith(".json") && f !== "manifest.json").sort();
    expect(manifest.fixtures.map((f) => f.file).sort()).toEqual(onDisk);
  });

  it("describes each fixture and uses known kinds", () => {
    for (const f of manifest.fixtures) {
      expect(["good", "adverse", "malformed"]).toContain(f.kind);
      expect(f.summary.length).toBeGreaterThan(20);
    }
  });

  it("names good fixtures good-*.json", () => {
    for (const f of manifest.fixtures) expect(f.file.startsWith("good-")).toBe(f.kind === "good");
  });
});

describe("good fixtures", () => {
  it("has at least three, covering different architectures", () => {
    expect(ofKind("good").length).toBeGreaterThanOrEqual(3);
  });

  for (const f of ofKind("good")) {
    it(`${f.file} is valid, has no issues and produces no threats`, () => {
      const model = ArchitectureModelSchema.parse(load(f.file));
      expect(validateModel(model)).toEqual([]);
      const threats = generateThreats(model);
      expect(threats.map((t) => `${t.evidence.ruleId} ${t.subjectId}`)).toEqual([]);
      expect(scoreThreats(threats)).toEqual([]);
    });

    it(`${f.file} has trust boundaries, protected boundary crossings and controls on every process and datastore`, () => {
      const model = ArchitectureModelSchema.parse(load(f.file));
      expect(model.boundaries.length).toBeGreaterThanOrEqual(2);
      for (const flow of model.flows) {
        expect(flow.encrypted && flow.authenticated, `flow ${flow.id}`).toBe(true);
      }
      for (const c of model.components.filter((x) => x.type !== "external")) {
        expect(c.controls.length, `component ${c.id}`).toBeGreaterThan(0);
      }
    });
  }
});

describe("malformed fixtures", () => {
  for (const f of ofKind("malformed")) {
    it(`${f.file} is rejected by the schema`, () => {
      expect(ArchitectureModelSchema.safeParse(load(f.file)).success).toBe(false);
    });
  }
});

describe("adverse fixtures", () => {
  for (const f of ofKind("adverse")) {
    it(`${f.file} is schema-valid but reports something specific`, () => {
      const model = ArchitectureModelSchema.parse(load(f.file));
      const conflicts = model.components.flatMap((c) => findConflicts(c.controls));
      const findings = validateModel(model).length + generateThreats(model).length + conflicts.length;
      expect(findings).toBeGreaterThan(0);
    });
  }
});
