import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { pino } from "pino";
import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { databaseConfig } from "../src/db/connection.js";
import { assertSeedTarget } from "../src/db/seed.js";

test("database settings are paired, private and required in production", () => {
  const uri = "mongodb://localhost:27017";
  assert.deepEqual(databaseConfig(parseEnv({ MONGODB_URI: uri, MONGODB_DB: "feastweave_dev" })), {
    uri,
    name: "feastweave_dev",
  });
  assert.throws(() => parseEnv({ MONGODB_URI: uri }), /MONGODB_DB/);
  assert.throws(() => parseEnv({ NODE_ENV: "production" }), /MONGODB_URI/);
  assert.throws(() => databaseConfig(parseEnv({})), /MONGODB_URI/);
  for (const name of ["", "a/b", "admin", "local", "config"]) {
    assert.throws(() => parseEnv({ MONGODB_URI: uri, MONGODB_DB: name }), /MONGODB_DB/);
  }
  assert.throws(
    () => parseEnv({ MONGODB_URI: "https://secret@example.org", MONGODB_DB: "valid" }),
    (error: Error) => !error.message.includes("secret") && error.message.includes("MONGODB_URI"),
  );
});

test("seed refuses production or a database without an explicit development/test suffix", () => {
  assert.throws(() => assertSeedTarget("production", "feastweave_dev"));
  assert.throws(() => assertSeedTarget("development", "feastweave"));
  assert.throws(() => assertSeedTarget("test", "feastweave_test_backup"));
  assertSeedTarget("development", "feastweave_dev");
  assertSeedTarget("test", "feastweave_test");
});

test("an unconfigured development API is live but not database-ready", async (t) => {
  const app = createApp(parseEnv({}), pino({ level: "silent" }));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
  });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = "http://127.0.0.1:" + address.port;
  assert.equal((await fetch(base + "/health")).status, 200);
  const response = await fetch(base + "/api/v1/ready");
  assert.equal(response.status, 503);
  assert.partialDeepStrictEqual(await response.json(), { error: { code: "NOT_READY" } });
  for (const path of [
    "/categories",
    "/categories/lunch",
    "/admin/categories",
    "/packages",
    "/packages?featured=true",
    "/management/packages",
  ]) {
    assert.equal((await fetch(base + "/api/v1" + path)).status, 503);
  }
});
