import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { pino } from "pino";

import { createApp } from "./app.js";
import { parseEnv } from "./config/env.js";

if (existsSync(".env")) loadEnvFile();

const env = parseEnv(process.env);
const logger = pino({ base: { service: "feastweave-api", environment: env.NODE_ENV } });
const app = createApp(env, logger);

app.listen(env.PORT, (error) => {
  if (error) {
    logger.fatal({ error: error.message }, "Failed to start the API");
    process.exitCode = 1;
    return;
  }

  logger.info({ port: env.PORT }, "API listening");
});
