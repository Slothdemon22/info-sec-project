import { fileURLToPath } from "node:url";

/** Loads the repo-root .env (if present) without overriding variables already set. */
export function loadEnv(): void {
  try {
    process.loadEnvFile(fileURLToPath(new URL("../../../.env", import.meta.url)));
  } catch {
    // No .env file: rely on the real environment (e.g. CI).
  }
}
