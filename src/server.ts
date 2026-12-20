import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import type { Db } from "mongodb";
import { pino } from "pino";

import { createApp } from "./app.js";
import { parseEnv } from "./config/env.js";
import { connectDatabase, databaseConfig } from "./db/connection.js";
import { checkDatabase } from "./db/schema.js";
import { reconcileDuePayments } from "./modules/payments/payment.reconciliation.js";

if (existsSync(".env")) loadEnvFile();

const env = parseEnv(process.env);
const logger = pino({ base: { service: "feastweave-api", environment: env.NODE_ENV } });

let db: Db | undefined;
try {
  if (env.MONGODB_URI) {
    db = await connectDatabase(databaseConfig(env));
    await checkDatabase(db);
  }
  const app = createApp(env, logger, db);
  const reconciliationTimer =
    db && env.SSLCOMMERZ_STORE_ID && env.SSLCOMMERZ_STORE_PASSWORD
      ? setInterval(() => {
          void reconcileDuePayments(db!, env).catch((error: unknown) => {
            logger.warn(
              { errorName: error instanceof Error ? error.name : "UnknownError" },
              "Payment reconciliation pass failed",
            );
          });
        }, 60_000).unref()
      : undefined;
  if (reconciliationTimer) {
    void reconcileDuePayments(db!, env).catch((error: unknown) => {
      logger.warn(
        { errorName: error instanceof Error ? error.name : "UnknownError" },
        "Initial payment reconciliation pass failed",
      );
    });
  }
  const server = app.listen(env.PORT, (error) => {
    if (error) {
      logger.fatal({ error: error.message }, "Failed to start the API");
      process.exitCode = 1;
      void db?.client.close();
      return;
    }
    logger.info({ port: env.PORT, database: Boolean(db) }, "API listening");
    if (env.RESEND_FROM_EMAIL?.toLowerCase().endsWith("@resend.dev")) {
      logger.warn(
        "Resend test sender enabled. Only the Resend account email can receive real password emails.",
      );
    }
  });

  const shutdown = () => {
    if (reconciliationTimer) clearInterval(reconciliationTimer);
    server.close(() => void db?.client.close());
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
} catch {
  await db?.client.close();
  // Driver errors can include connection or document details.
  logger.fatal("API startup failed. Check the database connection and run npm run db:setup.");
  process.exitCode = 1;
}
