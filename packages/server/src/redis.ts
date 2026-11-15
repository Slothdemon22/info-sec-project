import { randomBytes } from "node:crypto";
import { createClient } from "redis";

const makeClient = (url: string) => createClient({ url });
export type Redis = ReturnType<typeof makeClient>;

/** Owner: account 1. Connects to the local Redis container used for sessions and rate limits. */
export async function openRedis(url = process.env.REDIS_URL): Promise<Redis> {
  if (!url) throw new Error("REDIS_URL is not set (copy .env.example to .env).");
  const client = makeClient(url);
  // Errors are surfaced through failing commands; never log the URL (it contains the password).
  client.on("error", () => undefined);
  await client.connect();
  return client;
}

export interface SessionData {
  userId: string;
  role: "admin" | "analyst" | "viewer";
}

const SESSION_PREFIX = "sess:";

/** Server-side sessions: the cookie holds only an opaque random id, data and expiry live in Redis. */
export function createSessionStore(redis: Redis, ttlSeconds = 30 * 60) {
  return {
    async create(data: SessionData): Promise<string> {
      const sid = randomBytes(32).toString("base64url");
      await redis.set(SESSION_PREFIX + sid, JSON.stringify(data), { EX: ttlSeconds });
      return sid;
    },
    async get(sid: string): Promise<SessionData | null> {
      if (!/^[A-Za-z0-9_-]{43}$/.test(sid)) return null;
      const raw = await redis.get(SESSION_PREFIX + sid);
      if (!raw) return null;
      await redis.expire(SESSION_PREFIX + sid, ttlSeconds); // sliding expiry
      return JSON.parse(raw) as SessionData;
    },
    async destroy(sid: string): Promise<void> {
      await redis.del(SESSION_PREFIX + sid);
    },
  };
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/** Fixed-window limiter, e.g. login attempts per user or IP. Atomic via INCR + EXPIRE NX. */
export async function rateLimit(
  redis: Redis,
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  const k = `rl:${key}`;
  const results = await redis.multi().incr(k).expire(k, windowSeconds, "NX").ttl(k).exec();
  const count = Number(results[0]);
  const ttl = Number(results[2]);
  return {
    allowed: count <= limit,
    remaining: Math.max(0, limit - count),
    retryAfterSeconds: count <= limit ? 0 : Math.max(ttl, 1),
  };
}
