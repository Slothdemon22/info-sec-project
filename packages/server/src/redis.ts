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
  /** Per-session secret the browser must echo in the X-CSRF-Token header on state-changing requests. */
  csrfToken: string;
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
const USER_SESSIONS_PREFIX = "usess:";
const SID_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export type SessionStore = ReturnType<typeof createSessionStore>;

/** Server-side sessions: the cookie holds only an opaque random id; data and expiry live in Redis. */
export function createSessionStore(redis: Redis, options: SessionOptions = DEFAULT_SESSION_OPTIONS) {
  return {
    async create(userId: string): Promise<string> {
      const sid = randomBytes(32).toString("base64url");
      const data: SessionData = {
        userId,
        createdAt: Date.now(),
        csrfToken: randomBytes(32).toString("base64url"),
      };
      await redis.set(SESSION_PREFIX + sid, JSON.stringify(data), { EX: options.idleSeconds });
      // Index sessions per user so they can all be ended at once (disable, password change).
      const index = USER_SESSIONS_PREFIX + userId;
      await redis.multi().sAdd(index, sid).expire(index, options.absoluteSeconds).exec();
      return sid;
    },

    /** Ends every session of a user. Returns how many were removed. */
    async destroyAllForUser(userId: string): Promise<number> {
      const index = USER_SESSIONS_PREFIX + userId;
      const sids = (await redis.sMembers(index)).filter((s) => SID_PATTERN.test(s));
      const keys = sids.map((s) => SESSION_PREFIX + s);
      if (keys.length > 0) await redis.del(keys);
      await redis.del(index);
      return keys.length;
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
  /** Requests made in the current window, including this one. */
  count: number;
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
    count,
    remaining: Math.max(0, limit - count),
    retryAfterSeconds: count <= limit ? 0 : Math.max(ttl, 1),
  };
}

/**
 * Failure counters for lockout. Unlike `rateLimit`, only failed attempts are counted: check with
 * `failureCount` before trying, call `recordFailure` on a failure and `clearFailures` on success.
 */
export async function failureCount(redis: Redis, key: string): Promise<number> {
  const value = await redis.get(`fail:${key}`);
  return value ? Number(value) : 0;
}

export async function recordFailure(redis: Redis, key: string, windowSeconds: number): Promise<number> {
  const k = `fail:${key}`;
  const results = await redis.multi().incr(k).expire(k, windowSeconds, "NX").exec();
  return Number(results[0]);
}

export async function failureTtl(redis: Redis, key: string): Promise<number> {
  return Math.max(await redis.ttl(`fail:${key}`), 1);
}

export async function clearFailures(redis: Redis, key: string): Promise<void> {
  await redis.del(`fail:${key}`);
}
