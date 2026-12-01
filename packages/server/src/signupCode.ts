import { createHash, timingSafeEqual } from "node:crypto";
import type { Role } from "@policytwin/shared";

/**
 * Owner: account 1. Sign-up by access code. When SIGNUP_CODE is set, a person who gives that code at
 * sign-up gets an account that is open straight away, with no administrator in between. The code is
 * the gate and must be kept private: whoever has it can read every model.
 *
 * A short code, such as a 4-digit number, is allowed because it is easy to hand out. It cannot be
 * guessed by trying them all: each address gets a few tries an hour, the bot check runs first, and
 * after CODE_WRONG_LIMIT wrong codes in an hour from anywhere, codes are refused for the rest of that hour.
 */

/** The roles a code may grant. Never an administrator, and never more than a person could be given by hand and trusted with. */
export const CODE_ROLES = ["viewer", "analyst"] as const satisfies readonly Role[];
export const CODE_MIN_LENGTH = 4;
export const CODE_MAX_LENGTH = 128;
/** Wrong codes allowed per window across the whole site before codes are refused until it ends. With a 4-digit code this makes trying all 10,000 take months. */
export const CODE_WRONG_LIMIT = 20;

export interface CodeConfig {
  code: string;
  role: (typeof CODE_ROLES)[number];
}

/** Reads SIGNUP_CODE and SIGNUP_CODE_ROLE. Null (off) when there is no code; an error for a code that is too short or a role that is not allowed. */
export function codeFromEnv(env: Record<string, string | undefined> = process.env): CodeConfig | null {
  const code = env.SIGNUP_CODE?.trim() ?? "";
  if (!code) return null;
  if (code.length < CODE_MIN_LENGTH || code.length > CODE_MAX_LENGTH) throw new Error(`SIGNUP_CODE must be ${CODE_MIN_LENGTH} to ${CODE_MAX_LENGTH} characters.`);
  if (/[\u0000-\u001f\u007f]/.test(code)) throw new Error("SIGNUP_CODE must not contain control characters.");
  const role = (env.SIGNUP_CODE_ROLE?.trim().toLowerCase() || "viewer") as (typeof CODE_ROLES)[number];
  if (!CODE_ROLES.includes(role)) throw new Error(`SIGNUP_CODE_ROLE must be one of: ${CODE_ROLES.join(", ")}.`);
  return { code, role };
}

const digest = (s: string) => createHash("sha256").update(s).digest();

/** Compares in constant time (over hashes, so length does not leak either). */
export function codeMatches(expected: string, given: string): boolean {
  return timingSafeEqual(digest(expected), digest(given));
}

export type SignupMode = "off" | "approval" | "code" | "both";

/** What the sign-up page should offer: nothing, a request that needs approval, an access code, or either. */
export function signupMode(approval: boolean, code: CodeConfig | null): SignupMode {
  return approval && code ? "both" : code ? "code" : approval ? "approval" : "off";
}
