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
  const options = { idleSeconds: 60, absoluteSeconds: 3600 };

  it("creates, reads and destroys a session", async () => {
    const store = createSessionStore(t.redis, options);
    const sid = await store.create(`${t.prefix}-u1`);
    expect(sid).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const data = await store.get(sid);
    expect(data?.userId).toBe(`${t.prefix}-u1`);
    expect(data?.createdAt).toBeLessThanOrEqual(Date.now());
    await store.destroy(sid);
    expect(await store.get(sid)).toBeNull();
  });

  it("issues a different id every time", async () => {
    const store = createSessionStore(t.redis, options);
    const [a, b] = [await store.create(`${t.prefix}-a`), await store.create(`${t.prefix}-a`)];
    expect(a).not.toBe(b);
    await store.destroy(a);
    await store.destroy(b);
  });

  it("rejects malformed session ids without touching Redis keys", async () => {
    const store = createSessionStore(t.redis, options);
    expect(await store.get("../../etc/passwd")).toBeNull();
    expect(await store.get("")).toBeNull();
    await expect(store.destroy("*")).resolves.toBeUndefined();
  });

  it("expires sessions after the idle time", async () => {
    const store = createSessionStore(t.redis, { idleSeconds: 1, absoluteSeconds: 3600 });
    const sid = await store.create(`${t.prefix}-u2`);
    await new Promise((r) => setTimeout(r, 1500));
    expect(await store.get(sid)).toBeNull();
  });

  it("enforces the absolute lifetime even when the session stays active", async () => {
    const store = createSessionStore(t.redis, { idleSeconds: 60, absoluteSeconds: 1 });
    const sid = await store.create(`${t.prefix}-u3`);
    expect(await store.get(sid)).not.toBeNull();
    await new Promise((r) => setTimeout(r, 1200));
    expect(await store.get(sid)).toBeNull();
  });

  it("removes a corrupted session value", async () => {
    const store = createSessionStore(t.redis, options);
    const sid = await store.create(`${t.prefix}-u4`);
    await t.redis.set(`sess:${sid}`, "not json", { EX: 60 });
    expect(await store.get(sid)).toBeNull();
    expect(await t.redis.exists(`sess:${sid}`)).toBe(0);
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
