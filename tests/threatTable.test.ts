import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** The threat table is evidence, so it must not point at files that are not there. */

const ROOT = resolve(import.meta.dirname, "..");
const table = readFileSync(resolve(ROOT, "docs/threat-table.md"), "utf8");
const flowDoc = readFileSync(resolve(ROOT, "docs/security/DATA-FLOW.md"), "utf8");

const rows = table
  .split("\n")
  .filter((l) => /^\| \d+ \|/.test(l))
  .map((l) => l.split("|").slice(1, -1).map((c) => c.trim()));

describe("threat table", () => {
  it("has at least eight threats, numbered in order, each with every column filled", () => {
    expect(rows.length).toBeGreaterThanOrEqual(8);
    rows.forEach((r, i) => {
      expect(r).toHaveLength(6);
      expect(Number(r[0])).toBe(i + 1);
      for (const cell of r) expect(cell.length).toBeGreaterThan(0);
      expect(r.join(" ")).not.toMatch(/TODO/i);
    });
  });

  it("covers all six STRIDE categories", () => {
    const categories = new Set(rows.map((r) => r[2]!.toLowerCase()));
    for (const c of ["spoofing", "tampering", "repudiation", "information disclosure", "denial of service", "elevation of privilege"]) {
      expect(categories.has(c), c).toBe(true);
    }
  });

  it("names only files that exist, for both the mitigation and the evidence", () => {
    const missing: string[] = [];
    for (const r of rows) {
      for (const cell of [r[4]!, r[5]!]) {
        for (const m of cell.matchAll(/`([^`]+)`/g)) {
          if (!existsSync(resolve(ROOT, m[1]!))) missing.push(`threat ${r[0]}: ${m[1]}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it("gives every threat at least one test as evidence", () => {
    for (const r of rows) expect(r[5], `threat ${r[0]}`).toMatch(/test\.ts/);
  });
});

describe("data-flow document", () => {
  it("has a diagram, a flow table and the trust boundaries", () => {
    expect(flowDoc).toContain("```mermaid");
    expect(flowDoc).toMatch(/## Flows/);
    expect(flowDoc).toMatch(/## Trust boundaries/);
    for (const n of [1, 2, 3, 4]) expect(flowDoc).toContain(`Boundary ${n}`);
  });

  it("is linked from the threat table", () => {
    expect(table).toContain("security/DATA-FLOW.md");
    expect(existsSync(resolve(ROOT, "docs/security/DATA-FLOW.md"))).toBe(true);
  });

  it("closes every Mermaid block", () => {
    expect((flowDoc.match(/```/g) ?? []).length % 2).toBe(0);
  });
});
