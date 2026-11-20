import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { diffModels } from "@policytwin/engine";
import { ArchitectureModelSchema } from "@policytwin/shared";
import { mayModify } from "../access";
import { loadAnalysisConfig, loadVersion, runAnalysis, type AnalysisResult } from "../analysis";
import { appendAudit } from "../audit";
import { currentUser, requestIdOf, requirePermission, type AuthDeps } from "../auth";
import { fail, isId, parseOr400 } from "../http";
import { getModelSummary, duplicateIds } from "../models";
import { createVersion, getVersionInfo, listVersions } from "../versions";

const CreateSchema = z.object({ body: ArchitectureModelSchema.optional() }).default({});
const CompareSchema = z.object({
  from: z.coerce.number().int().min(1).max(100_000),
  to: z.coerce.number().int().min(1).max(100_000),
});

const SEVERITIES = ["low", "medium", "high", "critical"] as const;

/** A threat is identified by the rule that raised it and the element it is about. */
const keyOf = (t: { evidence: { ruleId: string; subjectId: string } }) => `${t.evidence.ruleId}|${t.evidence.subjectId}`;

function threatList(run: AnalysisResult) {
  const severity = new Map(run.scores.map((s) => [s.threatId, s.severity]));
  return run.threats.map((t) => ({
    key: keyOf(t), ruleId: t.evidence.ruleId, subjectId: t.evidence.subjectId, title: t.title,
    category: t.category, severity: severity.get(t.id) ?? "low",
  }));
}

/** Owner: account 1. Version history and comparison, mounted at /api. */
export function versionsRouter(deps: AuthDeps): Router {
  const { db } = deps;
  const router = Router();
  const read = requirePermission(deps, "model:read");
  const write = requirePermission(deps, "model:write");

  async function model(req: Request, res: Response) {
    const id = req.params.id;
    const found = isId(id) ? await getModelSummary(db, id) : null;
    if (!found) fail(req, res, "NOT_FOUND");
    return found;
  }

  /** A version number in the URL: anything that is not a positive integer is "not found". */
  const versionParam = (value: unknown): number | null =>
    typeof value === "string" && /^[1-9][0-9]{0,5}$/.test(value) ? Number(value) : null;

  router.get("/models/:id/versions", ...read, async (req, res) => {
    const found = await model(req, res);
    if (!found) return;
    res.json({ versions: await listVersions(db, found.id) });
  });

  router.get("/models/:id/versions/:n", ...read, async (req, res) => {
    const found = await model(req, res);
    if (!found) return;
    const n = versionParam(req.params.n);
    const info = n === null ? null : await getVersionInfo(db, found.id, n);
    const full = n === null ? null : await loadVersion(db, found.id, n);
    if (!info || !full) return fail(req, res, "NOT_FOUND");
    res.json({ ...info, body: full.body });
  });

  router.post("/models/:id/versions", ...write, async (req, res) => {
    const found = await model(req, res);
    if (!found || !(await mayModify(deps, req, res, found.ownerId))) return;
    const input = parseOr400(CreateSchema, req.body ?? {}, req, res);
    if (!input) return;
    if (input.body) {
      const problems = duplicateIds(input.body);
      if (problems.length > 0) return fail(req, res, "VALIDATION_FAILED", problems);
    }

    const created = await createVersion(db, found.id, currentUser(res).id, input.body && { ...input.body, name: found.name });
    if (created.result === "not_found") return fail(req, res, "NOT_FOUND");
    if (created.result !== "created") return fail(req, res, "CONFLICT");

    await appendAudit(db, {
      actorId: currentUser(res).id,
      action: "model_change",
      target: `model:${found.id}`,
      outcome: "success",
      details: { op: "version_create", version: created.version, requestId: requestIdOf(req) ?? null },
    });
    res.status(201).json(await getVersionInfo(db, found.id, created.version));
  });

  // Compares two versions: what was added or removed, and how the risk picture moved. Both sides
  // are analysed on the fly with the current configuration; nothing is stored.
  router.get("/models/:id/compare", ...read, async (req, res) => {
    const found = await model(req, res);
    if (!found) return;
    const query = parseOr400(CompareSchema, req.query, req, res);
    if (!query) return;

    const [from, to] = await Promise.all([loadVersion(db, found.id, query.from), loadVersion(db, found.id, query.to)]);
    if (!from || !to || from.version !== query.from || to.version !== query.to) return fail(req, res, "NOT_FOUND");

    const config = await loadAnalysisConfig(db);
    const a = runAnalysis(from.body, config);
    const b = runAnalysis(to.body, config);

    const before = new Map(threatList(a).map((t) => [t.key, t]));
    const after = new Map(threatList(b).map((t) => [t.key, t]));
    const added = [...after].filter(([k]) => !before.has(k)).map(([, t]) => t);
    const removed = [...before].filter(([k]) => !after.has(k)).map(([, t]) => t);
    const changedSeverity = [...after]
      .filter(([k, t]) => before.has(k) && before.get(k)?.severity !== t.severity)
      .map(([k, t]) => ({ ...t, from: before.get(k)?.severity, to: t.severity }));

    const delta: Record<string, number> = { threats: b.summary.threats - a.summary.threats };
    for (const s of SEVERITIES) delta[s] = b.summary.bySeverity[s] - a.summary.bySeverity[s];

    res.json({
      from: { version: from.version, status: from.status, summary: a.summary },
      to: { version: to.version, status: to.status, summary: b.summary },
      thresholds: config.thresholds,
      structure: diffModels(from.body, to.body),
      risk: { delta, added, removed, changedSeverity },
    });
  });

  return router;
}
