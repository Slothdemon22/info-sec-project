import type { Db } from "./db";
import { buildAuthConfig, type AuthDeps } from "./auth";
import type { ErrorLogger } from "./errors";
import { CODE_WRONG_LIMIT, codeFromEnv, type CodeConfig } from "./signupCode";
import { createMailer, mailFromEnv, type MailConfig } from "./mail";
import { turnstileFromEnv, type TurnstileConfig } from "./turnstile";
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
  /** Requests of any kind per client IP per API window (default 600). */
  apiIpLimit?: number;
  /** API rate-limit window in seconds (default 60). */
  apiWindowSeconds?: number;
  /** Receives server-side error details (never sent to clients). Defaults to a JSON line on stderr. */
  logError?: ErrorLogger;
  /** Prefix for rate-limit keys in Redis. Tests use a unique one per run. */
  redisPrefix?: string;
  /** Email through Resend for review notifications. Defaults to RESEND_API_KEY, MAIL_FROM and PUBLIC_URL; null switches it off. */
  mail?: MailConfig | null;
  /** Lets people ask for an account themselves (it stays closed until an administrator approves it). Defaults to ALLOW_SIGNUP=true. */
  allowSignup?: boolean;
  /** Sign-up by access code: a person who gives the code gets an open account at once. Defaults to SIGNUP_CODE and SIGNUP_CODE_ROLE; null switches it off. */
  signupCode?: CodeConfig | null;
  /** Account requests per client address per window (default 5 per hour). */
  signupIpLimit?: number;
  signupWindowSeconds?: number;
  /** Wrong access codes allowed per window from all addresses together, before codes are refused until the window ends (default 20). */
  signupCodeWrongLimit?: number;
  /** Cloudflare Turnstile bot check on sign-in. Defaults to the TURNSTILE_* variables; null switches it off. */
  turnstile?: TurnstileConfig | null;
  /** Number of proxies in front of the server, so the real client address is used for rate limits. Defaults to TRUST_PROXY, then none. */
  trustProxy?: number | false;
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
    apiLimits: { ipLimit: options.apiIpLimit ?? 600, windowSeconds: options.apiWindowSeconds ?? 60 },
    keyPrefix: options.redisPrefix ?? "",
    turnstile: options.turnstile === undefined ? turnstileFromEnv() : options.turnstile,
    signup: {
      enabled: options.allowSignup ?? process.env.ALLOW_SIGNUP === "true",
      code: options.signupCode === undefined ? codeFromEnv() : options.signupCode,
      ipLimit: options.signupIpLimit ?? 5,
      windowSeconds: options.signupWindowSeconds ?? 3600,
      codeWrongLimit: options.signupCodeWrongLimit ?? CODE_WRONG_LIMIT,
    },
    mailer: (() => {
      const config = options.mail === undefined ? mailFromEnv() : options.mail;
      return config ? createMailer(config) : null;
    })(),
    allowedOrigins: options.allowedOrigins ?? originsFromEnv(),
  };
}
