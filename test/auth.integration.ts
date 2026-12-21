import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { after, before, test, type TestContext } from "node:test";
import { ClientSession, MongoError, type Db } from "mongodb";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import { z } from "zod";
import { pino } from "pino";
import { bootstrapAdmin } from "../src/modules/admin/admin.service.js";
import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { connectDatabase } from "../src/db/connection.js";
import { setupDatabase } from "../src/db/schema.js";
import { collection } from "../src/db/models.js";
import { exportJWK, generateKeyPair, SignJWT, createLocalJWKSet, jwtVerify } from "jose";

const settings = {
  NODE_ENV: "test",
  CLIENT_ORIGIN: "http://localhost:3000",
  BETTER_AUTH_SECRET: randomBytes(36).toString("base64"),
  GOOGLE_CLIENT_ID: "fixture.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "fixture",
};
const env = parseEnv(settings);
let replica: MongoMemoryReplSet;
let db: Db;

before(async () => {
  replica = await MongoMemoryReplSet.create({
    instanceOpts: [{ launchTimeout: 60000 }],
    replSet: { count: 1 },
  });
  db = await connectDatabase({ uri: replica.getUri(), name: "identity_test" });
  await setupDatabase(db);
});
after(async () => {
  await db?.client.close();
  await replica?.stop();
});

async function api(t: TestContext, config = env) {
  const server = createApp(config, pino({ level: "silent" }), db).listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
  });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const endpoint = "http://127.0.0.1:" + address.port + "/api/auth";
  return (path: string, body?: unknown, cookie = "", origin = config.CLIENT_ORIGIN) =>
    fetch(endpoint + path, {
      method: body === undefined ? "GET" : "POST",
      redirect: "manual",
      headers: { origin, cookie, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
}
const sessionResponse = z.object({
  user: z.object({ id: z.string(), name: z.string(), email: z.string() }),
  session: z.strictObject({ expiresAt: z.string() }),
  role: z.string(),
});

const credentials = {
  name: "  Mira Hassan ",
  email: "MIRA@example.test",
  password: "a good test password",
};
const cookies = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");

test("signup, persisted session, live role, password sign-in, expiry and logout", async (t) => {
  const request = await api(t);
  const created = await request("/sign-up/email", credentials);
  assert.equal(created.status, 200, await created.text());
  const cookie = cookies(created);
  const header = created.headers.get("set-cookie")!;
  assert.match(header, /HttpOnly/i);
  assert.match(header, /SameSite=Lax/i);
  assert.match(header, /Max-Age=604800/);
  assert.doesNotMatch(header, /; Secure/i);
  const restarted = await api(t);
  const session = await restarted("/get-session", undefined, cookie);
  assert.equal(session.status, 200);
  assert.match(session.headers.get("cache-control")!, /no-store/);
  const data = sessionResponse.parse(await session.json());
  assert.equal(data.user.name, "Mira Hassan");
  assert.equal(data.user.email, "mira@example.test");
  assert.equal(data.role, "Customer");

  const profiles = collection(db, "profiles");
  const profile = await profiles.findOne({ userId: data.user.id });
  assert.equal(profile?.role, "Customer");
  assert.equal(profile?.active, true);
  assert.equal(await db.collection("user").countDocuments({ role: { $exists: true } }), 0);
  const token = await restarted("/token", undefined, cookie);
  assert.equal(token.status, 200);
  const issued = z.object({ token: z.string().min(1) }).parse(await token.json());
  const jwks = z
    .object({ keys: z.array(z.looseObject({ kty: z.string() })).min(1) })
    .parse(await (await restarted("/jwks")).json());
  const { payload } = await jwtVerify(issued.token, createLocalJWKSet(jwks), {
    issuer: env.CLIENT_ORIGIN,
    audience: "feastweave-api",
    algorithms: ["EdDSA"],
  });
  assert.equal(payload.sub, data.user.id);
  assert.ok(payload.sid);
  assert.equal(payload.authorizationVersion, 1);
  await profiles.updateOne({ userId: data.user.id }, { $set: { role: "Manager" } });
  assert.equal(
    sessionResponse.parse(await (await restarted("/get-session", undefined, cookie)).json()).role,
    "Manager",
  );
  const out = await restarted("/sign-out", {}, cookie);
  assert.equal(out.status, 200);
  assert.equal(await (await request("/get-session", undefined, cookie)).json(), null);
  assert.equal((await restarted("/token", undefined, cookie)).status, 401);
  const login = { email: credentials.email, password: credentials.password };
  assert.equal((await request("/sign-in/email", { ...login, password: "incorrect" })).status, 401);
  const signed = await request("/sign-in/email", login);
  assert.equal(signed.status, 200, await signed.text());
  const second = cookies(signed);
  assert.equal(
    sessionResponse.parse(await (await request("/get-session", undefined, second)).json()).role,
    "Manager",
  );
  await profiles.updateOne({ userId: data.user.id }, { $set: { active: false } });
  assert.equal((await request("/get-session", undefined, second)).status, 403);
  assert.equal((await request("/sign-in/email", login)).status, 403);
  await db.collection("session").updateMany({}, { $set: { expiresAt: new Date(0) } });
  assert.equal(await (await request("/get-session", undefined, second)).json(), null);
});

test("signup only sends cookies from the committed transaction after a retry", async (t) => {
  const request = await api(t);
  t.mock.method(
    ClientSession.prototype,
    "commitTransaction",
    async function (this: ClientSession) {
      await this.abortTransaction();
      const error = new MongoError("Simulated write conflict");
      error.addErrorLabel("TransientTransactionError");
      throw error;
    },
    { times: 1 },
  );
  const response = await request("/sign-up/email", {
    ...credentials,
    email: "retry@example.test",
    rememberMe: false,
  });
  assert.equal(response.status, 200);
  const names = response.headers.getSetCookie().map((value) => value.split("=")[0]);
  assert.deepEqual(names.sort(), ["feastweave.dont_remember", "feastweave.session_token"]);
  assert.equal((await request("/token", undefined, cookies(response))).status, 200);
});

test("reject elevated fields, invalid payloads and untrusted origins before creating accounts", async (t) => {
  const request = await api(t);
  const social = {
    provider: "google",
    callbackURL: env.CLIENT_ORIGIN + "/login",
    errorCallbackURL: env.CLIENT_ORIGIN + "/login",
  };
  for (const fields of [
    { role: "Admin" },
    { active: true },
    { user: { role: "Manager" } },
    { additionalData: { role: "Admin" } },
  ]) {
    assert.equal((await request("/sign-up/email", { ...credentials, ...fields })).status, 400);
    assert.equal((await request("/sign-in/social", { ...social, ...fields })).status, 400);
  }
  assert.equal(
    (
      await request("/sign-in/social", {
        ...social,
        callbackURL: "https://elsewhere.example/login",
      })
    ).status,
    400,
  );
  for (const fields of [
    { name: " " },
    { password: "short" },
    { password: "x".repeat(129) },
    { email: "bad" },
  ]) {
    assert.equal((await request("/sign-up/email", { ...credentials, ...fields })).status, 400);
  }
  assert.equal(
    (await request("/sign-up/email", credentials, "", "https://other.example")).status,
    403,
  );
  assert.equal((await request("/update-user", { role: "Admin" })).status, 404);
  assert.equal((await request("/sign-out", {}, "", "https://other.example")).status, 403);
});

test("concurrent normalized email signup creates one identity and one profile", async (t) => {
  const request = await api(t);
  const results = await Promise.all(
    ["Race@example.test", " race@example.test "].map((email) =>
      request("/sign-up/email", { ...credentials, email }),
    ),
  );
  assert.equal(results.filter((response) => response.ok).length, 1);
  assert.equal(await db.collection("user").countDocuments({ email: "race@example.test" }), 1);
  const user = await db.collection("user").findOne({ email: "race@example.test" });
  assert.equal(await collection(db, "profiles").countDocuments({ userId: String(user!._id) }), 1);
});

test("Google redirect, state-bound cancellation and OAuth user provisioning", async (t) => {
  const request = await api(t);
  const callbackURL = env.CLIENT_ORIGIN + "/register?returnTo=%2Fpackages";
  const res = await request("/sign-in/social", {
    provider: "google",
    callbackURL,
    errorCallbackURL: callbackURL,
  });
  assert.equal(res.status, 200);
  const location = new URL(z.object({ url: z.string() }).parse(await res.json()).url);
  assert.equal(location.hostname, "accounts.google.com");
  assert.equal(
    location.searchParams.get("redirect_uri"),
    env.CLIENT_ORIGIN + "/api/auth/callback/google",
  );
  assert.ok(location.searchParams.get("code_challenge"));
  const state = location.searchParams.get("state");
  assert.ok(state);
  const cancel = await request(
    "/callback/google?error=access_denied&state=" + encodeURIComponent(state),
    undefined,
    cookies(res),
  );
  assert.equal(cancel.status, 302);
  const dest = new URL(cancel.headers.get("location")!);
  assert.equal(dest.origin, env.CLIENT_ORIGIN);
  assert.equal(dest.searchParams.get("returnTo"), "/packages");
  assert.equal(dest.searchParams.get("error"), "access_denied");

  // Only replace Google's external HTTPS responses. Exercise the actual code
  // exchange, state cookies, provider, adapter hooks and session endpoint.
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const key = { ...(await exportJWK(publicKey)), kid: "fixture", use: "sig", alg: "RS256" };
  const originalFetch = globalThis.fetch;
  let nonce: string | null = null;
  let exchanges = 0;
  t.mock.method(
    globalThis,
    "fetch",
    async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.hostname === "127.0.0.1") return originalFetch(input, init);
      if (url.href === "https://www.googleapis.com/oauth2/v3/certs")
        return Response.json({ keys: [key] });
      assert.equal(url.href, "https://oauth2.googleapis.com/token");
      exchanges++;
      const idToken = await new SignJWT({
        nonce,
        name: "Google User",
        email: "social@example.test",
        email_verified: true,
        role: "Admin",
      })
        .setProtectedHeader({ alg: "RS256", kid: "fixture" })
        .setIssuer("https://accounts.google.com")
        .setAudience(settings.GOOGLE_CLIENT_ID)
        .setSubject("example-123")
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(privateKey);
      return Response.json({
        token_type: "Bearer",
        access_token: "google-test-only",
        expires_in: 3600,
        id_token: idToken,
      });
    },
  );
  async function signIn() {
    const start = await request("/sign-in/social", {
      provider: "google",
      callbackURL,
      errorCallbackURL: callbackURL,
    });
    const url = new URL(z.object({ url: z.string() }).parse(await start.json()).url);
    const state = url.searchParams.get("state");
    assert.ok(state);
    nonce = url.searchParams.get("nonce");
    const done = await request(
      "/callback/google?code=fixture&state=" + encodeURIComponent(state),
      undefined,
      cookies(start),
    );
    assert.equal(done.status, 302);
    assert.equal(done.headers.get("location"), callbackURL);
    return sessionResponse.parse(
      await (await request("/get-session", undefined, cookies(done))).json(),
    );
  }
  const first = await signIn();
  assert.equal(first.user.email, "social@example.test");
  assert.equal(first.role, "Customer");
  await collection(db, "profiles").updateOne(
    { userId: first.user.id },
    { $set: { role: "Manager" } },
  );
  const second = await signIn();
  assert.equal(second.user.id, first.user.id);
  assert.equal(second.role, "Manager");
  assert.equal(exchanges, 2);
});

test("Resend configuration requires a key and a plain sender address together", () => {
  assert.throws(() => parseEnv({ RESEND_API_KEY: "test-key" }), /RESEND_FROM_EMAIL/);
  assert.throws(() => parseEnv({ RESEND_FROM_EMAIL: "mail@example.test" }), /RESEND_API_KEY/);
  assert.throws(
    () => parseEnv({ RESEND_API_KEY: "test-key", RESEND_FROM_EMAIL: "invalid" }),
    /RESEND_FROM_EMAIL/,
  );
});

test("Resend recovery is private, rate limited, single-use and revokes prior sessions", async (t) => {
  const email = "recover@example.test";
  const requestPath = "/request-password-reset";
  const disabled = await api(t);
  assert.equal((await disabled(requestPath, { email })).status, 503);
  const request = await api(
    t,
    parseEnv({
      ...settings,
      RESEND_API_KEY: "test-key",
      RESEND_FROM_EMAIL: "accounts@example.test",
    }),
  );
  const signUp = await request("/sign-up/email", { ...credentials, email });
  const cookie = cookies(signUp);
  assert.equal(signUp.status, 200);
  const original = globalThis.fetch;
  const emails: { to: string[]; from: string; text: string; html: string }[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      if (String(input).startsWith("http://127.0.0.1:")) return original(input, init);
      assert.equal(input, "https://api.resend.com/emails");
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer test-key");
      emails.push(JSON.parse(String(init?.body)));
      if (emails.length === 4) return Response.json({ message: "provider-only" }, { status: 403 });
      return Response.json({ id: "sent" });
    },
  );
  assert.equal(
    (await request(requestPath, { email, redirectTo: "https://example.test/" })).status,
    400,
  );
  assert.equal((await request(requestPath, { email }, "", "https://example.test")).status, 403);
  const unknown = await request(requestPath, { email: "missing@example.test" });
  assert.equal(unknown.status, 200);
  assert.equal(emails.length, 0);
  const known = await request(requestPath, { email: email.toUpperCase() });
  assert.equal(known.status, 200);
  const accepted = await unknown.json();
  assert.deepEqual(await known.json(), accepted);
  assert.equal(emails.length, 1);
  const message = emails[0]!;
  assert.deepEqual(message.to, [email]);
  assert.equal(message.from, "FeastWeave <accounts@example.test>");
  const link = new URL(message.text.split("\n\n")[1]!);
  assert.equal(link.origin + link.pathname, settings.CLIENT_ORIGIN + "/reset-password");
  assert.equal(link.search, "");
  assert.ok(message.html.includes(link.href));
  const token = new URLSearchParams(link.hash.slice(1)).get("token");
  assert.ok(token);
  const record = await db
    .collection("verification")
    .findOne({ value: (await db.collection("user").findOne({ email }))!._id.toString() });
  assert.ok(record && !String(record.identifier).includes(token));
  assert.ok(Math.abs(record.expiresAt.getTime() - Date.now() - 30 * 60_000) < 10_000);
  const reset = "/reset-password";
  const newPassword = "new test password";
  assert.equal((await request(reset, { token, newPassword: "short" })).status, 400);
  assert.equal((await request(reset, { token, newPassword })).status, 200);
  assert.equal(emails.length, 2);
  assert.ok(!emails[1]!.text.includes(token));
  assert.equal((await request(reset, { token, newPassword })).status, 400);
  assert.equal((await request("/token", undefined, cookie)).status, 401);
  assert.equal(
    (await request("/sign-in/email", { email, password: credentials.password })).status,
    401,
  );
  assert.equal((await request("/sign-in/email", { email, password: newPassword })).status, 200);
  assert.equal((await request(requestPath, { email })).status, 200);
  const expired = new URLSearchParams(new URL(emails[2]!.text.split("\n\n")[1]!).hash.slice(1)).get(
    "token",
  );
  await db
    .collection("verification")
    .updateMany({ value: record.value }, { $set: { expiresAt: new Date(0) } });
  assert.equal((await request(reset, { token: expired, newPassword })).status, 400);
  const rejectedByProvider = await request(requestPath, { email });
  assert.equal(emails.length, 4);
  assert.equal(rejectedByProvider.status, 200);
  assert.deepEqual(await rejectedByProvider.json(), accepted);
  assert.equal((await request(requestPath, { email })).status, 429);
});

test("production settings issue persistent secure host-only cookies", async (t) => {
  const request = await api(
    t,
    parseEnv({
      ...settings,
      NODE_ENV: "production",
      GEMINI_API_KEY: "test-only",
      CLIENT_ORIGIN: "https://catering.example",
      MONGODB_URI: replica.getUri(),
      MONGODB_DB: db.databaseName,
    }),
  );
  const response = await request("/sign-up/email", {
    ...credentials,
    email: "secure@example.test",
  });
  assert.equal(response.status, 200, await response.text());
  const cookie = response.headers.get("set-cookie")!;
  assert.match(cookie, /; Secure/i);
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Lax/i);
  assert.doesNotMatch(cookie, /Domain=/i);
});

test("verified email changes require both inboxes, and first admin enrollment expires the old session", async (t) => {
  const email = "first-account@example.test";
  const newEmail = "second-account@example.test";
  const request = await api(
    t,
    parseEnv({
      ...settings,
      RESEND_API_KEY: "test-key",
      RESEND_FROM_EMAIL: "accounts@example.test",
    }),
  );
  const signup = await request("/sign-up/email", { ...credentials, email });
  assert.equal(signup.status, 200);
  const cookie = cookies(signup);
  const userId = z.object({ user: z.object({ id: z.string() }) }).parse(await signup.json())
    .user.id;
  const original = globalThis.fetch;
  const sent: { to: string[]; text: string }[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      if (String(input).startsWith("http://127.0.0.1:")) return original(input, init);
      assert.equal(input, "https://api.resend.com/emails");
      sent.push(JSON.parse(String(init?.body)));
      return Response.json({ id: "sent" });
    },
  );
  const confirm = async (recipient: string) => {
    const message = sent.shift();
    assert.ok(message);
    assert.deepEqual(message.to, [recipient]);
    const link = new URL(message.text.split("\n\n")[1]!);
    assert.equal(link.origin + link.pathname, settings.CLIENT_ORIGIN + "/verify-email");
    assert.equal(link.search, "");
    const token = new URLSearchParams(link.hash.slice(1)).get("token");
    assert.ok(token);
    assert.equal((await request("/confirm-email", { token }, cookie)).status, 200);
  };
  await assert.rejects(bootstrapAdmin(db, userId));
  assert.equal((await request("/change-email", { newEmail }, cookie)).status, 403);
  assert.equal(
    (await request("/send-verification-email", { email: newEmail }, cookie)).status,
    403,
  );
  assert.equal((await request("/send-verification-email", { email }, cookie)).status, 200);
  await confirm(email);
  assert.equal((await request("/change-email", { newEmail }, cookie)).status, 200);
  await confirm(email);
  const current = async () =>
    sessionResponse.parse(await (await request("/get-session", undefined, cookie)).json()).user
      .email;
  assert.equal(await current(), email);
  await confirm(newEmail);
  assert.equal(await current(), newEmail);
  const results = await Promise.allSettled([
    bootstrapAdmin(db, userId),
    bootstrapAdmin(db, userId),
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal((await collection(db, "profiles").findOne({ userId }))?.role, "Admin");
  assert.equal((await request("/token", undefined, cookie)).status, 401);
  assert.equal(
    await collection(db, "auditLogs").countDocuments({ action: "First administrator enrolled" }),
    1,
  );
});
