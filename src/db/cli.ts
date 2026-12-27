import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { MongoServerError } from "mongodb";
import { bootstrapAdmin } from "../modules/admin/admin.service.js";
import { parseEnv } from "../config/env.js";
import { connectDatabase, databaseConfig } from "./connection.js";
import { checkDatabase, setupDatabase } from "./schema.js";
import {
  assertSeedTarget,
  seedCateringMenus,
  seedDevelopment,
  seedSampleCatalogue,
} from "./seed.js";

if (existsSync(".env")) loadEnvFile();
const env = parseEnv(process.env);
const config = databaseConfig(env);
const action = process.argv[2];
if (action !== "setup" && action !== "seed" && action !== "menus" && action !== "admin")
  throw new Error("Expected setup, admin, menus or seed.");
if (action === "seed" || action === "menus") assertSeedTarget(env.NODE_ENV, config.name);

try {
  const db = await connectDatabase(config);
  try {
    if (action === "admin") await bootstrapAdmin(db, process.env.BOOTSTRAP_ADMIN_USER_ID ?? "");
    else if (action === "menus") {
      await checkDatabase(db);
      const added = await seedCateringMenus(db, env.NODE_ENV);
      console.log("Added " + added + " catering packages.");
    } else await setupDatabase(db);
    if (action === "seed") {
      await seedDevelopment(db, env.NODE_ENV);
      await seedSampleCatalogue(db, env.NODE_ENV);
    }
    console.log("Database " + action + " complete for " + db.databaseName);
  } finally {
    await db.client.close();
  }
} catch (error) {
  const code = error instanceof MongoServerError ? error.code : "connection or schema";
  console.error(
    action === "admin"
      ? "First admin enrollment refused. Check setup, account verification, existing admins and commitments."
      : "Database " +
          action +
          " failed (" +
          code +
          "). Check replica set, permissions, data and indexes.",
  );
  process.exitCode = 1;
}
