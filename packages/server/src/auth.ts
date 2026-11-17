import type { Request, RequestHandler, Response } from "express";
import { apiError, ERROR_CODES } from "@policytwin/shared";
import type { Db } from "./db";
import type { Redis, SessionStore } from "./redis";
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

export interface AuthDeps {
  db: Db;
  redis: Redis;
  sessions: SessionStore;
  config: AuthConfig;
  limits: LoginLimits;
  /** Prefix for rate-limit keys, so test runs never share counters. */
  keyPrefix: string;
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

    if (!sid || !session || !user || user.disabled) {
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
