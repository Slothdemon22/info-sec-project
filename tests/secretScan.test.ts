import { describe, expect, it } from "vitest";
// @ts-expect-error plain JavaScript helper without types
import { PATTERNS, findSecrets } from "../scripts/scan-secrets.mjs";

// Fake credentials are assembled at run time, so this file never holds a real-looking secret itself.
const fake = {
  github: ["gh", "p_", "a".repeat(36)].join(""),
  finegrained: ["github", "_pat_", "B".repeat(60)].join(""),
  aws: ["AK", "IA", "ABCDEFGHIJKLMNOP"].join(""),
  key: ["-----BEGIN ", "RSA PRIVATE KEY", "-----"].join(""),
  slack: ["xo", "xb-", "1234567890-abcdefghij"].join(""),
  db: ["postgres", "://admin:", "S3cretPass99", "@db.example.com/app"].join(""),
};

describe("secret scan", () => {
  it("finds every kind of credential it knows", () => {
    expect(PATTERNS.length).toBe(6);
    for (const [name, value] of Object.entries(fake)) {
      const hits = findSecrets(`const x = "${value}";`, "src/a.ts");
      expect(hits, name).toHaveLength(1);
      expect(hits[0]).toMatchObject({ file: "src/a.ts", line: 1 });
    }
  });

  it("reports the line number and rule but never the secret itself", () => {
    const hits = findSecrets(`ok\nok\ntoken=${fake.github}\n`, "x.env");
    expect(hits).toEqual([{ file: "x.env", line: 3, rule: "GitHub token" }]);
    expect(JSON.stringify(hits)).not.toContain(fake.github);
  });

  it("leaves ordinary text, short strings and the CI database URL alone", () => {
    const clean = [
      "const name = 'ghp_short';",
      "// password handling lives in argon2.ts",
      "postgres://policytwin:ci-only-password@127.0.0.1:5432/policytwin_test",
      "BEGIN PRIVATE KEY is mentioned in a sentence",
      "DATABASE_URL: postgres://${POSTGRES_USER}:${POSTGRES_PASSWORD}@db:5432/app",
      "DATABASE_URL: postgres://${POSTGRES_USER:-policytwin}:${POSTGRES_PASSWORD}@db:5432/${POSTGRES_DB:-policytwin}",
    ].join("\n");
    expect(findSecrets(clean, "src/b.ts")).toEqual([]);
  });

  it("skips fixtures, the lock file and a line marked as allowed", () => {
    expect(findSecrets(fake.github, "fixtures/x.json")).toEqual([]);
    expect(findSecrets(fake.github, "package-lock.json")).toEqual([]);
    expect(findSecrets(`${fake.github} // scan-secrets: allow`, "src/c.ts")).toEqual([]);
  });
});
