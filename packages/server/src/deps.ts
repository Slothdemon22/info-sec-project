import type { Db } from "./db";
import { buildAuthConfig, type AuthDeps } from "./auth";
import { createSessionStore, DEFAULT_SESSION_OPTIONS, type Redis } from "./redis";

export interface AppOptions {
  /** Force the Secure cookie flag on or off. Defaults to on in production or COOKIE_SECURE=true. */
  cookieSecure?: boolean;
  sessionIdleSeconds?: number;
  sessionAbsoluteSeconds?: number;
  /** Login attempts per client IP per window (default 30). */
  loginIpLimit?: number;
  /** Failed logins per username per window before lockout (default 5). */
  loginUserLimit?: number;
  /** Rate-limit window in seconds (default 900 = 15 minutes). */
  loginWindowSeconds?: number;
  /** Prefix for rate-limit keys in Redis. Tests use a unique one per run. */
  redisPrefix?: string;
  /** Extra allowed browser origins. Defaults to the comma-separated ALLOWED_ORIGINS variable. */
  allowedOrigins?: string[];
}

function originsFromEnv(): string[] {
  return (process.env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Everything the authentication, CSRF and authorization code needs, built from the app options. */
export function createAuthDeps(db: Db, redis: Redis, options: AppOptions = {}): AuthDeps {
  const idleSeconds = options.sessionIdleSeconds ?? DEFAULT_SESSION_OPTIONS.idleSeconds;
  const absoluteSeconds = options.sessionAbsoluteSeconds ?? DEFAULT_SESSION_OPTIONS.absoluteSeconds;
  return {
    db,
    redis,
    sessions: createSessionStore(redis, { idleSeconds, absoluteSeconds }),
    config: buildAuthConfig({ cookieSecure: options.cookieSecure, idleSeconds, absoluteSeconds }),
    limits: {
      ipLimit: options.loginIpLimit ?? 30,
      userLimit: options.loginUserLimit ?? 5,
      windowSeconds: options.loginWindowSeconds ?? 900,
    },
    keyPrefix: options.redisPrefix ?? "",
    allowedOrigins: options.allowedOrigins ?? originsFromEnv(),
  };
}
