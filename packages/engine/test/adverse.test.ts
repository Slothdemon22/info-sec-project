import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ArchitectureModelSchema, type ArchitectureModel } from "@policytwin/shared";
import { findConflicts, generateThreats, validateModel } from "../src";

const load = (file: string): unknown => JSON.parse(readFileSync(join(__dirname, "../../../fixtures", file), "utf8"));
const parse = (file: string): ArchitectureModel => ArchitectureModelSchema.parse(load(file));
/** "RULE subject" pairs, so a test can say exactly what was reported and where. */
const found = (file: string) => generateThreats(parse(file)).map((t) => `${t.evidence.ruleId} ${t.subjectId}`);
const issues = (file: string) => validateModel(parse(file)).map((i) => `${i.code} ${i.subjectId ?? ""}`.trim());

describe("adverse fixtures report the specific problem, not just 'unsafe'", () => {
  it("adverse-unencrypted-pii: the login crosses a boundary over plain HTTP", () => {
    expect(found("adverse-unencrypted-pii.json")).toEqual(expect.arrayContaining(["STRIDE-ID-001 f1", "STRIDE-T-001 f1"]));
    expect(issues("adverse-unencrypted-pii.json")).toEqual([]);
  });

  it("adverse-no-authentication: both boundary crossings lack peer authentication", () => {
    expect(found("adverse-no-authentication.json")).toEqual(expect.arrayContaining(["STRIDE-S-001 f1", "STRIDE-S-001 f2"]));
    expect(found("adverse-no-authentication.json")).not.toContain("STRIDE-S-001 f3"); // same boundary
  });

  it("adverse-exposed-datastore: the restricted datastore has no controls at all", () => {
    expect(found("adverse-exposed-datastore.json")).toContain("STRIDE-ID-002 db");
    expect(found("adverse-exposed-datastore.json")).not.toContain("STRIDE-ID-002 cache"); // has a backup control
  });

  it("adverse-weak-process: the process without controls is flagged", () => {
    expect(found("adverse-weak-process.json")).toContain("STRIDE-E-001 worker");
    expect(found("adverse-weak-process.json")).not.toContain("STRIDE-E-001 api");
  });

  it("adverse-dangling: every structural error is named with its element", () => {
    expect(issues("adverse-dangling.json").sort()).toEqual([
      "DUPLICATE_FLOW f4",
      "EMPTY_BOUNDARY b2",
      "FLOW_DANGLING f2",
      "FLOW_SELF_LOOP f3",
      "ORPHAN_COMPONENT c",
      "UNKNOWN_BOUNDARY b",
    ]);
  });

  it("missing-boundary: no trust boundary and every component outside one", () => {
    expect(issues("missing-boundary.json")).toEqual(expect.arrayContaining(["NO_TRUST_BOUNDARY", "COMPONENT_NO_BOUNDARY user", "COMPONENT_NO_BOUNDARY web", "COMPONENT_NO_BOUNDARY db"]));
  });

  it("conflicting-controls: names both contradicting controls on each component", () => {
    const model = parse("conflicting-controls.json");
    const conflicts = model.components.flatMap((c) => findConflicts(c.controls).map((x) => `${c.id}: ${x.controlA} vs ${x.controlB}`));
    expect(conflicts).toEqual(["api: allow-all vs deny-all", "logs: plaintext-logging vs pii-redaction"]);
  });
});

describe("malformed and oversized input", () => {
  it("malformed.json fails with paths for each wrong field", () => {
    const result = ArchitectureModelSchema.safeParse(load("malformed.json"));
    expect(result.success).toBe(false);
    const paths = result.success ? [] : result.error.issues.map((i) => i.path.join("."));
    expect(paths).toEqual(expect.arrayContaining(["name", "boundaries", "flows"]));
  });

  it("oversized.json is rejected only because of its size", () => {
    const raw = load("oversized.json") as { components: unknown[] };
    expect(raw.components).toHaveLength(501);
    const result = ArchitectureModelSchema.safeParse(raw);
    expect(result.success).toBe(false);
    const messages = result.success ? [] : result.error.issues.map((i) => i.path.join("."));
    expect(messages).toEqual(["components"]);
    // With one component fewer it is a perfectly valid model.
    expect(ArchitectureModelSchema.safeParse({ ...raw, components: raw.components.slice(0, 500) }).success).toBe(true);
  });
});
