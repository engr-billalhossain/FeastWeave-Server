import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import { pino } from "pino";

import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { connectDatabase } from "../src/db/connection.js";
import { setupDatabase } from "../src/db/schema.js";
import { seedDevelopment } from "../src/db/seed.js";

const env = parseEnv({
  NODE_ENV: "test",
  PORT: process.env.E2E_API_PORT ?? "45505",
  CLIENT_ORIGIN: process.env.E2E_CLIENT_ORIGIN ?? "http://127.0.0.1:45506",
  BETTER_AUTH_URL: process.env.E2E_CLIENT_ORIGIN ?? "http://127.0.0.1:45506",
  BETTER_AUTH_SECRET: randomBytes(36).toString("base64"),
});
const replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
const db = await connectDatabase({ uri: replica.getUri(), name: "feastweave_e2e_test" });
await setupDatabase(db);
await seedDevelopment(db, "test");
// Only this ephemeral replica set contains login identities for the demo principals.
// Real sign-in, token checks and profile authorization still run in createApp.
const password = process.env.FEASTWEAVE_E2E_PASSWORD;
if (password) {
  const fixtures = betterAuth({
    database: mongodbAdapter(db, { client: db.client }),
    baseURL: env.CLIENT_ORIGIN,
    secret: env.BETTER_AUTH_SECRET!,
    emailAndPassword: { enabled: true },
    logger: { disabled: true },
  });
  for (const [key, role] of Object.entries({ A1: "Admin", M1: "Manager", C1: "Customer" })) {
    const { user } = await fixtures.api.signUpEmail({
      body: {
        name: "Flow " + role,
        email: "flow-" + role.toLowerCase() + "@example.test",
        password,
      },
    });
    const result = await db
      .collection("profiles")
      .updateOne({ userId: "dev:" + key }, { $set: { userId: user.id } });
    if (result.matchedCount !== 1) throw new Error("Missing fixture principal");
  }
}
const server = createApp(env, pino({ level: "silent" }), db).listen(env.PORT, "127.0.0.1");
await once(server, "listening");

async function shutdown() {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  await db.client.close();
  await replica.stop();
}

process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
