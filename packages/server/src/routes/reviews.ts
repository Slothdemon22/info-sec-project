import { Router } from "express";
import { z } from "zod";
import { mayModify } from "../access";
import { latestRun, loadVersion } from "../analysis";
import { appendAudit } from "../audit";
import { currentUser, denyAccess, requestIdOf, requirePermission, type AuthDeps } from "../auth";
import { hashOf } from "../canonical";
import { notifyReviewDecided, notifyReviewRequested } from "../notify";
import { fail, isId, parseOr400 } from "../http";
import { getModelSummary } from "../models";
import { decideReview, getReview, listReviews, submitReview, type ReviewStatus } from "../reviews";

// High-impact actions must be confirmed explicitly (the UI shows a confirmation dialog first).
const Confirm = z.literal(true, { error: "must be true" });
const SubmitSchema = z.object({ confirm: Confirm });
const DecisionSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  comment: z.string().trim().max(2000).optional(),
  confirm: Confirm,
});
const ListSchema = z.object({
  status: z.enum(["submitted", "approved", "rejected"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

/** Owner: account 1. Review workflow endpoints, mounted at /api. */
export function reviewsRouter(deps: AuthDeps): Router {
  const { db } = deps;
  const router = Router();
  const read = requirePermission(deps, "model:read");
  const submit = requirePermission(deps, "review:submit");
  const decide = requirePermission(deps, "review:decide");

  router.post("/models/:id/versions/:n/submit", ...submit, async (req, res) => {
    const modelId = req.params.id;
    const n = req.params.n;
    if (!isId(modelId) || typeof n !== "string" || !/^[1-9][0-9]{0,5}$/.test(n)) return fail(req, res, "NOT_FOUND");
    const model = await getModelSummary(db, modelId);
    const version = model ? await loadVersion(db, modelId, Number(n)) : null;
    if (!model || !version || version.version !== Number(n)) return fail(req, res, "NOT_FOUND");
    if (!(await mayModify(deps, req, res, model.ownerId))) return;
    if (!parseOr400(SubmitSchema, req.body, req, res)) return;

    // The reviewer decides on the stored analysis, so it must exist and describe this exact content.
    const run = await latestRun(db, version.id);
    if (!run) return fail(req, res, "CONFLICT", ["analysis: run an analysis before submitting"]);
    if (run.inputHash !== hashOf(version.body)) {
      return fail(req, res, "CONFLICT", ["analysis: the model changed since the last analysis, run it again"]);
    }

    const user = currentUser(res);
    const outcome = await submitReview(db, version.id, user.id);
    if (outcome.result !== "submitted") return fail(req, res, outcome.result === "not_found" ? "NOT_FOUND" : "CONFLICT");

    await appendAudit(db, {
      actorId: user.id,
      action: "submission",
      target: `model:${modelId}`,
      outcome: "success",
      details: { version: version.version, reviewId: outcome.reviewId, analysisId: run.id, requestId: requestIdOf(req) ?? null },
    });
    notifyReviewRequested(deps, req, { modelName: model.name, version: version.version, submitterId: user.id, submitterName: user.username });
    res.status(201).json(await getReview(db, outcome.reviewId));
  });

  router.post("/reviews/:id/decision", ...decide, async (req, res) => {
    const id = req.params.id;
    if (!isId(id)) return fail(req, res, "NOT_FOUND");
    const input = parseOr400(DecisionSchema, req.body, req, res);
    if (!input) return;
    const comment = input.comment ? input.comment : null;
    if (input.decision === "reject" && !comment) {
      return fail(req, res, "VALIDATION_FAILED", ["comment: required when rejecting"]);
    }

    const user = currentUser(res);
    const outcome = await decideReview(db, id, user.id, input.decision, comment);
    if (outcome.result === "not_found") return fail(req, res, "NOT_FOUND");
    if (outcome.result === "not_open") return fail(req, res, "CONFLICT");
    if (outcome.result === "self_review") return void (await denyAccess(deps, req, res, { reason: "self_review" }));

    await appendAudit(db, {
      actorId: user.id,
      action: "decision",
      target: `model:${outcome.modelId}`,
      outcome: "success",
      details: {
        decision: input.decision, version: outcome.version, reviewId: id,
        hasComment: comment !== null, requestId: requestIdOf(req) ?? null,
      },
    });
    const model = await getModelSummary(db, outcome.modelId);
    if (model) {
      notifyReviewDecided(deps, req, {
        modelId: model.id, modelName: model.name, version: outcome.version, decision: outcome.status,
        deciderId: user.id, deciderName: user.username, comment, submitterId: outcome.submittedBy, ownerId: model.ownerId,
      });
    }
    res.json(await getReview(db, id));
  });

  router.get("/reviews", ...read, async (req, res) => {
    const query = parseOr400(ListSchema, req.query, req, res);
    if (!query) return;
    res.json({ reviews: await listReviews(db, query.status as ReviewStatus | undefined, query.limit, query.offset) });
  });

  router.get("/reviews/:id", ...read, async (req, res) => {
    const id = req.params.id;
    const review = isId(id) ? await getReview(db, id) : null;
    if (!review) return fail(req, res, "NOT_FOUND");
    const run = await latestRun(db, review.versionId);
    res.json({
      ...review,
      analysis: run && { id: run.id, createdAt: run.createdAt, inputHash: run.inputHash, rulesetVersion: run.rulesetVersion, summary: run.summary },
    });
  });

  return router;
}
