import type { Request, Response } from "express";
import { currentUser, denyAccess, type AuthDeps } from "./auth";

/**
 * Owner: account 1. Only a model's owner or an administrator may change it. Anyone else gets the
 * generic 403 and an `access_denied` audit event. Returns true when the caller may proceed.
 */
export async function mayModify(deps: AuthDeps, req: Request, res: Response, ownerId: string): Promise<boolean> {
  const user = currentUser(res);
  if (user.role === "admin" || user.id === ownerId) return true;
  await denyAccess(deps, req, res, { reason: "not_owner" });
  return false;
}
