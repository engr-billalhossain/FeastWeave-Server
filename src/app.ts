import cors from "cors";
import express from "express";
import type { Logger } from "pino";

import type { Env } from "./config/env.js";
import { errorHandler, notFound } from "./middleware/error-handler.js";
import { requestLogger } from "./middleware/request-logger.js";
import { healthRouter } from "./modules/health/health.routes.js";

export function createApp(env: Env, logger: Logger) {
  const app = express();
  app.disable("x-powered-by");
  app.use(requestLogger(logger));
  app.use(
    cors({
      origin: [env.CLIENT_ORIGIN],
      credentials: true,
      exposedHeaders: ["X-Request-Id"],
    }),
  );
  app.use(express.json({ limit: "100kb" }));

  app.use(["/api/v1/health", "/health"], healthRouter);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
