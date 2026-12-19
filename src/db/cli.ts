import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { MongoServerError } from "mongodb";
import { parseEnv } from "../config/env.js";
import { connectDatabase, databaseConfig } from "./connection.js";
import { setupDatabase } from "./schema.js";
import { assertSeedTarget, seedDevelopment } from "./seed.js";

if (existsSync(".env")) loadEnvFile();
const env = parseEnv(process.env);
const config = databaseConfig(env);
const action = process.argv[2];
if (action !== "setup" && action !== "seed") throw new Error("Expected setup or seed.");
if (action === "seed") assertSeedTarget(env.NODE_ENV, config.name);

try {
  const db = await connectDatabase(config);
  try {
    await setupDatabase(db);
    if (action === "seed") await seedDevelopment(db, env.NODE_ENV);
    console.log("Database " + action + " complete for " + db.databaseName);
  } finally {
    await db.client.close();
  }
} catch (error) {
  const code = error instanceof MongoServerError ? error.code : "connection or schema";
  console.error(
    "Database " +
      action +
      " failed (" +
      code +
      "). Check replica set, permissions, data and indexes.",
  );
  process.exitCode = 1;
}
