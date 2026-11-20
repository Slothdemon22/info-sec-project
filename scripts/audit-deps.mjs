#!/usr/bin/env node
// Owner: account 4. Dependency audit with a written policy: high and critical advisories fail the
// build unless someone has recorded why they are accepted, and every exception expires.
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

const RANK = { info: 0, low: 1, moderate: 2, high: 3, critical: 4 };
export const FAIL_AT = "high";

/**
 * report: the JSON from `npm audit --json`.
 * allow:  [{ package, reason, until: "YYYY-MM-DD" }], from .audit-allow.json.
 * Returns what to show and whether the build should fail.
 */
export function evaluateAudit(report, allow = [], now = new Date()) {
  const problems = [];
  const accepted = [];
  const expired = [];
  const today = now.toISOString().slice(0, 10);

  for (const entry of allow) {
    if (!entry.package || !entry.reason || !/^\d{4}-\d{2}-\d{2}$/.test(entry.until ?? "")) {
      problems.push(`Exception for "${entry.package ?? "?"}" needs a package, a reason and an until date (YYYY-MM-DD).`);
    } else if (entry.until < today) {
      expired.push(entry.package);
    }
  }

  const live = new Map(allow.filter((e) => e.until >= today && e.reason).map((e) => [e.package, e]));
  const found = Object.entries(report.vulnerabilities ?? {});
  for (const [name, v] of found) {
    if ((RANK[v.severity] ?? 0) < RANK[FAIL_AT]) continue;
    if (live.has(name)) accepted.push(`${name} (${v.severity}): ${live.get(name).reason}`);
    else problems.push(`${name} has a ${v.severity} advisory${v.fixAvailable ? " and a fix is available" : ""}.`);
  }
  for (const name of expired) problems.push(`The exception for ${name} has expired. Fix it or renew it with a reason.`);

  const counts = report.metadata?.vulnerabilities ?? {};
  return { ok: problems.length === 0, problems, accepted, counts };
}

function main() {
  let text;
  try {
    text = execFileSync("npm", ["audit", "--json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch (err) {
    text = err.stdout?.toString() ?? ""; // npm audit exits non-zero when it finds something
  }
  if (!text) {
    console.error("npm audit gave no answer (offline?). Not treating that as a pass.");
    return 2;
  }
  const allow = existsSync(".audit-allow.json") ? JSON.parse(readFileSync(".audit-allow.json", "utf8")) : [];
  const result = evaluateAudit(JSON.parse(text), allow);
  console.log(`Advisories: ${JSON.stringify(result.counts)}`);
  for (const a of result.accepted) console.log(`  accepted: ${a}`);
  for (const p of result.problems) console.error(`  FAIL: ${p}`);
  return result.ok ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main());
