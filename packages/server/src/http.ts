import type { NextFunction, Request, Response } from "express";
import type { z } from "zod";
import { apiError, ERROR_CODES, type ErrorCode } from "@policytwin/shared";
import { requestIdOf } from "./auth";

/** Owner: account 1. Small helpers so every route answers errors in the same safe shape. */

const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** True for a well-formed server-generated id. Anything else is treated as "not found". */
export function isId(value: unknown): value is string {
  return typeof value === "string" && ID_PATTERN.test(value);
}

export function fail(req: Request, res: Response, code: ErrorCode, details?: string[]): void {
  res.status(ERROR_CODES[code].status).json(apiError(code, requestIdOf(req), details));
}

/** Field paths and rule names only: never the submitted values. */
export function zodDetails(error: z.ZodError): string[] {
  return error.issues.slice(0, 20).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
}

/** Validates `data`; on failure sends a 400 and returns null. */
export function parseOr400<S extends z.ZodType>(
  schema: S,
  data: unknown,
  req: Request,
  res: Response,
): z.infer<S> | null {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  fail(req, res, "VALIDATION_FAILED", zodDetails(result.error));
  return null;
}

/** True when any string, or any key, in the value contains a NUL character. PostgreSQL cannot store one. */
export function containsNul(value: unknown): boolean {
  const stack: unknown[] = [value];
  let seen = 0;
  while (stack.length > 0 && seen++ < 100_000) {
    const v = stack.pop();
    if (typeof v === "string") {
      if (v.includes("\u0000")) return true;
    } else if (Array.isArray(v)) {
      stack.push(...v);
    } else if (v !== null && typeof v === "object") {
      for (const [k, inner] of Object.entries(v)) {
        if (k.includes("\u0000")) return true;
        stack.push(inner);
      }
    }
  }
  return false;
}

/** Refuses a body or query string with a NUL character, which would otherwise end in a database fault. */
export function rejectNul(req: Request, res: Response, next: NextFunction): void {
  if (containsNul(req.body) || containsNul(req.query)) {
    fail(req, res, "VALIDATION_FAILED", ["The request contains a character that is not allowed."]);
    return;
  }
  next();
}
