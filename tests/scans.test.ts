import { describe, expect, it } from "vitest";
// @ts-expect-error plain JavaScript helpers without types
import { checkText, RULES, ALLOWED, trackedFiles } from "../scripts/static-checks.mjs";
// @ts-expect-error plain JavaScript helpers without types
import { evaluateAudit } from "../scripts/audit-deps.mjs";
// @ts-expect-error plain JavaScript helpers without types
import { findSecrets, trackedFiles as secretFiles } from "../scripts/scan-secrets.mjs";
import { readFileSync } from "node:fs";

type Hit = { rule: string; line: number };
const rules = (file: string, text: string) => (checkText(file, text) as Hit[]).map((h) => h.rule);
const SERVER = "packages/server/src/x.ts";
const WEB = "packages/web/src/x.tsx";

describe("static checks catch what they are for", () => {
  it("SQL built from variables, but not from constants or parameters", () => {
    expect(rules(SERVER, "db.query(`SELECT * FROM users WHERE name = '${name}'`);")).toContain("sql-built-from-text");
    expect(rules(SERVER, "db.query(`SELECT ${COLUMNS} FROM users WHERE id = $1`, [id]);")).toEqual([]);
    expect(rules(SERVER, 'db.query("SELECT * FROM t WHERE id = " + id);')).toContain("sql-concatenated");
    expect(rules(SERVER, 'db.query("SELECT * FROM t WHERE id = $1", [id]);')).toEqual([]);
  });
  it("dynamic code, shell access, raw HTML, TLS checks off", () => {
    expect(rules(SERVER, "eval(code)")).toContain("dynamic-code");
    expect(rules(SERVER, 'setTimeout("run()", 5)')).toContain("dynamic-code");
    expect(rules(SERVER, 'import { exec } from "node:child_process";')).toContain("shell-access");
    expect(rules(WEB, "<div dangerouslySetInnerHTML={{ __html: x }} />")).toContain("raw-html");
    expect(rules(WEB, "el.innerHTML = text;")).toContain("raw-html");
    expect(rules(SERVER, "new Agent({ rejectUnauthorized: false })")).toContain("tls-checks-off");
  });
  it("weak randomness, secrets in logs, bad cookies and CORS", () => {
    expect(rules(SERVER, "const id = Math.random();")).toContain("weak-random-for-secrets");
    expect(rules(SERVER, "console.log(password);")).toContain("secret-in-log");
    expect(rules(SERVER, 'console.log("the password policy failed");')).toEqual([]);
    expect(rules(SERVER, 'res.cookie("sid", sid);')).toContain("cookie-without-flags");
    expect(rules(SERVER, 'res.cookie("sid", sid, {\n httpOnly: true,\n sameSite: "strict",\n});')).toEqual([]);
    expect(rules(SERVER, 'res.setHeader("Access-Control-Allow-Origin", "*");')).toContain("wildcard-cors");
  });
  it("lets a reviewed line through when it says so, and only for the file and rule listed", () => {
    expect(rules(SERVER, "const x = Math.random(); // static-check: allow")).toEqual([]);
    expect(rules("packages/server/src/passwords.ts", "Math.random()")).toEqual([]);
    expect(ALLOWED.every((a: { reason: string }) => a.reason.length > 20)).toBe(true);
    expect(RULES.length).toBeGreaterThanOrEqual(10);
  });
  it("leaves test and script files alone, where fake data is expected", () => {
    expect(rules("packages/server/test/x.test.ts", "db.query(`${x}`); Math.random(); eval(a)")).toEqual([]);
  });
});

describe("the repository itself is clean", () => {
  it("passes every static check", () => {
    const files = (trackedFiles() as string[]).filter((f) => /\.(ts|tsx|mjs|js)$/.test(f));
    expect(files.length).toBeGreaterThan(100);
    const hits = files.flatMap((f) => {
      try {
        return (checkText(f, readFileSync(f, "utf8")) as Array<Hit & { file: string }>).map((h) => `${h.file}:${h.line} ${h.rule}`);
      } catch {
        return [];
      }
    });
    expect(hits).toEqual([]);
  });

  it("holds no credential in any tracked file", () => {
    const hits = (secretFiles() as string[]).flatMap((f) => {
      try {
        const buf = readFileSync(f);
        return buf.includes(0) ? [] : (findSecrets(buf.toString("utf8"), f) as Array<{ file: string; line: number; rule: string }>).map((h) => `${h.file}:${h.line} ${h.rule}`);
      } catch {
        return [];
      }
    });
    expect(hits).toEqual([]);
  });
});

describe("dependency audit policy", () => {
  const report = (vulns: Record<string, string>) => ({
    metadata: { vulnerabilities: { high: Object.values(vulns).filter((v) => v === "high").length } },
    vulnerabilities: Object.fromEntries(Object.entries(vulns).map(([name, severity]) => [name, { severity, fixAvailable: true }])),
  });
  const now = new Date("2026-11-28T10:00:00Z");

  it("passes with no advisories and with only low or moderate ones", () => {
    expect(evaluateAudit(report({}), [], now).ok).toBe(true);
    expect(evaluateAudit(report({ a: "low", b: "moderate" }), [], now).ok).toBe(true);
  });
  it("fails on high and critical advisories and says which package", () => {
    const r = evaluateAudit(report({ left: "high", pad: "critical" }), [], now);
    expect(r.ok).toBe(false);
    expect(r.problems.join(" ")).toMatch(/left has a high/);
    expect(r.problems.join(" ")).toMatch(/pad has a critical/);
  });
  it("accepts a recorded exception until it expires, then fails again", () => {
    const allow = [{ package: "left", reason: "Only used in a build script; fix lands next sprint", until: "2026-12-31" }];
    const live = evaluateAudit(report({ left: "high" }), allow, now);
    expect(live.ok).toBe(true);
    expect(live.accepted[0]).toMatch(/left \(high\): Only used/);
    const expired = evaluateAudit(report({ left: "high" }), allow, new Date("2027-01-02T00:00:00Z"));
    expect(expired.ok).toBe(false);
    expect(expired.problems.join(" ")).toMatch(/expired/);
  });
  it("rejects an exception with no reason or no end date", () => {
    expect(evaluateAudit(report({}), [{ package: "x", reason: "", until: "2026-12-31" }], now).ok).toBe(false);
    expect(evaluateAudit(report({}), [{ package: "x", reason: "because", until: "someday" }], now).ok).toBe(false);
  });
  it("ships with no exceptions at all", () => {
    expect(JSON.parse(readFileSync(".audit-allow.json", "utf8"))).toEqual([]);
  });
});
