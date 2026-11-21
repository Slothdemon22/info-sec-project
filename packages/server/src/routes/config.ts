import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { RiskThresholdsSchema } from "@policytwin/shared";
import { DisabledRulesSchema, loadAnalysisConfig } from "../analysis";
import { appendAudit } from "../audit";
import { currentUser, requestIdOf, requirePermission, type AuthDeps } from "../auth";
import { canonicalJson } from "../canonical";
import { readConfigMeta, updateConfig } from "../config";
import { parseOr400 } from "../http";

const DisabledBodySchema = z.strictObject({ rules: DisabledRulesSchema });

/** Owner: account 1. Admin-editable analysis settings, mounted at /api/config. */
export function configRouter(deps: AuthDeps): Router {
  const { db } = deps;
  const router = Router();
  const read = requirePermission(deps, "model:read");
  const write = requirePermission(deps, "config:write");

  /** Saves a setting and, only if it really changed, records the old and new value in the audit log. */
  async function save(req: Request, res: Response, key: string, value: unknown) {
    const result = await updateConfig(db, key, value, currentUser(res).id);
    if (result.changed) {
      await appendAudit(db, {
        actorId: currentUser(res).id,
        action: "config_change",
        target: `config:${key}`,
        outcome: "success",
        // Values are small JSON documents; they are stored as text so the audit entry keeps them intact.
        details: { key, from: canonicalJson(result.from), to: canonicalJson(value), requestId: requestIdOf(req) ?? null },
      });
    }
    return result.changed;
  }

  const current = async () => {
    const [config, meta] = await Promise.all([loadAnalysisConfig(db), readConfigMeta(db)]);
    return {
      thresholds: config.thresholds,
      disabledRules: config.disabledRules,
      updated: { thresholds: meta["risk.thresholds"] ?? null, disabledRules: meta["rules.disabled"] ?? null },
    };
  };

  // Everyone signed in can see the settings that shape the results they are reading.
  router.get("/", ...read, async (_req, res) => {
    res.json(await current());
  });

  router.put("/risk-thresholds", ...write, async (req, res) => {
    const input = parseOr400(RiskThresholdsSchema, req.body, req, res);
    if (!input) return;
    const changed = await save(req, res, "risk.thresholds", input);
    res.json({ changed, ...(await current()) });
  });

  router.put("/disabled-rules", ...write, async (req, res) => {
    const input = parseOr400(DisabledBodySchema, req.body, req, res);
    if (!input) return;
    const rules = [...new Set(input.rules)].sort();
    const changed = await save(req, res, "rules.disabled", rules);
    res.json({ changed, ...(await current()) });
  });

  return router;
}
