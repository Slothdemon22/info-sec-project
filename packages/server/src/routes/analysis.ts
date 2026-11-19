import { Router } from "express";
import { z } from "zod";
import { appendAudit } from "../audit";
import { currentUser, requestIdOf, requirePermission, type AuthDeps } from "../auth";
import {
  getRun, listRuns, loadAnalysisConfig, loadVersion, runAnalysis, storeRun, type StoredRun,
} from "../analysis";
import { hashOf } from "../canonical";
import { fail, isId, parseOr400 } from "../http";

const RunSchema = z.object({ version: z.number().int().min(1).max(100_000).optional() }).default({});
const ListSchema = z.object({
  version: z.coerce.number().int().min(1).max(100_000).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

/** The list view leaves out the bulky details; GET /analyses/:id returns everything. */
function summarize(run: StoredRun) {
  const { id, modelId, version, runBy, createdAt, rulesetVersion, thresholds, disabledRules, inputHash, summary, durationMs } = run;
  return { id, modelId, version, runBy, createdAt, rulesetVersion, thresholds, disabledRules, inputHash, summary, durationMs };
}

/** Owner: account 1. Analysis endpoints, mounted at /api. */
export function analysisRouter(deps: AuthDeps): Router {
  const { db } = deps;
  const router = Router();
  const read = requirePermission(deps, "model:read");
  const run = requirePermission(deps, "analysis:run");

  router.post("/models/:id/analysis", ...run, async (req, res) => {
    const modelId = req.params.id;
    if (!isId(modelId)) return fail(req, res, "NOT_FOUND");
    const input = parseOr400(RunSchema, req.body ?? {}, req, res);
    if (!input) return;

    const version = await loadVersion(db, modelId, input.version);
    if (!version) return fail(req, res, "NOT_FOUND");

    const result = runAnalysis(version.body, await loadAnalysisConfig(db));
    const id = await storeRun(db, version.id, currentUser(res).id, result);
    await appendAudit(db, {
      actorId: currentUser(res).id,
      action: "analysis_run",
      target: `model:${modelId}`,
      outcome: "success",
      details: {
        version: version.version, runId: id, threats: result.summary.threats,
        critical: result.summary.bySeverity.critical, rulesetVersion: result.rulesetVersion,
        requestId: requestIdOf(req) ?? null,
      },
    });
    res.status(201).json(await getRun(db, id));
  });

  router.get("/models/:id/analyses", ...read, async (req, res) => {
    const modelId = req.params.id;
    if (!isId(modelId)) return fail(req, res, "NOT_FOUND");
    const query = parseOr400(ListSchema, req.query, req, res);
    if (!query) return;
    const exists = await loadVersion(db, modelId);
    if (!exists) return fail(req, res, "NOT_FOUND");
    const runs = await listRuns(db, modelId, query.version, query.limit, query.offset);
    res.json({ analyses: runs.map(summarize) });
  });

  router.get("/analyses/:id", ...read, async (req, res) => {
    const id = req.params.id;
    const found = isId(id) ? await getRun(db, id) : null;
    if (!found) return fail(req, res, "NOT_FOUND");
    res.json(found);
  });

  // Re-runs the stored run's inputs and says whether the result is identical.
  router.get("/analyses/:id/reproduce", ...read, async (req, res) => {
    const id = req.params.id;
    const stored = isId(id) ? await getRun(db, id) : null;
    if (!stored) return fail(req, res, "NOT_FOUND");

    const version = await loadVersion(db, stored.modelId, stored.version);
    if (!version) return fail(req, res, "NOT_FOUND");
    if (hashOf(version.body) !== stored.inputHash) {
      return void res.json({ reproducible: false, reason: "The model changed after this run." });
    }
    const again = runAnalysis(version.body, { thresholds: stored.thresholds, disabledRules: stored.disabledRules });
    if (again.rulesetVersion !== stored.rulesetVersion) {
      return void res.json({ reproducible: false, reason: "The rule set has changed since this run." });
    }
    const same =
      hashOf([again.issues, again.threats, again.scores, again.conflicts, again.summary]) ===
      hashOf([stored.issues, stored.threats, stored.scores, stored.conflicts, stored.summary]);
    res.json({ reproducible: same, reason: same ? "Identical result." : "The result differs." });
  });

  return router;
}
