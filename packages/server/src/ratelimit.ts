import type { RequestHandler } from "express";
import { apiError, ERROR_CODES } from "@policytwin/shared";
import { appendAudit } from "./audit";
import { requestIdOf, type AuthDeps } from "./auth";
import { rateLimit } from "./redis";

/**
 * Owner: account 1. A generous per-IP limit on every API request, so one client cannot flood the
 * server or the audit log. Login has its own, much stricter limits (see routes/auth.ts).
 */
export function apiRateLimit(deps: AuthDeps): RequestHandler {
  const { redis, apiLimits, keyPrefix, db } = deps;
  return async (req, res, next) => {
    const result = await rateLimit(redis, `${keyPrefix}api:ip:${req.ip ?? "unknown"}`, apiLimits.ipLimit, apiLimits.windowSeconds);
    if (result.allowed) {
      next();
      return;
    }
    // Log only the first blocked request of a window, not every one.
    if (result.count === apiLimits.ipLimit + 1) {
      await appendAudit(db, {
        actorId: null,
        action: "access_denied",
        target: "api",
        outcome: "denied",
        details: { reason: "api_rate_limited", requestId: requestIdOf(req) ?? null },
      });
    }
    res.setHeader("Retry-After", String(result.retryAfterSeconds));
    res.status(ERROR_CODES.RATE_LIMITED.status).json(apiError("RATE_LIMITED", requestIdOf(req)));
  };
}
