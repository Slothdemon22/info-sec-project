import { Router } from "express";
import { z } from "zod";
import { ROLES } from "@policytwin/shared";
import { appendAudit } from "../audit";
import { currentUser, requestIdOf, requirePermission, type AuthDeps } from "../auth";
import { withTransaction } from "../db";
import { fail, isId, parseOr400 } from "../http";
import { hashPassword } from "../passwords";
import { EmailSchema } from "../mail";
import { notifyAccountApproved } from "../notify";
import { approveUser, findUserById, listUsers, setUserEmail, updatePasswordHash, UserError, createUser } from "../users";
import { checkPassword } from "@policytwin/shared";

const CreateSchema = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(128),
  role: z.enum(ROLES),
  email: z.union([EmailSchema, z.null()]).optional(),
});

const UpdateSchema = z
  .object({
    role: z.enum(ROLES).optional(), disabled: z.boolean().optional(),
    email: z.union([EmailSchema, z.null()]).optional(), notifyEmail: z.boolean().optional(),
    approved: z.literal(true).optional(),
  })
  .refine((v) => v.role !== undefined || v.disabled !== undefined || v.email !== undefined || v.notifyEmail !== undefined || v.approved !== undefined, { message: "Provide role, disabled, email, notifyEmail or approved." });

const PasswordSchema = z.object({ password: z.string().min(1).max(128) });

type UpdateOutcome = "not_found" | "self" | "last_admin" | "ok";

/** Owner: account 1. Administrator-only user management, mounted at /api/users. */
export function usersRouter(deps: AuthDeps): Router {
  const { db, sessions } = deps;
  const router = Router();
  const manage = requirePermission(deps, "user:manage");

  router.get("/", ...manage, async (_req, res) => {
    res.json({ users: await listUsers(db) });
  });

  router.post("/", ...manage, async (req, res) => {
    const body = parseOr400(CreateSchema, req.body, req, res);
    if (!body) return;
    const admin = currentUser(res);
    try {
      const user = await createUser(db, body);
      await appendAudit(db, {
        actorId: admin.id,
        action: "user_change",
        target: `user:${user.id}`,
        outcome: "success",
        details: { action: "create", role: user.role, requestId: requestIdOf(req) ?? null },
      });
      res.status(201).json(user);
    } catch (err) {
      if (!(err instanceof UserError)) throw err;
      if (err.code === "USERNAME_TAKEN") fail(req, res, "CONFLICT");
      else if (err.code === "EMAIL_TAKEN") fail(req, res, "CONFLICT", ["email: already used by another account"]);
      else if (err.code === "INVALID_EMAIL") fail(req, res, "VALIDATION_FAILED", ["email: not a valid address"]);
      else if (err.code === "WEAK_PASSWORD") fail(req, res, "VALIDATION_FAILED", err.issues.map((i) => `password: ${i}`));
      else fail(req, res, "VALIDATION_FAILED", [err.code === "INVALID_ROLE" ? "role: invalid" : "username: invalid"]);
    }
  });

  router.patch("/:id", ...manage, async (req, res) => {
    const id = req.params.id;
    if (!isId(id)) return fail(req, res, "NOT_FOUND");
    const body = parseOr400(UpdateSchema, req.body, req, res);
    if (!body) return;
    const admin = currentUser(res);

    const outcome = await withTransaction<UpdateOutcome>(db, async (tx) => {
      // Lock every active administrator first (in a fixed order). Without this, two admins disabling
      // each other at the same moment would both see "another admin exists" and leave none.
      await tx.query("SELECT id FROM users WHERE role = 'admin' AND NOT disabled ORDER BY id FOR UPDATE");
      const found = await tx.query<{ role: string; disabled: boolean }>(
        "SELECT role, disabled FROM users WHERE id = $1 FOR UPDATE",
        [id],
      );
      const current = found.rows[0];
      if (!current) return "not_found";

      const nextRole = body.role ?? current.role;
      const nextDisabled = body.disabled ?? current.disabled;
      // Administrators may not lock themselves out by changing their own role or disabling themselves.
      if (id === admin.id && (nextRole !== current.role || nextDisabled)) return "self";

      const wasActiveAdmin = current.role === "admin" && !current.disabled;
      const staysActiveAdmin = nextRole === "admin" && !nextDisabled;
      if (wasActiveAdmin && !staysActiveAdmin) {
        const count = await tx.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM users WHERE role = 'admin' AND NOT disabled",
        );
        if ((count.rows[0]?.n ?? 0) <= 1) return "last_admin";
      }
      await tx.query("UPDATE users SET role = $2, disabled = $3, updated_at = now() WHERE id = $1", [id, nextRole, nextDisabled]);
      return "ok";
    });

    if (outcome === "not_found") return fail(req, res, "NOT_FOUND");
    if (outcome !== "ok") return fail(req, res, "CONFLICT");

    if (body.email !== undefined || body.notifyEmail !== undefined) {
      try {
        await setUserEmail(db, id, { email: body.email, notifyEmail: body.notifyEmail });
      } catch (err) {
        if (err instanceof UserError && err.code === "EMAIL_TAKEN") return fail(req, res, "CONFLICT", ["email: already used by another account"]);
        throw err;
      }
    }

    if (body.approved === true) {
      const opened = await approveUser(db, id);
      if (opened) notifyAccountApproved(deps, req, { userId: opened.id, username: opened.username, role: opened.role });
    }

    if (body.disabled === true) await sessions.destroyAllForUser(id);
    await appendAudit(db, {
      actorId: admin.id,
      action: "user_change",
      target: `user:${id}`,
      outcome: "success",
      details: { action: "update", role: body.role ?? null, disabled: body.disabled ?? null, emailChanged: body.email !== undefined, approved: body.approved === true, requestId: requestIdOf(req) ?? null },
    });
    res.json(await findUserById(db, id));
  });

  router.post("/:id/password", ...manage, async (req, res) => {
    const id = req.params.id;
    if (!isId(id)) return fail(req, res, "NOT_FOUND");
    const body = parseOr400(PasswordSchema, req.body, req, res);
    if (!body) return;
    const target = await findUserById(db, id);
    if (!target) return fail(req, res, "NOT_FOUND");

    const issues = checkPassword(body.password, { username: target.username });
    if (issues.length > 0) return fail(req, res, "VALIDATION_FAILED", issues.map((i) => `password: ${i}`));

    await updatePasswordHash(db, id, await hashPassword(body.password));
    await sessions.destroyAllForUser(id); // the old password's sessions must not survive a reset
    await appendAudit(db, {
      actorId: currentUser(res).id,
      action: "password_change",
      target: `user:${id}`,
      outcome: "success",
      details: { by: "admin", requestId: requestIdOf(req) ?? null },
    });
    res.json({ status: "ok" });
  });

  return router;
}
