import { describe, expect, it } from "vitest";
import { checkPassword } from "../src/password";

describe("password policy", () => {
  it("accepts a long, uncommon passphrase", () => {
    expect(checkPassword("violet-harbor-lantern-42")).toEqual([]);
  });

  it("rejects short and overlong passwords", () => {
    expect(checkPassword("short1!")).toContain("too_short");
    expect(checkPassword("x".repeat(129) + "abcdef")).toContain("too_long");
  });

  it("rejects passwords containing the username", () => {
    expect(checkPassword("Alice-is-here-2026", { username: "alice" })).toContain("contains_username");
    expect(checkPassword("violet-harbor-lantern", { username: "alice" })).not.toContain("contains_username");
  });

  it("ignores very short usernames when checking containment", () => {
    expect(checkPassword("violet-harbor-lantern-42", { username: "ab" })).toEqual([]);
  });

  it("rejects common passwords even with digits or symbols added", () => {
    expect(checkPassword("Password123456!")).toContain("common_password");
    expect(checkPassword("c0rrecthorsebatterystaple")).not.toContain("common_password");
    expect(checkPassword("correcthorsebatterystaple")).toContain("common_password");
  });

  it("rejects repetitive passwords", () => {
    expect(checkPassword("aaaaaaaaaaaaaaaa")).toContain("repetitive");
    expect(checkPassword("abababababababab")).toContain("repetitive");
  });

  it("counts characters, not bytes", () => {
    expect(checkPassword("🔒🔑🔒🔑🔒🔑🔒🔑🔒🔑🔒")).toContain("too_short");
  });

  it("reports several issues at once", () => {
    const issues = checkPassword("aaa");
    expect(issues).toEqual(expect.arrayContaining(["too_short", "repetitive"]));
  });
});
