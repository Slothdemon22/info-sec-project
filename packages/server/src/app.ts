import { randomUUID } from "node:crypto";
import cookieParser from "cookie-parser";
import express, { type ErrorRequestHandler, type Express } from "express";
import helmet from "helmet";
import { apiError, ERROR_CODES } from "@policytwin/shared";
import type { Db } from "./db";
import type { Redis } from "./redis";
import { appendAudit } from "./audit";
import { requestIdOf } from "./auth";
import { csrfProtection } from "./csrf";
import { createAuthDeps, type AppOptions } from "./deps";
import { classifyError, consoleErrorLogger } from "./errors";
import { dummyHash } from "./passwords";
import { apiRateLimit } from "./ratelimit";
import { analysisRouter } from "./routes/analysis";
import { auditRouter } from "./routes/audit";
import { authRouter } from "./routes/auth";
import { configRouter } from "./routes/config";
import { modelsRouter } from "./routes/models";
import { parseTrustProxy } from "./env";
import { rejectNul } from "./http";
import { reportsRouter } from "./routes/reports";
import { reviewsRouter } from "./routes/reviews";
import { usersRouter } from "./routes/users";
import { versionsRouter } from "./routes/versions";

export type { AppOptions } from "./deps";

export function createApp(db: Db, redis: Redis, options: AppOptions = {}): Express {
  const authDeps = createAuthDeps(db, redis, options);
  const logError = options.logError ?? consoleErrorLogger;
  void dummyHash(); // warm up so the first unknown-user login is not slower than later ones

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", options.trustProxy ?? parseTrustProxy(process.env.TRUST_PROXY));
  app.disable("etag"); // responses are never cached, so validators only add noise
  app.use(helmet());

  // Every request gets a fresh server-generated id. A client-supplied X-Request-Id is ignored, so
  // nobody can inject their own value into logs or error bodies.
  app.use((req, res, next) => {
    const id = randomUUID();
    (req as unknown as { id: string }).id = id;
    res.setHeader("X-Request-Id", id);
    // API answers describe live, per-user data: never let a browser or proxy keep them.
    res.setHeader("Cache-Control", "no-store");
    // The API is same-origin only, so there is no CORS preflight. Express would otherwise answer
    // OPTIONS automatically with the list of methods a path supports, which only helps an attacker.
    if (req.method === "OPTIONS") {
      res.status(404).json(apiError("NOT_FOUND", id));
      return;
    }
    next();
  });

  // Health comes before the limiter and the body parsers so monitoring keeps working under load.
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

  app.use(apiRateLimit(authDeps));
  // Body size cap: oversized input is rejected before processing (T-final).
  app.use(express.json({ limit: "256kb" }));
  app.use(rejectNul);
  app.use(cookieParser());
  // Global, so every future state-changing route is CSRF-protected by default.
  app.use(csrfProtection(authDeps));

  app.use("/api/auth", authRouter(authDeps));
  app.use("/api/users", usersRouter(authDeps));
  app.use("/api/config", configRouter(authDeps));
  app.use("/api/audit", auditRouter(authDeps));
  app.use("/api/models", modelsRouter(authDeps));
  app.use("/api", analysisRouter(authDeps));
  app.use("/api", versionsRouter(authDeps));
  app.use("/api", reviewsRouter(authDeps));
  app.use("/api", reportsRouter(authDeps));

  app.use((req, res) => {
    res.status(404).json(apiError("NOT_FOUND", requestIdOf(req)));
  });

  // Express identifies error handlers by their 4-argument signature, so `_next` must stay.
  const onError: ErrorRequestHandler = async (err, req, res, _next) => {
    const requestId = requestIdOf(req);
    const code = classifyError(err);

    if (code === "INTERNAL") {
      // Only real server faults are logged and audited. Client mistakes (bad JSON, bad encoding,
      // oversized bodies) would otherwise let anyone fill the audit log with junk.
      const e = err instanceof Error ? err : new Error("non-error thrown");
      logError({ requestId, method: req.method, path: req.path, name: e.name, message: e.message, stack: e.stack });
      try {
        await appendAudit(db, {
          actorId: null, action: "failure", target: `${req.method} ${req.path}`, outcome: "failure",
          details: { code, requestId: requestId ?? null },
        });
      } catch {
        // Never let an audit failure leak details or hang the response.
      }
    }
    if (res.headersSent) {
      res.end();
      return;
    }
    // The client only ever gets the stable code, its generic message and the request id.
    res.status(ERROR_CODES[code].status).json(apiError(code, requestId));
  };
  app.use(onError);

  return app;
}
