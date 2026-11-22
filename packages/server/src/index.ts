import { createApp } from "./app";
import { ensureBootstrapAdmin } from "./bootstrap";
import { migrate, openDb } from "./db";
import { loadEnv } from "./env";
import { openRedis } from "./redis";
import { createShutdown } from "./shutdown";

loadEnv();
const db = openDb();
await migrate(db);

const bootstrap = await ensureBootstrapAdmin(db);
if (bootstrap === "created") console.log("Created the first administrator from BOOTSTRAP_ADMIN_* settings.");
if (bootstrap === "invalid") console.error("BOOTSTRAP_ADMIN_* settings were rejected (username or password policy); no admin created.");
if (bootstrap === "not_configured") console.warn("No users exist. Set BOOTSTRAP_ADMIN_USERNAME and BOOTSTRAP_ADMIN_PASSWORD to create the first admin.");

const redis = await openRedis();
const port = Number(process.env.PORT ?? 3000);

// Bind to localhost only: this is a local demonstration system.
const server = createApp(db, redis).listen(port, "127.0.0.1", () => {
  console.log(`PolicyTwin API listening on http://127.0.0.1:${port}`);
});

const shutdown = createShutdown(server, [
  { name: "database", close: () => db.end() },
  { name: "redis", close: async () => void (await redis.quit()) },
]);
const stop = (reason: string, code = 0) => void shutdown(reason).then((ok) => process.exit(ok ? code : 1));

process.once("SIGINT", () => stop("SIGINT"));
process.once("SIGTERM", () => stop("SIGTERM"));
process.on("unhandledRejection", (reason) => {
  console.error("Unhandled rejection:", reason instanceof Error ? `${reason.name}: ${reason.message}` : "unknown");
});
process.on("uncaughtException", (err) => {
  console.error("Uncaught exception:", `${err.name}: ${err.message}`);
  stop("uncaughtException", 1);
});
