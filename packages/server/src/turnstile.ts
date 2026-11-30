/**
 * Owner: account 1. Cloudflare Turnstile: a bot check on sign-in. When a secret key is configured
 * the sign-in form must carry a token that Cloudflare vouches for. Without a secret the check is
 * off, which is how local development and the tests run.
 */

export const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export interface SiteverifyAnswer {
  success: boolean;
  hostname?: string;
  "error-codes"?: string[];
}

export type Verifier = (input: { secret: string; token: string; ip?: string }) => Promise<SiteverifyAnswer>;

export interface TurnstileConfig {
  /** Secret key. Never sent to the browser. */
  secret: string;
  /** Site key. Public: the browser needs it to show the check. */
  siteKey: string;
  /** If not empty, the check must have been passed on one of these host names. */
  hostnames: string[];
  /** Replaceable so tests never call Cloudflare. */
  verify?: Verifier;
}

export type TurnstileResult = "ok" | "missing" | "failed" | "unavailable";

const KEY = /^[A-Za-z0-9_-]{10,100}$/;
const HOST = /^[a-z0-9.-]{1,253}$/i;

/** Reads TURNSTILE_SECRET_KEY, TURNSTILE_SITE_KEY and TURNSTILE_HOSTNAMES. Null (off) unless both keys are present and look right. */
export function turnstileFromEnv(env: Record<string, string | undefined> = process.env): TurnstileConfig | null {
  const secret = env.TURNSTILE_SECRET_KEY?.trim() ?? "";
  const siteKey = env.TURNSTILE_SITE_KEY?.trim() ?? "";
  if (!secret && !siteKey) return null;
  if (!KEY.test(secret) || !KEY.test(siteKey)) {
    throw new Error("TURNSTILE_SECRET_KEY and TURNSTILE_SITE_KEY must both be set, using only letters, digits, - and _.");
  }
  const hostnames = (env.TURNSTILE_HOSTNAMES ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (hostnames.some((h) => !HOST.test(h))) throw new Error("TURNSTILE_HOSTNAMES must be a comma-separated list of host names.");
  return { secret, siteKey, hostnames };
}

/** Asks Cloudflare whether a token is genuine. Times out after 5 seconds. */
export const cloudflareVerifier: Verifier = async ({ secret, token, ip }) => {
  const body = new URLSearchParams({ secret, response: token });
  if (ip) body.set("remoteip", ip);
  const res = await fetch(SITEVERIFY_URL, { method: "POST", body, signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`siteverify answered ${res.status}`);
  return (await res.json()) as SiteverifyAnswer;
};

/**
 * Checks the token that came with a sign-in. Fails closed: if Cloudflare cannot be reached the
 * answer is "unavailable", never "ok".
 */
export async function checkTurnstile(config: TurnstileConfig, token: string | undefined, ip?: string): Promise<TurnstileResult> {
  if (!token) return "missing";
  try {
    const answer = await (config.verify ?? cloudflareVerifier)({ secret: config.secret, token, ip });
    if (answer.success !== true) return "failed";
    if (config.hostnames.length > 0 && !config.hostnames.includes((answer.hostname ?? "").toLowerCase())) return "failed";
    return "ok";
  } catch {
    return "unavailable";
  }
}
