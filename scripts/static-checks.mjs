#!/usr/bin/env node
// Owner: account 4. Project-specific static checks that a generic linter does not know about.
// Fast, offline and strict; CodeQL runs in CI as the broader, second opinion.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

/** Each rule has a name, the files it applies to, and a function that returns offending line numbers. */
export const RULES = [
  {
    name: "sql-built-from-text",
    why: "Values must go through query parameters ($1, $2) so input can never become SQL.",
    files: /^packages\/server\/src\/.*\.ts$/,
    // Interpolating a module constant such as ${COLUMNS} is fine. Anything else (a variable, a call) is not.
    find: (text) => {
      const lines = [];
      for (const m of text.matchAll(/\.query(?:<[^>]*>)?\(\s*`([^`]*)`/g)) {
        const exprs = [...m[1].matchAll(/\$\{([^}]*)\}/g)].map((e) => e[1].trim());
        if (exprs.some((e) => !/^[A-Z][A-Z0-9_]*$/.test(e))) lines.push(text.slice(0, m.index).split("\n").length);
      }
      return lines;
    },
  },
  {
    name: "sql-concatenated",
    why: "Concatenating into a query string invites injection.",
    files: /^packages\/server\/src\/.*\.ts$/,
    find: (text) => lineNumbers(text, /\.query(?:<[^>]*>)?\(\s*(?:"[^"]*"|'[^']*')\s*\+/g),
  },
  {
    name: "dynamic-code",
    why: "eval, new Function and string timers run text as code.",
    files: /^packages\/[^/]+\/src\/.*\.(ts|tsx)$/,
    find: (text) => lineNumbers(text, /\beval\s*\(|\bnew Function\s*\(|\bset(?:Timeout|Interval)\s*\(\s*["'`]/g),
  },
  {
    name: "shell-access",
    why: "Nothing in the application should start other programs.",
    files: /^packages\/(server|engine|shared|web)\/src\/.*\.(ts|tsx)$/,
    find: (text) => lineNumbers(text, /child_process|\bexecSync\b|\bspawnSync\b/g),
  },
  {
    name: "raw-html",
    why: "Text must reach the page as text. Raw HTML is how script gets in.",
    files: /^packages\/web\/src\/.*\.(ts|tsx)$/,
    find: (text) => lineNumbers(text, /dangerouslySetInnerHTML|\.innerHTML\s*=|insertAdjacentHTML|document\.write\(/g),
  },
  {
    name: "tls-checks-off",
    why: "Turning off certificate checks removes the point of TLS.",
    files: /^(packages|scripts)\/.*\.(ts|tsx|mjs|js)$/,
    find: (text) => lineNumbers(text, /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED/g),
  },
  {
    name: "weak-random-for-secrets",
    why: "Math.random is predictable. Ids, tokens and salts come from node:crypto.",
    files: /^packages\/(server|shared)\/src\/.*\.ts$/,
    find: (text) => lineNumbers(text, /Math\.random\s*\(/g),
  },
  {
    name: "secret-in-log",
    why: "Passwords, tokens and cookies must never be printed.",
    files: /^packages\/server\/src\/.*\.ts$/,
    // Words inside a message are fine; a variable with such a name being printed is not.
    find: (text) => {
      const code = stripStrings(text);
      const lines = [];
      for (const m of code.matchAll(/console\.(?:log|info|warn|error)\(([^;]*)\)/g)) {
        if (/\b(?:password|passwd|token|secret|cookie|authorization|csrf)\w*\b/i.test(m[1])) lines.push(code.slice(0, m.index).split("\n").length);
      }
      return lines;
    },
  },
  {
    name: "cookie-without-flags",
    why: "A cookie set by hand must say HttpOnly and SameSite.",
    files: /^packages\/server\/src\/.*\.ts$/,
    find: (text) => {
      const lines = [];
      for (const m of text.matchAll(/res\.cookie\(([\s\S]*?)\);/g)) {
        if (!/httpOnly\s*:\s*true/.test(m[1]) || !/sameSite\s*:/.test(m[1])) lines.push(text.slice(0, m.index).split("\n").length);
      }
      return lines;
    },
  },
  {
    name: "wildcard-cors",
    why: "The API is same-origin only. There must be no CORS wildcard.",
    files: /^packages\/server\/src\/.*\.ts$/,
    find: (text) => lineNumbers(text, /Access-Control-Allow-Origin|\bcors\s*\(/g),
  },
];

/** Reviewed exceptions: file and rule, with the reason. Anything not listed here fails. */
export const ALLOWED = [
  { file: "packages/server/src/passwords.ts", rule: "weak-random-for-secrets", reason: "Only makes a throwaway dummy hash so unknown users cost the same time; it is never a secret." },
];

/** The same text with the inside of every string literal emptied, keeping line numbers. */
function stripStrings(text) {
  return text.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, (m) => m[0] + m.slice(1, -1).replace(/[^\n]/g, "") + m.at(-1));
}

function lineNumbers(text, re) {
  const lines = [];
  for (const m of text.matchAll(re)) lines.push(text.slice(0, m.index).split("\n").length);
  return lines;
}

/** Runs every rule over one file's text. Lines carrying "static-check: allow" are skipped. */
export function checkText(file, text) {
  const out = [];
  if (file === "scripts/static-checks.mjs") return out; // this file spells out the patterns it looks for
  const marked = new Set(text.split("\n").flatMap((l, i) => (l.includes("static-check: allow") ? [i + 1] : [])));
  for (const rule of RULES) {
    if (!rule.files.test(file)) continue;
    if (ALLOWED.some((a) => a.file === file && a.rule === rule.name)) continue;
    for (const line of rule.find(text)) if (!marked.has(line)) out.push({ file, line, rule: rule.name, why: rule.why });
  }
  return out;
}

export function trackedFiles() {
  return execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
}

function main() {
  const hits = trackedFiles().flatMap((f) => {
    if (!/\.(ts|tsx|mjs|js)$/.test(f)) return [];
    try {
      return checkText(f, readFileSync(f, "utf8"));
    } catch {
      return []; // deleted but not yet committed
    }
  });
  for (const h of hits) console.error(`${h.file}:${h.line}  ${h.rule}: ${h.why}`);
  if (hits.length === 0) console.log(`Static checks passed (${RULES.length} rules).`);
  return hits.length === 0 ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main());
