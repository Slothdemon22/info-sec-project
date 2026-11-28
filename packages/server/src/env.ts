import { fileURLToPath } from "node:url";

/** Loads the repo-root .env (if present) without overriding variables already set. */
export function loadEnv(): void {
  try {
    process.loadEnvFile(fileURLToPath(new URL("../../../.env", import.meta.url)));
  } catch {
    // No .env file: rely on the real environment (e.g. CI).
  }
}

/**
 * How many proxies sit in front of the server (a load balancer, Cloudflare, nginx). Behind a proxy
 * every request seems to come from the proxy's address, so the per-address rate limits would treat
 * all people as one. Naming the number of hops makes Express take the real address from
 * X-Forwarded-For, counting only that many from the right, so a client cannot invent its own.
 * Empty, "0" or "false" means no proxy. "true" is refused because it would trust any header.
 */
export function parseTrustProxy(value: string | undefined): number | false {
  const v = (value ?? "").trim().toLowerCase();
  if (v === "" || v === "0" || v === "false") return false;
  if (/^[1-9]$/.test(v)) return Number(v);
  throw new Error("TRUST_PROXY must be the number of proxies in front of the server, from 0 to 9.");
}
