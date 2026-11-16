import { describe, expect, it } from "vitest";
import { safeReturnPath } from "../src/lib/returnPath";

describe("safeReturnPath", () => {
  it("keeps ordinary in-app paths, including a query string", () => {
    for (const ok of ["/", "/models/abc", "/models/abc/threats?severity=high", "/admin"]) expect(safeReturnPath(ok)).toBe(ok);
  });

  it("falls back to the start page for anything that could leave the app", () => {
    for (const bad of ["https://evil.example", "//evil.example/x", "/\\evil.example", "javascript:alert(1)", "evil.example", "", "models", "/ok\r\nSet-Cookie: x=1", "/a\tb"]) {
      expect(safeReturnPath(bad), JSON.stringify(bad)).toBe("/");
    }
  });

  it("never sends someone back to the sign-in page", () => {
    for (const loop of ["/login", "/login?x=1", "/login/extra"]) expect(safeReturnPath(loop)).toBe("/");
    expect(safeReturnPath("/loginfo")).toBe("/loginfo"); // only /login itself is special
  });

  it("ignores values that are not strings and absurdly long paths", () => {
    for (const bad of [undefined, null, 42, {}, ["/x"]]) expect(safeReturnPath(bad)).toBe("/");
    expect(safeReturnPath("/" + "a".repeat(400))).toBe("/");
  });
});
