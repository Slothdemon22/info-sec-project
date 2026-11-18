// @vitest-environment jsdom
import "./setup";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ArchitectureModelSchema } from "@policytwin/shared";
import { clearStoredDraft, readStoredDraft, writeStoredDraft } from "../src/lib/draftStore";
import good from "../../../fixtures/good-architecture.json";

const model = ArchitectureModelSchema.parse(good);

describe("draft backup", () => {
  beforeEach(() => localStorage.clear());

  it("stores and reads back a model, and clears it", () => {
    expect(writeStoredDraft("m1:1", model)).toBe(true);
    expect(readStoredDraft("m1:1")).toEqual(model);
    expect(readStoredDraft("m1:2")).toBeNull();
    clearStoredDraft("m1:1");
    expect(readStoredDraft("m1:1")).toBeNull();
  });

  it("ignores a backup that was damaged or edited into something invalid", () => {
    localStorage.setItem("policytwin:draft:a", "{not json");
    localStorage.setItem("policytwin:draft:b", JSON.stringify({ body: { name: 5 } }));
    localStorage.setItem("policytwin:draft:c", JSON.stringify({}));
    for (const key of ["a", "b", "c"]) expect(readStoredDraft(key)).toBeNull();
  });

  it("does not store something very large", () => {
    const big = { ...model, name: "x".repeat(2_100_000) };
    expect(writeStoredDraft("big", big)).toBe(false);
  });

  it("carries on when storage is unavailable", () => {
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
    expect(writeStoredDraft("k", model)).toBe(false);
    spy.mockRestore();
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    expect(readStoredDraft("k")).toBeNull();
    get.mockRestore();
  });
});
