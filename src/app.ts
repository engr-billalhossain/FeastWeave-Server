import type { IncomingMessage, ServerResponse } from "node:http";
import cors from "cors";
import express from "express";
import type { Db } from "mongodb";
import { pino, type Logger } from "pino";

import { parseEnv, type Env } from "./config/env.js";
import { connectDatabase, databaseConfig } from "./db/connection.js";
import { checkDatabase } from "./db/schema.js";
import { ApiError, errorHandler, notFound } from "./middleware/error-handler.js";
import { requestLogger } from "./middleware/request-logger.js";
import { analyticsRouter } from "./modules/analytics/analytics.routes.js";
import { adminRouter } from "./modules/admin/admin.routes.js";
import { mountAuth } from "./modules/auth/auth.routes.js";
import { protectedRouter } from "./modules/auth/protected.routes.js";
import { savedRouter } from "./modules/catalogue/saved.routes.js";
import { reviewRouter } from "./modules/reviews/review.routes.js";
import { catalogueRouter } from "./modules/catalogue/catalogue.routes.js";
import { categoryRouter } from "./modules/categories/category.routes.js";
import { bookingRouter } from "./modules/bookings/booking.routes.js";
import { healthRouter } from "./modules/health/health.routes.js";
import { mediaRouter } from "./modules/media/media.routes.js";
import { packageRouter } from "./modules/packages/package.routes.js";
import { paymentRouter } from "./modules/payments/payment.routes.js";
import { assistantRateLimit, assistantRouter } from "./modules/assistant/assistant.routes.js";

function createHttpApp(env: Env, logger: Logger) {
  const app = express();
  app.disable("x-powered-by");
  app.use(requestLogger(logger));
  app.use((_req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    });
    if (env.NODE_ENV === "production") res.set("Strict-Transport-Security", "max-age=31536000");
    next();
  });
  app.use(
    cors({
      origin: [env.CLIENT_ORIGIN],
      credentials: true,
      exposedHeaders: ["X-Request-Id", "ETag"],
    }),
  );
  app.get("/", healthRouter);
  app.use(["/api/v1/health", "/health"], healthRouter);
  return app;
}

function createApi(env: Env, logger: Logger, db?: Db) {
  const app = express.Router();
  // Better Auth consumes the incoming request stream.
  const auth = mountAuth(app, env, db, logger);
  app.use(
    "/api/v1/assistant/messages",
    assistantRateLimit,
    express.json({ limit: "8kb" }),
    assistantRouter(env, db, logger),
  );
  app.use(express.json({ limit: "100kb" }));

  app.use(
    "/api/v1/payments/sslcommerz",
    express.urlencoded({ extended: false, limit: "10kb", parameterLimit: 50 }),
  );

  app.get("/api/v1/ready", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    const unavailable = new ApiError(503, "NOT_READY", "Database unavailable.");
    if (!db) throw unavailable;
    try {
      await db.command({ ping: 1 }, { timeoutMS: 2000 });
    } catch {
      throw unavailable;
    }
    res.json({ data: { status: "ok" } });
  });

  app.use("/api/v1", mediaRouter(env, auth, db));
  app.use("/api/v1", catalogueRouter(db));
  app.use("/api/v1", categoryRouter(env, auth, db));
  app.use("/api/v1", adminRouter(env, auth, db));
  app.use("/api/v1/management/packages", packageRouter(env, auth, db));
  app.use("/api/v1/bookings", bookingRouter(env, auth, db));
  app.use("/api/v1/analytics", analyticsRouter(env, auth, db));
  app.use("/api/v1/payments", paymentRouter(env, auth, db));
  app.use("/api/v1/me/wishlist", savedRouter(env, auth, db));
  app.use("/api/v1/reviews", reviewRouter(env, auth, db));
  app.use("/api/v1", protectedRouter(env, auth, db));
  app.use(notFound);
  return app;
}

export function createApp(env: Env, logger: Logger, db?: Db) {
  const app = createHttpApp(env, logger);
  app.use(createApi(env, logger, db));
  app.use(errorHandler);
  return app;
}

async function initializeApi(env: Env, logger: Logger) {
  const db = await connectDatabase(databaseConfig(env));
  try {
    await checkDatabase(db);
    return createApi(env, logger, db);
  } catch (error) {
    await db.client.close();
    throw error;
  }
}

function createVercelApp() {
  const env = parseEnv({ ...process.env, NODE_ENV: process.env.NODE_ENV ?? "production" });
  const logger = pino({ base: { service: "feastweave-api", environment: env.NODE_ENV } });
  const app = createHttpApp(env, logger);
  // Concurrent cold requests share one pool. A failed startup can be retried.
  let api: Promise<express.Router> | undefined;
  app.use(async (req, res, next) => {
    api ??= initializeApi(env, logger).catch(() => {
      api = undefined;
      logger.error("API initialization failed. Check MongoDB connectivity and schema.");
      throw new ApiError(503, "NOT_READY", "Database unavailable.");
    });
    const router = await api;
    router(req, res, next);
  });
  app.use(errorHandler);
  return app;
}

let vercelApp: express.Express | undefined;

// Vercel imports this module directly. Only server.ts owns a port and background timers.
export default function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    vercelApp ??= createVercelApp();
  } catch {
    console.error("API configuration is invalid. Check the server environment.");
    res.writeHead(503, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ error: { code: "NOT_READY", message: "API unavailable." } }));
    return;
  }
  vercelApp(req, res);
}
