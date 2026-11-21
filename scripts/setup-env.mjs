#!/usr/bin/env node
// Owner: account 4. Creates .env from .env.example with fresh random secrets, once. It never
// overwrites an existing .env and never prints a password.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";

const randomSecret = (bytes = 24) => randomBytes(bytes).toString("base64url");

/**
 * Pure: turns the template into the contents of a new .env. Every "change-me" becomes one random
 * value per variable (the same value wherever the URLs repeat it) and an empty admin password
 * becomes a long random one. `rand` is injectable so tests are repeatable.
 */
export function buildEnv(template, rand = randomSecret) {
  const secrets = {};
  const secretFor = (name) => (secrets[name] ??= rand());
  let out = template
    .split("\n")
    .map((line) => {
      const m = /^(POSTGRES_PASSWORD|REDIS_PASSWORD)=change-me$/.exec(line);
      return m ? `${m[1]}=${secretFor(m[1])}` : line;
    })
    .join("\n");
  out = out
    .replace(/(postgres:\/\/[^:]+:)change-me@/g, `$1${secretFor("POSTGRES_PASSWORD")}@`)
    .replace(/(redis:\/\/:)change-me@/g, `$1${secretFor("REDIS_PASSWORD")}@`)
    .replace(/^BOOTSTRAP_ADMIN_PASSWORD=$/m, `BOOTSTRAP_ADMIN_PASSWORD=${rand(18)}`);
  return out;
}

function main() {
  if (existsSync(".env")) {
    console.log(".env already exists. Leaving it alone.");
    return 0;
  }
  if (!existsSync(".env.example")) {
    console.error("Cannot find .env.example. Run this from the project folder.");
    return 1;
  }
  writeFileSync(".env", buildEnv(readFileSync(".env.example", "utf8")), { mode: 0o600 });
  chmodSync(".env", 0o600);
  console.log("Created .env with new random passwords (owner-only permissions).");
  console.log("The first administrator's password is BOOTSTRAP_ADMIN_PASSWORD in that file.");
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main());
