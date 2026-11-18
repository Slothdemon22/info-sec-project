import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { ArchitectureModelSchema, type ArchitectureModel } from "@policytwin/shared";
import { appendAudit } from "../audit";
import { currentUser, denyAccess, requestIdOf, requirePermission, type AuthDeps } from "../auth";
import { fail, isId, parseOr400 } from "../http";
import {
  createModel, deleteModel, duplicateIds, emptyModel, getModel, getModelSummary, listModels, renameModel,
  updateDraftBody, type ModelSummary,
} from "../models";

const NameSchema = z.string().trim().min(1).max(120);
const CreateSchema = z.object({ name: NameSchema, body: ArchitectureModelSchema.optional() });
const RenameSchema = z.object({ name: NameSchema });
const BodySchema = z.object({ body: ArchitectureModelSchema });
const ListSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

/** Owner: account 1. Model endpoints, mounted at /api/models. */
export function modelsRouter(deps: AuthDeps): Router {
  const { db } = deps;
  const router = Router();
  const read = requirePermission(deps, "model:read");
  const write = requirePermission(deps, "model:write");

  async function audit(req: Request, res: Response, op: string, modelId: string, extra: Record<string, string | number | null> = {}) {
    await appendAudit(db, {
      actorId: currentUser(res).id,
      action: "model_change",
      target: `model:${modelId}`,
      outcome: "success",
      details: { op, ...extra, requestId: requestIdOf(req) ?? null },
    });
  }

  /** Loads the model named in the URL. Sends 404 for a malformed or unknown id. */
  async function load(req: Request, res: Response): Promise<ModelSummary | null> {
    const id = req.params.id;
    const model = isId(id) ? await getModelSummary(db, id) : null;
    if (!model) fail(req, res, "NOT_FOUND");
    return model;
  }

  /** Only the owner or an administrator may change or delete a model. */
  async function mayModify(req: Request, res: Response, model: ModelSummary): Promise<boolean> {
    const user = currentUser(res);
    if (user.role === "admin" || user.id === model.ownerId) return true;
    await denyAccess(deps, req, res, { reason: "not_owner" });
    return false;
  }

  function checkIds(req: Request, res: Response, body: ArchitectureModel): boolean {
    const problems = duplicateIds(body);
    if (problems.length === 0) return true;
    fail(req, res, "VALIDATION_FAILED", problems);
    return false;
  }

  router.get("/", ...read, async (req, res) => {
    const query = parseOr400(ListSchema, req.query, req, res);
    if (!query) return;
    res.json({ models: await listModels(db, query.limit, query.offset) });
  });

  router.post("/", ...write, async (req, res) => {
    const input = parseOr400(CreateSchema, req.body, req, res);
    if (!input) return;
    const body = input.body ?? emptyModel(input.name);
    if (!checkIds(req, res, body)) return;
    const model = await createModel(db, currentUser(res).id, input.name, body);
    await audit(req, res, "create", model.id, { version: 1 });
    res.status(201).json(model);
  });

  router.get("/:id", ...read, async (req, res) => {
    const summary = await load(req, res);
    if (!summary) return;
    res.json(await getModel(db, summary.id));
  });

  router.patch("/:id", ...write, async (req, res) => {
    const model = await load(req, res);
    if (!model || !(await mayModify(req, res, model))) return;
    const input = parseOr400(RenameSchema, req.body, req, res);
    if (!input) return;
    await renameModel(db, model.id, input.name);
    await audit(req, res, "rename", model.id);
    res.json(await getModelSummary(db, model.id));
  });

  router.put("/:id/body", ...write, async (req, res) => {
    const model = await load(req, res);
    if (!model || !(await mayModify(req, res, model))) return;
    const input = parseOr400(BodySchema, req.body, req, res);
    if (!input || !checkIds(req, res, input.body)) return;
    const result = await updateDraftBody(db, model.id, { ...input.body, name: model.name });
    // A version that was submitted or reviewed is frozen; changes need a new version.
    if (result !== "updated") return fail(req, res, result === "not_found" ? "NOT_FOUND" : "CONFLICT");
    await audit(req, res, "edit", model.id, { version: model.latestVersion });
    res.json(await getModel(db, model.id));
  });

  router.delete("/:id", ...write, async (req, res) => {
    const model = await load(req, res);
    if (!model || !(await mayModify(req, res, model))) return;
    await deleteModel(db, model.id);
    await audit(req, res, "delete", model.id);
    res.json({ status: "ok" });
  });

  return router;
}
