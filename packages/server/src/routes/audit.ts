import { Router } from "express";
import { z } from "zod";
import { AUDIT_ACTIONS } from "@policytwin/shared";
import { appendAudit, verifyAuditChain } from "../audit";
import { currentUser, requestIdOf, requirePermission, type AuthDeps } from "../auth";
import { parseOr400 } from "../http";

const ListSchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  before: z.coerce.number().int().min(1).optional(),
  action: z.enum(AUDIT_ACTIONS).optional(),
  outcome: z.enum(["success", "denied", "failure"]).optional(),
  actor: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/).optional(),
});

interface EventRow {
  id: number;
  timestamp: string;
  actor: string | null;
  action: string;
  target: string | null;
  outcome: string;
  details: string;
  hash: string;
}

function parseDetails(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Owner: account 1. Administrator-only audit log access, mounted at /api/audit. */
export function auditRouter(deps: AuthDeps): Router {
  const { db } = deps;
  const router = Router();
  const admin = requirePermission(deps, "audit:read");

  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  // Newest first. Use `nextBefore` as the `before` value of the next request to page backwards.
  router.get("/", ...admin, async (req, res) => {
    const q = parseOr400(ListSchema, req.query, req, res);
    if (!q) return;
    const { rows } = await db.query<EventRow>(
      `SELECT e.id, e.timestamp, u.username AS actor, e.action, e.target, e.outcome, e.details, e.hash
       FROM audit_events e LEFT JOIN users u ON u.id = e.actor_id
       WHERE ($1::int IS NULL OR e.id < $1)
         AND ($2::text IS NULL OR e.action = $2)
         AND ($3::text IS NULL OR e.outcome = $3)
         AND ($4::text IS NULL OR lower(u.username) = lower($4))
       ORDER BY e.id DESC LIMIT $5`,
      [q.before ?? null, q.action ?? null, q.outcome ?? null, q.actor ?? null, q.limit],
    );
    res.json({
      events: rows.map((r) => ({
        id: r.id, timestamp: r.timestamp, actor: r.actor, action: r.action, target: r.target,
        outcome: r.outcome, details: parseDetails(r.details), hash: r.hash,
      })),
      nextBefore: rows.length === q.limit ? (rows[rows.length - 1]?.id ?? null) : null,
    });
  });

  // Recomputes the whole hash chain. `brokenAt` is the first event whose hash or link is wrong.
  router.get("/verify", ...admin, async (req, res) => {
    const brokenAt = await verifyAuditChain(db);
    const count = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM audit_events");
    await appendAudit(db, {
      actorId: currentUser(res).id,
      action: "admin_action",
      target: "audit:verify",
      outcome: "success",
      details: { action: "audit_verify", intact: brokenAt === null, requestId: requestIdOf(req) ?? null },
    });
    res.json({ intact: brokenAt === null, brokenAt, events: count.rows[0]?.n ?? 0, checkedAt: new Date().toISOString() });
  });

  return router;
}
