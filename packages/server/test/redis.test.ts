import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSessionStore, rateLimit } from "../src/redis";
import { makeTestDb, type TestDb } from "./helpers";

let t: TestDb;
beforeAll(async () => {
  t = await makeTestDb();
});
afterAll(async () => {
  await t.close();
});

describe("sessions (Redis)", () => {
  it("creates, reads and destroys a session", async () => {
    const store = createSessionStore(t.redis, 60);
    const sid = await store.create({ userId: `${t.prefix}-u1`, role: "analyst" });
    expect(sid).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await store.get(sid)).toEqual({ userId: `${t.prefix}-u1`, role: "analyst" });
    await store.destroy(sid);
    expect(await store.get(sid)).toBeNull();
  });

  it("rejects malformed session ids without touching Redis keys", async () => {
    const store = createSessionStore(t.redis, 60);
    expect(await store.get("../../etc/passwd")).toBeNull();
    expect(await store.get("")).toBeNull();
  });

  it("expires sessions after the TTL", async () => {
    const store = createSessionStore(t.redis, 1);
    const sid = await store.create({ userId: `${t.prefix}-u2`, role: "viewer" });
    await new Promise((r) => setTimeout(r, 1500));
    expect(await store.get(sid)).toBeNull();
  });
});

describe("rate limiter (Redis)", () => {
  it("allows up to the limit then blocks with a retry time", async () => {
    const key = `${t.prefix}-login`;
    for (let i = 0; i < 3; i++) {
      expect((await rateLimit(t.redis, key, 3, 60)).allowed).toBe(true);
    }
    const blocked = await rateLimit(t.redis, key, 3, 60);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("tracks keys independently", async () => {
    await rateLimit(t.redis, `${t.prefix}-a`, 1, 60);
    expect((await rateLimit(t.redis, `${t.prefix}-b`, 1, 60)).allowed).toBe(true);
  });
});
