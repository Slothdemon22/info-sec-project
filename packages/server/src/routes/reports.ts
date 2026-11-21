import { Router } from "express";
import { z } from "zod";
import { latestRun, loadVersion } from "../analysis";
import { appendAudit } from "../audit";
import { currentUser, requestIdOf, requirePermission, type AuthDeps } from "../auth";
import { hashOf } from "../canonical";
import { fail, isId, parseOr400 } from "../http";
import { getModelSummary } from "../models";
import { buildReport, renderMarkdown } from "../report";
import { latestReviewForVersion } from "../reviews";

const QuerySchema = z.object({ format: z.enum(["json", "md"]).default("json") });

/** Owner: account 1. Report export, mounted at /api. */
export function reportsRouter(deps: AuthDeps): Router {
  const { db } = deps;
  const router = Router();

  router.get("/models/:id/versions/:n/report", ...requirePermission(deps, "report:export"), async (req, res) => {
    const modelId = req.params.id;
    const n = req.params.n;
    if (!isId(modelId) || typeof n !== "string" || !/^[1-9][0-9]{0,5}$/.test(n)) return fail(req, res, "NOT_FOUND");
    const query = parseOr400(QuerySchema, req.query, req, res);
    if (!query) return;

    const model = await getModelSummary(db, modelId);
    const version = model ? await loadVersion(db, modelId, Number(n)) : null;
    if (!model || !version || version.version !== Number(n)) return fail(req, res, "NOT_FOUND");

    const run = await latestRun(db, version.id);
    if (!run) return fail(req, res, "CONFLICT", ["analysis: run an analysis before exporting"]);

    const report = buildReport({
      modelName: model.name,
      version: version.version,
      status: version.status,
      body: version.body,
      run,
      review: await latestReviewForVersion(db, version.id),
      analysisCurrent: run.inputHash === hashOf(version.body),
      generatedAt: new Date().toISOString(),
    });

    await appendAudit(db, {
      actorId: currentUser(res).id,
      action: "export",
      target: `model:${modelId}`,
      outcome: "success",
      details: { version: version.version, format: query.format, runId: run.id, contentHash: report.contentHash, requestId: requestIdOf(req) ?? null },
    });

    // The file name is built only from the model's hex id and the version number.
    const base = `policytwin-report-${modelId.slice(0, 8)}-v${version.version}`;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Disposition", `attachment; filename="${base}.${query.format}"`);
    if (query.format === "md") {
      res.type("text/markdown; charset=utf-8").send(renderMarkdown(report));
    } else {
      res.type("application/json; charset=utf-8").send(JSON.stringify(report, null, 2));
    }
  });

  return router;
}
