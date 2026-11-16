import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { analyzeModel, validateModel } from "@policytwin/engine";
import { PASSWORD, startHarness, type Harness } from "./helpers/harness";
import { goodModel, randomName, riskyModel, ringModel } from "./helpers/factories";
import { SEED_USERS, seedUsers } from "./helpers/seed";
import { makeTestDb, type TestDb } from "../packages/server/test/helpers";

describe("factories", () => {
  it("make valid models with the shape each test expects", () => {
    expect(validateModel(goodModel()).filter((i) => i.severity === "error")).toEqual([]);
    expect(analyzeModel(goodModel()).threats.length).toBe(0);
    const risky = analyzeModel(riskyModel());
    expect(risky.threats.length).toBeGreaterThan(0);
  });
  it("gives every call a different name and builds rings of any size", () => {
    expect(randomName()).not.toBe(randomName());
    const ring = ringModel(40);
    expect(ring.components).toHaveLength(40);
    expect(ring.flows).toHaveLength(40);
  });
});

describe("harness", () => {
  let h: Harness;
  beforeAll(async () => { h = await startHarness(); });
  afterAll(async () => { await h.close(); });

  it("signs in one client per role", async () => {
    expect((await h.admin.get("/api/auth/me")).body.role).toBe("admin");
    expect((await h.analyst.get("/api/auth/me")).body.role).toBe("analyst");
    expect((await h.viewer.get("/api/auth/me")).body.role).toBe("viewer");
    expect(PASSWORD.length).toBeGreaterThanOrEqual(12);
  });

  it("accepts a factory model through the real API", async () => {
    const res = await h.analyst.post("/api/models", { name: randomName(), body: goodModel() });
    expect(res.status).toBe(201);
  });
});

describe("seed users", () => {
  let t: TestDb;
  beforeAll(async () => { t = await makeTestDb(); });
  afterAll(async () => { await t.close(); });

  it("creates one user per role, and only the missing ones the second time", async () => {
    const first = await seedUsers(t.db, "a long unusual passphrase 42");
    expect(first.created).toEqual(SEED_USERS.map((u) => u.username));
    const second = await seedUsers(t.db, "a long unusual passphrase 42");
    expect(second).toEqual({ created: [], skipped: SEED_USERS.map((u) => u.username) });
  });

  it("refuses a weak password rather than seeding a weak account", async () => {
    const fresh = await makeTestDb();
    try {
      await expect(seedUsers(fresh.db, "password")).rejects.toMatchObject({ code: "WEAK_PASSWORD" });
    } finally {
      await fresh.close();
    }
  });
});
