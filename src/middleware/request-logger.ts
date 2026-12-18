import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import type { Logger } from "pino";

export function requestLogger(logger: Logger): RequestHandler {
  return (req, res, next) => {
    const requestId = randomUUID();
    const start = performance.now();
    res.setHeader("X-Request-Id", requestId);

    res.once("close", () => {
      // Record the route template only. Raw URLs can contain tokens or personal data.
      const entry = {
        requestId,
        method: req.method,
        route: req.route ? req.baseUrl + req.route.path : undefined,
        status: res.statusCode,
        durationMs: Math.round(performance.now() - start),
      };
      if (!res.writableFinished) logger.warn(entry, "Request aborted");
      else if (res.statusCode >= 500) logger.error(entry, "Request failed");
      else logger.info(entry, "Request completed");
    });
    next();
  };
}
