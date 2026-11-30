import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** The deployment guide names settings and files. They must exist, or the guide misleads. */

const ROOT = resolve(import.meta.dirname, "..");
const read = (f: string) => readFileSync(resolve(ROOT, f), "utf8");
const guide = read("docs/DEPLOYMENT.md");

describe("deployment guide", () => {
  it("names every environment variable it tells people to set, and each is documented in .env.example or read by the server", () => {
    const example = read(".env.example");
    const serverSource = ["env.ts", "deps.ts", "auth.ts", "app.ts", "index.ts", "bootstrap.ts"].map((f) => read(`packages/server/src/${f}`)).join("\n");
    for (const name of ["COOKIE_SECURE", "TRUST_PROXY", "ALLOWED_ORIGINS", "DATABASE_URL", "REDIS_URL", "BOOTSTRAP_ADMIN_PASSWORD", "NODE_ENV"]) {
      expect(guide, name).toContain(`\`${name}\``);
      expect(example + serverSource, name).toContain(name);
    }
  });

  it("only names files that exist", () => {
    const missing: string[] = [];
    for (const m of guide.matchAll(/`((?:packages|tests|docs|scripts|\.github)\/[^`\s]+)`/g)) {
      const path = m[1]!.replace(/[/]$/, "");
      if (!existsSync(resolve(ROOT, path))) missing.push(path);
    }
    for (const file of ["Dockerfile", "docker-compose.yml", ".env.example"]) expect(existsSync(resolve(ROOT, file))).toBe(true);
    expect(missing).toEqual([]);
  });

  it("assigns every area to an owner, with account 4 for infrastructure", () => {
    const rows = guide.split("\n").filter((l) => /^\| .+ \| Account [1-4] \|/.test(l));
    expect(rows.length).toBeGreaterThanOrEqual(10);
    for (const area of ["CI pipeline", "CD pipeline", "AWS resources", "Cloudflare", "Secrets in the cloud"]) {
      const row = rows.find((r) => r.includes(area));
      expect(row, area).toBeDefined();
      expect(row, area).toMatch(/Account 4/);
    }
  });

  it("has the Cloudflare and AWS checklists, and the proxy count is explained", () => {
    expect(guide).toContain("## Cloudflare checklist");
    expect(guide).toContain("## AWS checklist");
    expect(guide).toContain("## CI/CD plan");
    expect(guide).toMatch(/Cache bypass for `\/api\/\*`/);
    expect(guide).toMatch(/Full \(strict\)/);
    expect((guide.match(/^- \[ \]/gm) ?? []).length).toBeGreaterThanOrEqual(18);
    expect(guide).not.toMatch(/^- \[x\]/im);
  });

  it("is linked from the README and from the ownership guide", () => {
    expect(read("README.md")).toContain("docs/DEPLOYMENT.md");
    expect(read("docs/ownership.md")).toContain("DEPLOYMENT.md");
  });

  it("passes the trusted-proxy setting on to the app container", () => {
    expect(read("docker-compose.yml")).toMatch(/TRUST_PROXY: \$\{TRUST_PROXY:-0\}/);
  });
});
