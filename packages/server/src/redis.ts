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

/** Session data lives only in Redis. The role is read from the database on each request. */
export interface SessionData {
  userId: string;
  /** Milliseconds since epoch; used to enforce the absolute session lifetime. */
  createdAt: number;
}

export interface SessionOptions {
  /** Seconds of inactivity before a session expires (sliding window). */
  idleSeconds: number;
  /** Hard limit in seconds from login, no matter how active the user is. */
  absoluteSeconds: number;
}

export const DEFAULT_SESSION_OPTIONS: SessionOptions = {
  idleSeconds: 30 * 60,
  absoluteSeconds: 8 * 60 * 60,
};

const SESSION_PREFIX = "sess:";
const SID_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export type SessionStore = ReturnType<typeof createSessionStore>;

/** Server-side sessions: the cookie holds only an opaque random id; data and expiry live in Redis. */
export function createSessionStore(redis: Redis, options: SessionOptions = DEFAULT_SESSION_OPTIONS) {
  return {
    async create(userId: string): Promise<string> {
      const sid = randomBytes(32).toString("base64url");
      const data: SessionData = { userId, createdAt: Date.now() };
      await redis.set(SESSION_PREFIX + sid, JSON.stringify(data), { EX: options.idleSeconds });
      return sid;
    },

    /** Returns the session if it is valid, extending the idle window. Expired ones are removed. */
    async get(sid: string): Promise<SessionData | null> {
      if (!SID_PATTERN.test(sid)) return null;
      const key = SESSION_PREFIX + sid;
      const raw = await redis.get(key);
      if (!raw) return null;
      let data: SessionData;
      try {
        data = JSON.parse(raw) as SessionData;
      } catch {
        await redis.del(key);
        return null;
      }
      const remainingMs = options.absoluteSeconds * 1000 - (Date.now() - data.createdAt);
      if (remainingMs <= 0) {
        await redis.del(key);
        return null;
      }
      const ttl = Math.max(1, Math.min(options.idleSeconds, Math.ceil(remainingMs / 1000)));
      await redis.expire(key, ttl);
      return data;
    },

    async destroy(sid: string): Promise<void> {
      if (SID_PATTERN.test(sid)) await redis.del(SESSION_PREFIX + sid);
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
