import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_ADDRESSES, parseRecipients } from "../scripts/send-test-mail";

const ROOT = resolve(import.meta.dirname, "..");
const read = (f: string) => readFileSync(resolve(ROOT, f), "utf8");

describe("send-test-mail: who it sends to", () => {
  it("takes the addresses named, in lower case, without repeats", () => {
    expect(parseRecipients(["Kim@Example.com", "lee@example.com", "kim@example.com"])).toEqual(["kim@example.com", "lee@example.com"]);
  });
  it("refuses to run with nobody named, so it can never send to a default", () => {
    expect(() => parseRecipients([])).toThrow(/at least one address/);
    expect(() => parseRecipients(["--verbose"])).toThrow(/at least one address/);
  });
  it("refuses an address that is not valid, and more than a handful at once", () => {
    expect(() => parseRecipients(["kim@example.com", "nobody"])).toThrow(/"nobody" is not a valid/);
    expect(() => parseRecipients(["a@b", "c@d.co"])).toThrow(/not a valid/);
    expect(() => parseRecipients(Array.from({ length: MAX_ADDRESSES + 1 }, (_, i) => `u${i}@example.com`))).toThrow(/at most/);
  });
  it("cannot be tricked into several recipients or headers through one argument", () => {
    for (const evil of ["a@example.com,b@example.com", "a@example.com\r\nBcc: b@example.com", "a@example.com b@example.com"]) {
      expect(() => parseRecipients([evil]), evil).toThrow(/not a valid/);
    }
  });
});

describe("email settings in the documents and the server files", () => {
  it("are in .env.example, the production compose file and the deploy guide, with no real key", () => {
    for (const name of ["RESEND_API_KEY", "MAIL_FROM", "PUBLIC_URL"]) {
      expect(read(".env.example"), name).toContain(`${name}=`);
      expect(read("deploy/README.md"), name).toContain(`\`${name}\``);
    }
    expect(read(".env.example")).not.toMatch(/re_[A-Za-z0-9_]{10,}/);
    // The settings reach the app from the server's .env at start, not from the compose file.
    const compose = read("deploy/docker-compose.prod.yml");
    expect(compose).toMatch(/env_file:\s*\n\s+- \.env/);
    for (const name of ["RESEND_API_KEY", "MAIL_FROM", "PUBLIC_URL", "TURNSTILE_SECRET_KEY"]) expect(compose, name).not.toMatch(new RegExp(`^\\s+${name}:`, "m"));
  });
  it("document every route the server added for email", () => {
    const api = read("docs/API.md");
    for (const route of ["PUT /api/auth/email", "POST /api/auth/email/test", "GET /api/auth/config", "POST /api/auth/register"]) expect(api, route).toContain(route);
    expect(api).toMatch(/account_pending/);
    expect(api).toMatch(/counts only/);
  });
  it("are switched off in the tests, whatever is in a developer's .env", () => {
    expect(read("packages/server/test/helpers.ts")).toMatch(/"RESEND_API_KEY", "MAIL_FROM", "PUBLIC_URL"/);
  });
});
