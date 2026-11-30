#!/usr/bin/env node
// Owner: account 4. Looks for secrets in the files about to be committed (or in the files given on
// the command line). Fast and offline; the CI job runs gitleaks as a second, broader check.
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync, statSync } from "node:fs";

/** Patterns that are almost never anything but a real credential. */
export const PATTERNS = [
  { name: "GitHub token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/ },
  { name: "GitHub fine-grained token", re: /\bgithub_pat_[A-Za-z0-9_]{40,}\b/ },
  { name: "AWS access key id", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { name: "Private key", re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/ },
  { name: "Slack token", re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { name: "Database URL with password", re: /\b(?:postgres(?:ql)?|mysql|mongodb|redis):\/\/(?![^\s@/]*\$\{)[^\s:@/]+:(?!\$|ci-only-password|password|changeme|change-me|example)[^\s@/]{6,}@/ },
];

/** Paths that may hold fake values on purpose. */
const SKIP = [/^package-lock\.json$/, /^fixtures\//, /\.(png|jpg|jpeg|gif|webp|ico|pdf|woff2?)$/i];

/** Returns one entry per suspicious line. The matched text is never included, so a log never leaks it. */
export function findSecrets(text, file = "") {
  if (SKIP.some((s) => s.test(file))) return [];
  const found = [];
  text.split("\n").forEach((line, i) => {
    if (line.includes("scan-secrets: allow")) return;
    for (const p of PATTERNS) if (p.re.test(line)) found.push({ file, line: i + 1, rule: p.name });
  });
  return found;
}

export function stagedFiles() {
  const out = execFileSync("git", ["diff", "--cached", "--name-only", "--diff-filter=ACM", "-z"], { encoding: "utf8" });
  return out.split("\0").filter(Boolean);
}

export function trackedFiles() {
  return execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
}

function main(argv) {
  const files = argv[0] === "--tracked" ? trackedFiles() : argv.length > 0 ? argv : stagedFiles();
  const hits = [];
  for (const f of files) {
    if (!existsSync(f) || !statSync(f).isFile() || statSync(f).size > 2_000_000) continue;
    const buf = readFileSync(f);
    if (buf.includes(0)) continue; // binary
    hits.push(...findSecrets(buf.toString("utf8"), f));
  }
  if (hits.length === 0) return 0;
  console.error("Possible secrets found. Nothing was committed.");
  for (const h of hits) console.error(`  ${h.file}:${h.line}  ${h.rule}`);
  console.error('If a line is a fake value on purpose, add "scan-secrets: allow" in a comment on it.');
  return 1;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main(process.argv.slice(2)));
