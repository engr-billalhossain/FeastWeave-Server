// Opt-in development environment. All data stays in this ignored project folder.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadEnvFile } from "node:process";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import { connectDatabase } from "../src/db/connection.js";
import { setupDatabase } from "../src/db/schema.js";

if (existsSync(".env")) loadEnvFile();
if (process.env.NODE_ENV && process.env.NODE_ENV !== "development") {
  throw new Error("dev:local runs only in development.");
}
const dbPath = resolve(".local/mongo");
mkdirSync(dbPath, { recursive: true });
if (!process.env.BETTER_AUTH_SECRET) {
  const path = ".local/auth-secret";
  if (!existsSync(path))
    writeFileSync(path, randomBytes(48).toString("base64url"), { flag: "wx", mode: 0o600 });
  process.env.BETTER_AUTH_SECRET = readFileSync(path, "utf8");
}
const replica = await MongoMemoryReplSet.create({
  instanceOpts: [{ dbPath, port: 27187, launchTimeout: 60000 }],
  replSet: { name: "feastweave", count: 1, ip: "127.0.0.1", storageEngine: "wiredTiger" },
});
async function stop() {
  await replica.stop({ doCleanup: false, force: false });
}
process.once("SIGINT", () => void stop());
process.once("SIGTERM", () => void stop());
try {
  process.env.MONGODB_URI = replica.getUri();
  process.env.MONGODB_DB = "feastweave_dev";
  const db = await connectDatabase({ uri: process.env.MONGODB_URI, name: process.env.MONGODB_DB });
  try {
    await setupDatabase(db);
  } finally {
    await db.client.close();
  }
  await import("../src/server.js");
  if (process.exitCode) await stop();
} catch (error) {
  await stop();
  throw error;
}
