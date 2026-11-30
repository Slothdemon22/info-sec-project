import { Router, type Response } from "express";
import { z } from "zod";
import { apiError, can, checkPassword, ERROR_CODES, PERMISSIONS, type Permission } from "@policytwin/shared";
import { appendAudit } from "../audit";
import {
  clearSessionCookie, currentCsrfToken, currentUser, readSessionId, requestIdOf, requireAuth,
  setSessionCookie, type AuthDeps,
} from "../auth";
import { fail } from "../http";
import { dummyHash, hashPassword, needsRehash, verifyPassword } from "../passwords";
import { checkTurnstile } from "../turnstile";
import { clearFailures, failureCount, failureTtl, rateLimit, recordFailure } from "../redis";
import { findUserForLogin, updatePasswordHash } from "../users";

const LoginSchema = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(128),
  /** The Cloudflare Turnstile token, when the bot check is on. */
  turnstileToken: z.string().min(1).max(2048).optional(),
});

const PasswordChangeSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(1).max(128),
});

function tooManyRequests(res: Response, requestId: string | undefined, retryAfterSeconds: number): void {
  res.setHeader("Retry-After", String(retryAfterSeconds));
  res.status(ERROR_CODES.RATE_LIMITED.status).json(apiError("RATE_LIMITED", requestId));
}

/** Owner: account 1. POST /login, POST /logout, GET /me. Mounted at /api/auth. */
export function authRouter(deps: AuthDeps): Router {
  const { db, redis, sessions, config, limits, keyPrefix } = deps;
  const router = Router();

  // Responses here describe the current user, so they must never be cached.
  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  // What the sign-in page needs to know before anyone is signed in. Only public values.
  router.get("/config", (_req, res) => {
    res.json({ turnstileSiteKey: deps.turnstile?.siteKey ?? null });
  });

  router.post("/login", async (req, res) => {
    const requestId = requestIdOf(req);
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(ERROR_CODES.VALIDATION_FAILED.status).json(apiError("VALIDATION_FAILED", requestId));
      return;
    }
    const { username, password } = parsed.data;

    // 1. Per-IP limit on all attempts, so one client cannot hammer the endpoint.
    const ip = await rateLimit(redis, `${keyPrefix}login:ip:${req.ip ?? "unknown"}`, limits.ipLimit, limits.windowSeconds);
    if (!ip.allowed) {
      if (ip.count === limits.ipLimit + 1) {
        await appendAudit(db, {
          actorId: null, action: "login_failed", target: "login", outcome: "denied",
          details: { reason: "ip_rate_limited", requestId: requestId ?? null },
        });
      }
      tooManyRequests(res, requestId, ip.retryAfterSeconds);
      return;
    }

    // 1b. Bot check, when on. After the address limit and before anything is looked up, so a bot
    // costs a Cloudflare call at most, and never touches a username's lockout counter.
    if (deps.turnstile) {
      const verdict = await checkTurnstile(deps.turnstile, parsed.data.turnstileToken, req.ip);
      if (verdict !== "ok") {
        await appendAudit(db, {
          actorId: null, action: "login_failed", target: "login", outcome: "denied",
          details: { reason: `bot_check_${verdict}`, requestId: requestId ?? null },
        });
        fail(req, res, "FORBIDDEN", [`bot_check_${verdict}`]);
        return;
      }
    }

    // 2. Per-username lockout. It is keyed on the name that was typed, whether or not the account
    // exists, so the response never reveals which usernames are real. Even the correct password is
    // refused until the window ends. Trade-off: someone can lock a known username for one window.
    const userKey = `${keyPrefix}login:user:${username.toLowerCase()}`;
    if ((await failureCount(redis, userKey)) >= limits.userLimit) {
      tooManyRequests(res, requestId, await failureTtl(redis, userKey));
      return;
    }

    const user = await findUserForLogin(db, username);
    // Always verify against a hash so unknown usernames cost the same time as wrong passwords.
    const matches = await verifyPassword(user?.passwordHash ?? (await dummyHash()), password);

    if (!user || user.disabled || !matches) {
      const failures = await recordFailure(redis, userKey, limits.windowSeconds);
      await appendAudit(db, {
        actorId: user?.id ?? null,
        action: "login_failed",
        target: "login",
        outcome: "denied",
        details: {
          reason: failures >= limits.userLimit ? "locked_out" : "invalid_credentials",
          requestId: requestId ?? null,
        },
      });
      // Same response for every failure so the API never reveals which part was wrong.
      res.status(ERROR_CODES.UNAUTHENTICATED.status).json(apiError("UNAUTHENTICATED", requestId));
      return;
    }

    await clearFailures(redis, userKey);
    if (needsRehash(user.passwordHash)) {
      await updatePasswordHash(db, user.id, await hashPassword(password));
    }

    // Always issue a fresh session id on login and drop any old one (prevents session fixation).
    const oldSid = readSessionId(req, config);
    if (oldSid) await sessions.destroy(oldSid);
    const sid = await sessions.create(user.id);
    const session = await sessions.get(sid);
    setSessionCookie(res, config, sid);

    await appendAudit(db, {
      actorId: user.id,
      action: "login",
      target: "login",
      outcome: "success",
      details: { requestId: requestId ?? null },
    });
    res.json({ username: user.username, role: user.role, csrfToken: session?.csrfToken });
  });

  router.post("/logout", async (req, res) => {
    const sid = readSessionId(req, config);
    const session = sid ? await sessions.get(sid) : null;
    if (sid) await sessions.destroy(sid);
    clearSessionCookie(res, config);
    if (session) {
      await appendAudit(db, {
        actorId: session.userId,
        action: "logout",
        target: "logout",
        outcome: "success",
        details: { requestId: requestIdOf(req) ?? null },
      });
    }
    res.json({ status: "ok" });
  });

  router.get("/me", requireAuth(deps), (_req, res) => {
    const user = currentUser(res);
    res.json({ username: user.username, role: user.role, csrfToken: currentCsrfToken(res) });
  });

  // Change your own password. All sessions end afterwards, including this one.
  router.post("/password", requireAuth(deps), async (req, res) => {
    const requestId = requestIdOf(req);
    const body = PasswordChangeSchema.safeParse(req.body);
    if (!body.success) {
      res.status(ERROR_CODES.VALIDATION_FAILED.status).json(apiError("VALIDATION_FAILED", requestId));
      return;
    }
    const user = currentUser(res);
    // Guessing the current password through a stolen session is limited like a login.
    const key = `${keyPrefix}pw:${user.id}`;
    if ((await failureCount(redis, key)) >= limits.userLimit) {
      tooManyRequests(res, requestId, await failureTtl(redis, key));
      return;
    }
    const full = await findUserForLogin(db, user.username);
    if (!full || !(await verifyPassword(full.passwordHash, body.data.currentPassword))) {
      await recordFailure(redis, key, limits.windowSeconds);
      res.status(ERROR_CODES.FORBIDDEN.status).json(apiError("FORBIDDEN", requestId));
      return;
    }
    const issues = checkPassword(body.data.newPassword, { username: user.username });
    if (issues.length > 0) {
      res.status(ERROR_CODES.VALIDATION_FAILED.status).json(apiError("VALIDATION_FAILED", requestId, issues.map((i) => `newPassword: ${i}`)));
      return;
    }
    await clearFailures(redis, key);
    await updatePasswordHash(db, user.id, await hashPassword(body.data.newPassword));
    await sessions.destroyAllForUser(user.id);
    clearSessionCookie(res, config);
    await appendAudit(db, {
      actorId: user.id, action: "password_change", target: `user:${user.id}`, outcome: "success",
      details: { by: "self", requestId: requestId ?? null },
    });
    res.json({ status: "ok" });
  });

  // What the signed-in user may do, so the UI can hide controls. The server still enforces every call.
  router.get("/permissions", requireAuth(deps), (_req, res) => {
    const { role } = currentUser(res);
    const permissions = (Object.keys(PERMISSIONS) as Permission[]).filter((p) => can(role, p));
    res.json({ role, permissions });
  });

  return router;
}
