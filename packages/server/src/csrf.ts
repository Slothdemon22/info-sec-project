import { timingSafeEqual } from "node:crypto";
import type { Request, RequestHandler } from "express";
import { apiError } from "@policytwin/shared";
import { appendAudit } from "./audit";
import { readSessionId, requestIdOf, type AuthDeps } from "./auth";

/**
 * Owner: account 1. CSRF defence in layers, applied to every state-changing request:
 *  1. SameSite=Strict session cookie (set at login).
 *  2. The Origin header, when present, must be this server's own host or an allowed origin.
 *  3. Browsers that report Sec-Fetch-Site: cross-site are refused.
 *  4. When a session exists, the X-CSRF-Token header must equal that session's secret token.
 * It is mounted globally, so new routes are protected by default.
 */

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const LOGIN_PATH = "/api/auth/login";

function originAllowed(origin: string, req: Request, allowed: string[]): boolean {
  if (allowed.includes(origin)) return true;
  try {
    return new URL(origin).host === req.get("host");
  } catch {
    return false; // includes the literal string "null"
  }
}

function tokensMatch(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function csrfProtection(deps: AuthDeps): RequestHandler {
  return async (req, res, next) => {
    if (SAFE_METHODS.has(req.method)) {
      next();
      return;
    }

    const deny = async (reason: string, actorId: string | null) => {
      await appendAudit(deps.db, {
        actorId,
        action: "access_denied",
        target: `${req.method} ${req.path}`,
        outcome: "denied",
        details: { reason, requestId: requestIdOf(req) ?? null },
      });
      res.status(403).json(apiError("FORBIDDEN", requestIdOf(req)));
    };

    const origin = req.get("origin");
    if (origin !== undefined && !originAllowed(origin, req, deps.allowedOrigins)) {
      await deny("bad_origin", null);
      return;
    }
    if (req.get("sec-fetch-site") === "cross-site") {
      await deny("cross_site", null);
      return;
    }

    // Login has no session yet, so only the origin checks above apply to it.
    if (req.path === LOGIN_PATH) {
      next();
      return;
    }

    const sid = readSessionId(req, deps.config);
    const session = sid ? await deps.sessions.get(sid) : null;
    if (!session) {
      next(); // nothing to protect; the route's own authentication answers
      return;
    }

    const token = req.get("x-csrf-token");
    if (!token || !tokensMatch(token, session.csrfToken)) {
      await deny("bad_csrf_token", session.userId);
      return;
    }
    next();
  };
}
