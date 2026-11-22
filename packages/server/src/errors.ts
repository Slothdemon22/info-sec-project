import type { ErrorCode } from "@policytwin/shared";

/** Owner: account 1. Turns any thrown value into one of the stable public error codes. */

/**
 * Client mistakes reported by Express or its body parser (bad JSON, bad percent-encoding, unknown
 * charset, too large) keep a 4xx code. Everything else is an internal fault.
 */
export function classifyError(err: unknown): ErrorCode {
  const e = (err ?? {}) as { status?: unknown; statusCode?: unknown; type?: unknown };
  const status = typeof e.status === "number" ? e.status : typeof e.statusCode === "number" ? e.statusCode : undefined;
  if (e.type === "entity.too.large" || status === 413) return "PAYLOAD_TOO_LARGE";
  if (e.type === "charset.unsupported" || e.type === "encoding.unsupported" || status === 415) return "UNSUPPORTED_MEDIA";
  if (status !== undefined && status >= 400 && status < 500) return "VALIDATION_FAILED";
  return "INTERNAL";
}

export interface ErrorInfo {
  requestId: string | undefined;
  method: string;
  path: string;
  name: string;
  message: string;
  stack: string | undefined;
}

export type ErrorLogger = (info: ErrorInfo) => void;

/** Server-side log line. It goes to stderr only; clients never see any of it. */
export const consoleErrorLogger: ErrorLogger = (info) => {
  console.error(JSON.stringify({ level: "error", ...info }));
};
