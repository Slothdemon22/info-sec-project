export const AUDIT_ACTIONS = [
  "login",
  "login_failed",
  "logout",
  "config_change",
  "submission",
  "decision",
  "export",
  "access_denied",
  "admin_action",
  "user_change",
  "password_change",
  "model_change",
  "analysis_run",
  "failure",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** Append-only, hash-chained. `details` must never contain secrets or unnecessary personal data. */
export interface AuditEvent {
  id: number;
  timestamp: string;
  actorId: string | null;
  action: AuditAction;
  target: string | null;
  outcome: "success" | "denied" | "failure";
  details: Record<string, string | number | boolean | null>;
  prevHash: string;
  hash: string;
}

const SENSITIVE_KEYS = /pass(word)?|token|secret|authorization|cookie|pat/i;

export function redact(
  details: Record<string, unknown>,
): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(details)) {
    if (SENSITIVE_KEYS.test(k)) out[k] = "[REDACTED]";
    else if (v === null || ["string", "number", "boolean"].includes(typeof v))
      out[k] = v as string | number | boolean | null;
    else out[k] = "[OBJECT]";
  }
  return out;
}
