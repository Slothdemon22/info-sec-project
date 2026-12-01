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
import { codeMatches, CODE_MAX_LENGTH, signupMode } from "../signupCode";
import { EmailSchema } from "../mail";
import { testMessage } from "../mailTemplates";
import { clearFailures, failureCount, failureTtl, rateLimit, recordFailure } from "../redis";
import { notifyAccountOpened, notifySignupRequested } from "../notify";
import { createUser, findUserById, findUserForLogin, setUserEmail, updatePasswordHash, UserError } from "../users";

const LoginSchema = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(128),
  /** The Cloudflare Turnstile token, when the bot check is on. */
  turnstileToken: z.string().min(1).max(2048).optional(),
});

const RegisterSchema = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(128),
  /** Required: it is where the welcome, the approval and review notices are sent. */
  email: EmailSchema,
  turnstileToken: z.string().min(1).max(2048).optional(),
  /** The access code, if the person has one. */
  code: z.string().max(CODE_MAX_LENGTH).optional(),
});

const EmailChangeSchema = z
  .object({ email: z.union([EmailSchema, z.null()]).optional(), notifyEmail: z.boolean().optional() })
  .refine((v) => v.email !== undefined || v.notifyEmail !== undefined, { message: "Provide email or notifyEmail." });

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
    res.json({ turnstileSiteKey: deps.turnstile?.siteKey ?? null, emailEnabled: deps.mailer !== null, signupEnabled: deps.signup.enabled || deps.signup.code !== null, signupMode: signupMode(deps.signup.enabled, deps.signup.code) });
  });

  // People ask for an account themselves. It always starts as a read-only "viewer" and stays closed until an
  // administrator approves it, so nobody can reach any data by signing up. Off unless ALLOW_SIGNUP=true.
  router.post("/register", async (req, res) => {
    const requestId = requestIdOf(req);
    if (!deps.signup.enabled && !deps.signup.code) return fail(req, res, "NOT_FOUND");
    const parsed = RegisterSchema.safeParse(req.body);
    // Only the field name is given back, never what was typed.
    if (!parsed.success) return fail(req, res, "VALIDATION_FAILED", parsed.error.issues.some((i) => i.path[0] === "email") ? ["email: required, as an address like name@example.com"] : undefined);

    const limit = await rateLimit(redis, `${keyPrefix}register:ip:${req.ip ?? "unknown"}`, deps.signup.ipLimit, deps.signup.windowSeconds);
    if (!limit.allowed) return tooManyRequests(res, requestId, limit.retryAfterSeconds);

    if (deps.turnstile) {
      const verdict = await checkTurnstile(deps.turnstile, parsed.data.turnstileToken, req.ip);
      if (verdict !== "ok") return fail(req, res, "FORBIDDEN", [`bot_check_${verdict}`]);
    }

    // With the right code the account opens at once. A wrong code is refused (never quietly turned into a
    // request), and without a code a request needs approval, if that is allowed.
    const given = parsed.data.code?.trim() ?? "";
    let instant = false;
    if (given !== "") {
      // Site-wide brake on guessing: after too many wrong codes from anywhere, no code is even looked at
      // until the window ends, so a short code cannot be found by trying every value from many addresses.
      const wrongKey = `${keyPrefix}register:code:wrong`;
      if ((await failureCount(redis, wrongKey)) >= deps.signup.codeWrongLimit) {
        res.setHeader("Retry-After", String(await failureTtl(redis, wrongKey)));
        return fail(req, res, "RATE_LIMITED", ["code_locked"]);
      }
      if (!deps.signup.code || !codeMatches(deps.signup.code.code, given)) {
        const wrong = await recordFailure(redis, wrongKey, deps.signup.windowSeconds);
        await appendAudit(db, {
          actorId: null, action: "user_change", target: "register", outcome: "denied",
          details: { action: "register", reason: wrong >= deps.signup.codeWrongLimit ? "invalid_code_locked" : "invalid_code", requestId: requestId ?? null },
        });
        return fail(req, res, "FORBIDDEN", ["invalid_code"]);
      }
      instant = true;
    } else if (!deps.signup.enabled) {
      return fail(req, res, "FORBIDDEN", ["code_required"]);
    }
    const role = instant ? deps.signup.code!.role : "viewer";

    try {
      const user = await createUser(db, { username: parsed.data.username, password: parsed.data.password, role, email: parsed.data.email, pending: !instant });
      await appendAudit(db, {
        actorId: instant ? user.id : null, action: "user_change", target: `user:${user.id}`, outcome: "success",
        details: { action: "register", via: instant ? "code" : "request", role, hasEmail: user.email !== null, requestId: requestId ?? null },
      });
      if (!instant) {
        notifySignupRequested(deps, req, { username: user.username });
        res.status(201).json({ status: "pending" });
        return;
      }
      notifyAccountOpened(deps, req, { userId: user.id, username: user.username, role: user.role });
      // Signed in straight away, the same way a sign-in would.
      const sid = await sessions.create(user.id);
      const session = await sessions.get(sid);
      setSessionCookie(res, config, sid);
      res.status(201).json({ status: "active", username: user.username, role: user.role, email: user.email, notifyEmail: user.notifyEmail, csrfToken: session?.csrfToken });
    } catch (err) {
      if (!(err instanceof UserError)) throw err;
      if (err.code === "USERNAME_TAKEN") return fail(req, res, "CONFLICT", ["username: already taken"]);
      if (err.code === "EMAIL_TAKEN") return fail(req, res, "CONFLICT", ["email: already used by another account"]);
      if (err.code === "WEAK_PASSWORD") return fail(req, res, "VALIDATION_FAILED", err.issues.map((i) => `password: ${i}`));
      if (err.code === "INVALID_EMAIL") return fail(req, res, "VALIDATION_FAILED", ["email: not a valid address"]);
      return fail(req, res, "VALIDATION_FAILED", ["username: invalid"]);
    }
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

    // The password was right, but an administrator has not opened the account yet. Said plainly, because
    // only the owner of the right password gets to see it.
    if (user.pending) {
      await appendAudit(db, { actorId: user.id, action: "login_failed", target: "login", outcome: "denied", details: { reason: "account_pending", requestId: requestId ?? null } });
      fail(req, res, "FORBIDDEN", ["account_pending"]);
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
    res.json({ username: user.username, role: user.role, email: user.email, notifyEmail: user.notifyEmail, csrfToken: currentCsrfToken(res) });
  });

  // Your own email address and whether you want notifications. An address is optional and never needed to sign in.
  router.put("/email", requireAuth(deps), async (req, res) => {
    const requestId = requestIdOf(req);
    const body = EmailChangeSchema.safeParse(req.body);
    if (!body.success) return fail(req, res, "VALIDATION_FAILED", ["email: a valid address, or null to remove it"]);
    const user = currentUser(res);
    try {
      const updated = await setUserEmail(db, user.id, body.data);
      if (!updated) return fail(req, res, "NOT_FOUND");
      await appendAudit(db, {
        actorId: user.id, action: "user_change", target: `user:${user.id}`, outcome: "success",
        details: { action: "email", hasEmail: updated.email !== null, notifyEmail: updated.notifyEmail, requestId: requestId ?? null },
      });
      res.json({ email: updated.email, notifyEmail: updated.notifyEmail });
    } catch (err) {
      if (err instanceof UserError && err.code === "EMAIL_TAKEN") return fail(req, res, "CONFLICT", ["email: already used by another account"]);
      if (err instanceof UserError && err.code === "INVALID_EMAIL") return fail(req, res, "VALIDATION_FAILED", ["email: not a valid address"]);
      throw err;
    }
  });

  // Sends a test message to your saved address, so you can check notifications will arrive. A few per hour.
  router.post("/email/test", requireAuth(deps), async (req, res) => {
    const requestId = requestIdOf(req);
    const user = currentUser(res);
    if (!deps.mailer) return fail(req, res, "CONFLICT", ["mail: email is not set up on this server"]);
    const me = await findUserById(db, user.id);
    if (!me?.email) return fail(req, res, "CONFLICT", ["email: save an email address first"]);
    const limit = await rateLimit(redis, `${keyPrefix}mail:test:${user.id}`, 3, 3600);
    if (!limit.allowed) return tooManyRequests(res, requestId, limit.retryAfterSeconds);
    try {
      await deps.mailer.send({ ...testMessage({ username: me.username, link: deps.mailer.publicUrl }), to: me.email });
    } catch {
      await appendAudit(db, { actorId: user.id, action: "admin_action", target: "mail", outcome: "failure", details: { event: "test", requestId: requestId ?? null } });
      return fail(req, res, "CONFLICT", ["mail: the message could not be sent, try again later"]);
    }
    await appendAudit(db, { actorId: user.id, action: "admin_action", target: "mail", outcome: "success", details: { event: "test", requestId: requestId ?? null } });
    res.json({ status: "sent" });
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
