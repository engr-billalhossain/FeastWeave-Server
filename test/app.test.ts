import assert from "node:assert/strict";
import { once } from "node:events";
import { test, type TestContext } from "node:test";

import express, { type Express } from "express";
import { pino } from "pino";

import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { errorHandler } from "../src/middleware/error-handler.js";
import { requestLogger } from "../src/middleware/request-logger.js";

const env = parseEnv({ NODE_ENV: "test", CLIENT_ORIGIN: "https://client.example" });
const silent = pino({ level: "silent" });

async function listen(t: TestContext, app: Express = createApp(env, silent)) {
  const server = app.listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
  });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

test("configuration uses local defaults and rejects invalid settings", () => {
  assert.deepEqual(parseEnv({}), {
    NODE_ENV: "development",
    PORT: 5000,
    CLIENT_ORIGIN: "http://localhost:3000",
    GEMINI_MODEL: "gemini-3.5-flash-lite",
    SSLCOMMERZ_ENVIRONMENT: "sandbox",
  });
  assert.equal(parseEnv({ PORT: "8080" }).PORT, 8080);
  for (const PORT of ["", "-1", "0", "1.5", "1e3", "65536", "invalid"]) {
    assert.throws(() => parseEnv({ PORT }), /PORT/);
  }
  for (const CLIENT_ORIGIN of ["*", "ftp://host", "https://host/path", "https://user:pass@host"]) {
    assert.throws(() => parseEnv({ CLIENT_ORIGIN }), /CLIENT_ORIGIN/);
  }
  assert.throws(() => parseEnv({ NODE_ENV: "demo" }), /NODE_ENV/);
});

test("hosted checkout requires a credential pair and allows localhost only for local sandbox", () => {
  const credentials = { SSLCOMMERZ_STORE_ID: "store", SSLCOMMERZ_STORE_PASSWORD: "test" };
  const API_PUBLIC_ORIGIN = "https://payments.example.test";
  assert.throws(() => parseEnv(credentials), /API_PUBLIC_ORIGIN/);
  assert.throws(
    () => parseEnv({ ...credentials, API_PUBLIC_ORIGIN: "http://payments.example.test" }),
    /API_PUBLIC_ORIGIN/,
  );
  const loopback = "http://localhost:5000";
  assert.equal(
    parseEnv({ ...credentials, API_PUBLIC_ORIGIN: loopback }).API_PUBLIC_ORIGIN,
    loopback,
  );
  assert.throws(() => parseEnv({ SSLCOMMERZ_STORE_ID: "store", API_PUBLIC_ORIGIN }), /together/);
  assert.equal(
    parseEnv({ ...credentials, API_PUBLIC_ORIGIN }).API_PUBLIC_ORIGIN,
    API_PUBLIC_ORIGIN,
  );
});

test("health routes return uncached responses with unique, logged request IDs", async (t) => {
  const logs: string[] = [];
  const logger = pino(
    {},
    {
      write: (line) => {
        logs.push(line);
      },
    },
  );
  const base = await listen(t, createApp(env, logger));
  const ids = new Set<string>();
  for (const path of ["/", "/api/v1/health", "/health"]) {
    const response = await fetch(base + path + "?key=private-value", {
      headers: { Authorization: "Bearer private-value", Cookie: "id=private-value" },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { data: { status: "ok" } });

    const id = response.headers.get("x-request-id");
    assert.ok(id);
    ids.add(id);
    const lastLog = logs.at(-1);
    assert.ok(lastLog);
    const entry = JSON.parse(lastLog);
    assert.equal(entry.requestId, id);
    assert.equal(entry.status, 200);
    assert.equal(entry.method, "GET");
    assert.ok(entry.durationMs >= 0);
  }
  assert.equal(ids.size, 3);
  assert.doesNotMatch(logs.join(""), /private-value/);
});

test("credentialed CORS is limited to the configured client origin", async (t) => {
  const url = (await listen(t)) + "/api/v1/health";
  const allowed = await fetch(url, {
    method: "OPTIONS",
    headers: { Origin: env.CLIENT_ORIGIN, "Access-Control-Request-Method": "GET" },
  });
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get("access-control-allow-origin"), env.CLIENT_ORIGIN);
  assert.equal(allowed.headers.get("access-control-allow-credentials"), "true");
  const other = await fetch(url, { headers: { Origin: "https://other.example" } });
  assert.equal(other.headers.get("access-control-allow-origin"), null);
});

test("unknown routes and invalid bodies return structured, safe errors", async (t) => {
  const base = await listen(t);
  for (const [status, code, message, body] of [
    [404, "NOT_FOUND", "Route not found.", undefined],
    [400, "INVALID_BODY", "Invalid request body.", '{"private-value":'],
    [
      413,
      "PAYLOAD_TOO_LARGE",
      "Request body is too large.",
      JSON.stringify({ text: "a".repeat(102400) }),
    ],
  ] as const) {
    const response = await fetch(base + "/missing", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    assert.equal(response.status, status);
    const requestId = response.headers.get("x-request-id");
    assert.ok(requestId);
    assert.deepEqual(await response.json(), { error: { code, message, requestId } });
  }
});

test("unexpected errors are hidden behind a request ID", async (t) => {
  const app = express();
  app.use(requestLogger(silent));
  app.get("/", () => {
    throw new Error("private-value");
  });
  app.use(errorHandler);
  const response = await fetch(await listen(t, app));
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), {
    error: {
      code: "INTERNAL_ERROR",
      message: "An unexpected error occurred.",
      requestId: response.headers.get("x-request-id"),
    },
  });
});

test("production authentication requires secure origins, strong secrets and paired Google settings", () => {
  const valid = {
    NODE_ENV: "production",
    CLIENT_ORIGIN: "https://feast.example",
    BETTER_AUTH_SECRET: "a".repeat(40),
    GEMINI_API_KEY: "test-gemini-key",
    MONGODB_URI: "mongodb://localhost:27017",
    MONGODB_DB: "feastweave",
  };
  assert.equal(parseEnv(valid).CLIENT_ORIGIN, valid.CLIENT_ORIGIN);
  for (const override of [
    { CLIENT_ORIGIN: "http://feast.example" },
    { BETTER_AUTH_URL: "https://api.example/auth" },
    { BETTER_AUTH_URL: "http://api.example" },
    {
      SSLCOMMERZ_STORE_ID: "store",
      SSLCOMMERZ_STORE_PASSWORD: "test",
      API_PUBLIC_ORIGIN: "https://localhost:5000",
    },
    { BETTER_AUTH_SECRET: "short" },
    { BETTER_AUTH_SECRET: undefined },
    { GEMINI_API_KEY: undefined },
    { GOOGLE_CLIENT_SECRET: "alone" },
    { GOOGLE_CLIENT_ID: "alone" },
  ])
    assert.throws(() => parseEnv({ ...valid, ...override }));
});

test("an unconfigured development API fails closed for authentication", async (t) => {
  const url = await listen(t);
  const response = await fetch(url + "/api/auth/get-session");
  assert.equal(response.status, 503);
  assert.partialDeepStrictEqual(await response.json(), { code: "AUTH_UNAVAILABLE" });
  const me = await fetch(url + "/api/v1/me");
  assert.equal(me.status, 503);
  assert.partialDeepStrictEqual(await me.json(), { error: { code: "AUTH_UNAVAILABLE" } });
});
