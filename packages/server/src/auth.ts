import type { Request, RequestHandler, Response } from "express";
import { apiError, can, ERROR_CODES, type Permission } from "@policytwin/shared";
import { appendAudit } from "./audit";
import type { Db } from "./db";
import type { Redis, SessionStore } from "./redis";
import type { Mailer } from "./mail";
import type { CodeConfig } from "./signupCode";
import type { TurnstileConfig } from "./turnstile";
import { findUserById, type PublicUser } from "./users";

/** Owner: account 1. Session cookie settings and the authentication middleware. */

export interface AuthConfig {
  cookieName: string;
  cookieSecure: boolean;
  idleSeconds: number;
  absoluteSeconds: number;
}

export interface LoginLimits {
  /** Login attempts allowed per client IP in one window. */
  ipLimit: number;
  /** Failed attempts allowed per username in one window before it is locked until the window ends. */
  userLimit: number;
  windowSeconds: number;
}

export interface ApiLimits {
  /** Requests of any kind allowed per client IP in one window. */
  ipLimit: number;
  windowSeconds: number;
}

export interface AuthDeps {
  db: Db;
  redis: Redis;
  sessions: SessionStore;
  config: AuthConfig;
  limits: LoginLimits;
  apiLimits: ApiLimits;
  /** Prefix for rate-limit keys, so test runs never share counters. */
  keyPrefix: string;
  /** Self sign-up: whether it is on, and how many requests one address may make per window. */
  signup: { enabled: boolean; code: CodeConfig | null; ipLimit: number; windowSeconds: number; codeWrongLimit: number };
  /** Email sending, or null when it is off. */
  mailer: Mailer | null;
  /** Bot check on sign-in, or null when it is off. */
  turnstile: TurnstileConfig | null;
  /** Extra browser origins (besides the request's own host) allowed to make state-changing calls. */
  allowedOrigins: string[];
}

export interface AuthConfigInput {
  cookieSecure?: boolean;
  idleSeconds: number;
  absoluteSeconds: number;
}

/**
 * Over HTTPS (production or COOKIE_SECURE=true) the cookie is Secure and uses the `__Host-` prefix,
 * which also forbids a Domain attribute. Plain-HTTP localhost development uses a normal name.
 */
export function buildAuthConfig(input: AuthConfigInput): AuthConfig {
  const secure =
    input.cookieSecure ?? (process.env.COOKIE_SECURE === "true" || process.env.NODE_ENV === "production");
  return {
    cookieName: secure ? "__Host-sid" : "sid",
    cookieSecure: secure,
    idleSeconds: input.idleSeconds,
    absoluteSeconds: input.absoluteSeconds,
  };
}

export function requestIdOf(req: Request): string | undefined {
  return (req as unknown as { id?: string }).id;
}

export function readSessionId(req: Request, config: AuthConfig): string | null {
  const value: unknown = req.cookies?.[config.cookieName];
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function setSessionCookie(res: Response, config: AuthConfig, sid: string): void {
  res.cookie(config.cookieName, sid, {
    httpOnly: true, // not readable by page scripts
    secure: config.cookieSecure,
    sameSite: "strict", // never sent on cross-site requests
    path: "/",
    maxAge: config.absoluteSeconds * 1000,
  });
}

export function clearSessionCookie(res: Response, config: AuthConfig): void {
  res.clearCookie(config.cookieName, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: "strict",
    path: "/",
  });
}

export function currentUser(res: Response): PublicUser {
  return res.locals.user as PublicUser;
}

export function currentCsrfToken(res: Response): string {
  return res.locals.csrfToken as string;
}

/** Requires a valid session for an active user; otherwise a generic 401 with no detail. */
export function requireAuth(deps: AuthDeps): RequestHandler {
  return async (req, res, next) => {
    const sid = readSessionId(req, deps.config);
    const session = sid ? await deps.sessions.get(sid) : null;
    const user = session ? await findUserById(deps.db, session.userId) : null;

    if (!sid || !session || !user || user.disabled || user.pending) {
      // A session for a missing or disabled user is dead weight: remove it.
      if (sid && session) await deps.sessions.destroy(sid);
      res.status(ERROR_CODES.UNAUTHENTICATED.status).json(apiError("UNAUTHENTICATED", requestIdOf(req)));
      return;
    }
    res.locals.user = user;
    res.locals.sid = sid;
    res.locals.csrfToken = session.csrfToken;
    next();
  };
}

/** Full request path without the query string (query values could carry sensitive data). */
export function pathOf(req: Request): string {
  return req.baseUrl + req.path;
}

/** Sends the generic 403 and records an `access_denied` audit event (no protected data in it). */
export async function denyAccess(
  deps: AuthDeps,
  req: Request,
  res: Response,
  details: Record<string, string | number | boolean | null>,
): Promise<void> {
  await appendAudit(deps.db, {
    actorId: currentUser(res).id,
    action: "access_denied",
    target: `${req.method} ${pathOf(req)}`,
    outcome: "denied",
    details: { ...details, requestId: requestIdOf(req) ?? null },
  });
  res.status(ERROR_CODES.FORBIDDEN.status).json(apiError("FORBIDDEN", requestIdOf(req)));
}

/**
 * Requires a signed-in user whose role holds `permission` (see PERMISSIONS in the shared package).
 * The role is read from the database on every request, so changes apply immediately. Use it as
 * `router.get("/x", ...requirePermission(deps, "model:read"), handler)`.
 *
 *  - Not signed in: generic 401, not logged (it would only add noise).
 *  - Signed in without the permission: generic 403 that never names the permission or the role,
 *    and an `access_denied` audit event naming the user, the route and the permission.
 */
export function requirePermission(deps: AuthDeps, permission: Permission): RequestHandler[] {
  const authorize: RequestHandler = async (req, res, next) => {
    const user = currentUser(res);
    if (can(user.role, permission)) {
      next();
      return;
    }
    await appendAudit(deps.db, {
      actorId: user.id,
      action: "access_denied",
      target: `${req.method} ${pathOf(req)}`,
      outcome: "denied",
      details: { permission, role: user.role, requestId: requestIdOf(req) ?? null },
    });
    res.status(ERROR_CODES.FORBIDDEN.status).json(apiError("FORBIDDEN", requestIdOf(req)));
  };
  return [requireAuth(deps), authorize];
}
