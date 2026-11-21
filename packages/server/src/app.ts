import { randomUUID } from "node:crypto";
import cookieParser from "cookie-parser";
import express, { type ErrorRequestHandler, type Express } from "express";
import helmet from "helmet";
import { apiError, ERROR_CODES } from "@policytwin/shared";
import type { Db } from "./db";
import type { Redis } from "./redis";
import { appendAudit } from "./audit";
import { csrfProtection } from "./csrf";
import { createAuthDeps, type AppOptions } from "./deps";
import { dummyHash } from "./passwords";
import { authRouter } from "./routes/auth";
import { analysisRouter } from "./routes/analysis";
import { auditRouter } from "./routes/audit";
import { configRouter } from "./routes/config";
import { reportsRouter } from "./routes/reports";
import { modelsRouter } from "./routes/models";
import { reviewsRouter } from "./routes/reviews";
import { usersRouter } from "./routes/users";
import { versionsRouter } from "./routes/versions";

export type { AppOptions } from "./deps";

export function createApp(db: Db, redis: Redis, options: AppOptions = {}): Express {
  const authDeps = createAuthDeps(db, redis, options);
  void dummyHash(); // warm up so the first unknown-user login is not slower than later ones

  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use((req, res, next) => {
    (req as unknown as { id: string }).id = randomUUID();
    res.setHeader("X-Request-Id", (req as unknown as { id: string }).id);
    next();
  });
  // Body size cap: oversized input is rejected before processing (T-final).
  app.use(express.json({ limit: "256kb" }));
  app.use(cookieParser());
  // Global, so every future state-changing route is CSRF-protected by default.
  app.use(csrfProtection(authDeps));

  app.get("/api/health", async (_req, res) => {
    const [database, cache] = await Promise.all([
      db.query("SELECT 1").then(() => true, () => false),
      redis.ping().then((r) => r === "PONG", () => false),
    ]);
    // Booleans only: no connection details or error text are exposed.
    res.status(database && cache ? 200 : 503).json({
      status: database && cache ? "ok" : "degraded",
      database,
      cache,
    });
  });

  app.use("/api/auth", authRouter(authDeps));
  app.use("/api/users", usersRouter(authDeps));
  app.use("/api/config", configRouter(authDeps));
  app.use("/api/audit", auditRouter(authDeps));
  app.use("/api/models", modelsRouter(authDeps));
  app.use("/api", analysisRouter(authDeps));
  app.use("/api", versionsRouter(authDeps));
  app.use("/api", reviewsRouter(authDeps));
  app.use("/api", reportsRouter(authDeps));

  // TODO(account 1): user admin, model, review and report routes. Protect each one with
  // `...requirePermission(authDeps, "<permission>")` from ./auth.

  app.use((req, res) => {
    res.status(404).json(apiError("NOT_FOUND", (req as unknown as { id: string }).id));
  });

  // Express identifies error handlers by their 4-argument signature, so `_next` must stay.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const onError: ErrorRequestHandler = async (err, req, res, _next) => {
    const requestId = (req as unknown as { id: string }).id;
    const tooLarge = (err as { type?: string }).type === "entity.too.large";
    const malformed = (err as { type?: string }).type === "entity.parse.failed";
    const code = tooLarge ? "PAYLOAD_TOO_LARGE" : malformed ? "VALIDATION_FAILED" : "INTERNAL";
    // Details go to the audit log only; the client gets a generic, stable error.
    try {
      await appendAudit(db, { actorId: null, action: "failure", target: req.path, outcome: "failure", details: { code, requestId } });
    } catch {
      // Never let an audit failure leak details or hang the response.
    }
    res.status(ERROR_CODES[code].status).json(apiError(code, requestId));
  };
  app.use(onError);

  return app;
}
