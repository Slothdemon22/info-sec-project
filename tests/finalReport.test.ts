import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** The final report is a set of claims. Each claim must point at something that exists, and the numbers must match the measured results. */

const ROOT = resolve(import.meta.dirname, "..");
const REPORT = resolve(ROOT, "docs/report/FINAL-REPORT.md");
const text = readFileSync(REPORT, "utf8");
const results = JSON.parse(readFileSync(resolve(ROOT, "docs/evidence/results.json"), "utf8")) as {
  tests: { failed: number };
  evaluation: { precision: number; recall: number; tp: number; fp: number; fn: number; falsePositivesOnGoodModels: number };
};

const claimRows = text.split("\n").filter((l) => /^\| (C|S|Q)\d+ \|/.test(l));

describe("claims", () => {
  it("has the functional, security and quality claims, numbered without gaps", () => {
    for (const prefix of ["C", "S", "Q"]) {
      const ids = claimRows.filter((r) => r.startsWith(`| ${prefix}`)).map((r) => Number(/^\| [CSQ](\d+)/.exec(r)![1]));
      expect(ids.length, prefix).toBeGreaterThanOrEqual(4);
      expect(ids).toEqual(ids.map((_, i) => i + 1));
    }
  });

  it("gives every claim at least one test file or document as evidence", () => {
    for (const row of claimRows) {
      const cells = row.split("|").map((c) => c.trim());
      const evidence = cells[3] ?? "";
      expect(evidence, row.slice(0, 40)).toMatch(/`[^`]+\.(test\.tsx?|e2e\.ts|md|yml|toml)`|\]\([^)]+\.(md|png)\)/);
    }
  });

  it("names only files that exist", () => {
    const missing: string[] = [];
    for (const m of text.matchAll(/`((?:packages|tests|docs|scripts|\.github)\/[^`\s]+|\.gitleaks\.toml)`/g)) {
      if (!existsSync(resolve(ROOT, m[1]!))) missing.push(m[1]!);
    }
    expect(missing).toEqual([]);
  });
});

describe("links and pictures", () => {
  it("resolves every relative link and image", () => {
    const broken: string[] = [];
    for (const m of text.matchAll(/!?\[[^\]]*\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
      const target = m[1]!;
      if (/^[a-z]+:/i.test(target)) continue;
      if (!existsSync(resolve(dirname(REPORT), target))) broken.push(target);
    }
    expect(broken).toEqual([]);
  });

  it("shows real PNG screenshots", () => {
    const shots = [...text.matchAll(/\]\((screenshots\/[^)]+\.png)\)/g)].map((m) => m[1]!);
    expect(new Set(shots).size).toBeGreaterThanOrEqual(10);
    for (const s of new Set(shots)) {
      const buf = readFileSync(resolve(dirname(REPORT), s));
      expect(buf.subarray(0, 8).toString("hex"), s).toBe("89504e470d0a1a0a");
      expect(statSync(resolve(dirname(REPORT), s)).size, s).toBeGreaterThan(5_000);
    }
  });
});

describe("numbers", () => {
  it("quote the measured precision and recall", () => {
    const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
    expect(text).toContain(`${pct(results.evaluation.precision)} precision`);
    expect(text).toContain(`${pct(results.evaluation.recall)} recall`);
    expect(text).toContain(`${results.evaluation.tp} of the ${results.evaluation.tp + results.evaluation.fn} findings`);
    expect(text).toContain(`${results.evaluation.fp} warnings nobody asked for`);
    expect(results.evaluation.falsePositivesOnGoodModels).toBe(0);
    expect(results.tests.failed).toBe(0);
  });
});

describe("release checklist", () => {
  const list = readFileSync(resolve(ROOT, "docs/RELEASE-CHECKLIST.md"), "utf8");
  const scripts = (JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;

  it("has items under every heading, none already ticked", () => {
    for (const h of ["## Code and tests", "## Security", "## Evidence and documents", "## Packaging and recovery", "## Release"]) expect(list).toContain(h);
    expect((list.match(/^- \[ \]/gm) ?? []).length).toBeGreaterThanOrEqual(20);
    expect(list).not.toMatch(/^- \[x\]/im);
  });

  it("only asks for commands that exist", () => {
    for (const m of list.matchAll(/`npm run ([a-z:-]+)`/g)) expect(scripts[m[1]!], m[1]).toBeDefined();
  });
});
