import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
import { decodeJwt, decodeProtectedHeader, generateKeyPair, SignJWT } from "jose";
import { ObjectId, type Db } from "mongodb";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import { pino } from "pino";
import { z } from "zod";

import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { connectDatabase } from "../src/db/connection.js";
import { collection } from "../src/db/models.js";
import { setupDatabase } from "../src/db/schema.js";
import { seedDevelopment } from "../src/db/seed.js";
import { createAuth } from "../src/modules/auth/auth.js";

const env = parseEnv({
  NODE_ENV: "test",
  CLIENT_ORIGIN: "http://localhost:3000",
  BETTER_AUTH_URL: "http://localhost:5000",
  BETTER_AUTH_SECRET: randomBytes(36).toString("base64"),
});
let replica: MongoMemoryReplSet;
let db: Db;
let server: Server;
let base: string;

before(async () => {
  replica = await MongoMemoryReplSet.create({
    instanceOpts: [{ launchTimeout: 60000 }],
    replSet: { count: 1 },
  });
  db = await connectDatabase({ uri: replica.getUri(), name: "access_test" });
  await setupDatabase(db);
  await seedDevelopment(db, "test");
  server = createApp(env, pino({ level: "silent" }), db).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  base = "http://127.0.0.1:" + address.port;
});

after(async () => {
  server?.close();
  await db?.client.close();
  await replica?.stop();
});

async function issue(cookie: string) {
  const res = await fetch(base + "/api/auth/token", { headers: { cookie } });
  assert.equal(res.status, 200);
  return z.object({ token: z.string().min(1) }).parse(await res.json()).token;
}

async function register(name: string) {
  const res = await fetch(base + "/api/auth/sign-up/email", {
    method: "POST",
    headers: { origin: env.CLIENT_ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ name, email: name + "@example.test", password: "test password" }),
  });
  assert.equal(res.status, 200);
  const cookie = res.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  const token = await issue(cookie);
  const claims = decodeJwt(token);
  const profile = await collection(db, "profiles").findOne({ userId: claims.sub });
  assert.ok(profile);
  return { cookie, token, claims, profile };
}

function request(token: string, path = "/me", body?: object, headers: Record<string, string> = {}) {
  return fetch(base + "/api/v1" + path, {
    method: body ? "PATCH" : "GET",
    headers: {
      authorization: "Bearer " + token,
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

async function denied(res: Response, status: number) {
  assert.equal(res.status, status);
  assert.match(res.headers.get("cache-control")!, /no-store/);
  if (status === 401) assert.equal(res.headers.get("www-authenticate"), "Bearer");
  const result = z
    .strictObject({
      error: z.strictObject({ code: z.string(), message: z.string(), requestId: z.string() }),
    })
    .parse(await res.json());
  assert.equal(result.error.requestId, res.headers.get("x-request-id"));
}

test("the API accepts plugin tokens and rejects missing, malformed and untrusted signatures", async () => {
  const { token, cookie, profile, claims } = await register("Mira");
  const me = await request(token);
  assert.equal(me.status, 200);
  assert.match(me.headers.get("cache-control")!, /no-store/);
  assert.deepEqual(await me.json(), {
    data: {
      user: { id: profile.userId, name: "Mira", email: "mira@example.test", image: null },
      profileId: String(profile._id),
      role: "Customer",
      active: true,
      version: 1,
      phone: "",
      address: "",
      business: null,
    },
  });
  await denied(await fetch(base + "/api/v1/me", { headers: { cookie } }), 401);
  await denied(await request("invalid"), 401);
  await denied(await request("a.b.c"), 401);
  const { privateKey } = await generateKeyPair("EdDSA");
  const header = { alg: "EdDSA", kid: decodeProtectedHeader(token).kid } as const;
  const foreign = await new SignJWT(claims).setProtectedHeader(header).sign(privateKey);
  await denied(await request(foreign), 401);
  const unknown = await new SignJWT(claims)
    .setProtectedHeader({ ...header, kid: "unknown" })
    .sign(privateKey);
  await denied(await request(unknown), 401);

  // The plugin replaces an expired signing key. The previous public key remains
  // valid through its grace period and the new kid must work immediately.
  await db.collection("jwks").updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  const rotated = await issue(cookie);
  assert.notEqual(decodeProtectedHeader(rotated).kid, header.kid);
  assert.equal((await request(rotated)).status, 200);
  assert.equal((await request(token)).status, 200);
});

test("trusted signatures still require valid time, issuer, audience, subject and session claims", async () => {
  const { claims } = await register("Nila");
  const other = await register("Rafi");
  const auth = createAuth(db, env);
  const now = Math.floor(Date.now() / 1000);
  for (const changes of [
    { iat: now - 60, exp: now - 1 },
    { nbf: now + 60 },
    { iat: now + 60 },
    { aud: "other-api" },
    { iss: env.CLIENT_ORIGIN },
    { sub: undefined },
    { sub: " " },
    { sub: other.claims.sub },
    { sid: undefined },
    { sid: other.claims.sid },
    { authorizationVersion: undefined },
    { authorizationVersion: "1" },
  ]) {
    const { token } = await auth.api.signJWT({ body: { payload: { ...claims, ...changes } } });
    await denied(await request(token), 401);
  }
});

test("disabling, version changes, logout and live session expiry invalidate issued credentials", async () => {
  const { profile, cookie, token } = await register("Dia");
  const profiles = collection(db, "profiles");
  const filter = { _id: profile._id };
  await profiles.updateOne(filter, { $set: { active: false }, $inc: { authorizationVersion: 1 } });
  await denied(await request(token), 403);
  assert.equal((await fetch(base + "/api/auth/token", { headers: { cookie } })).status, 403);
  await profiles.updateOne(filter, { $set: { active: true } });
  await denied(await request(token), 401);
  const refreshed = await issue(cookie);
  assert.equal((await request(refreshed)).status, 200);
  const out = await fetch(base + "/api/auth/sign-out", {
    method: "POST",
    headers: { origin: env.CLIENT_ORIGIN, cookie, "content-type": "application/json" },
    body: "{}",
  });
  assert.equal(out.status, 200);
  await denied(await request(refreshed), 401);

  const second = await register("Lina");
  await db
    .collection("session")
    .updateOne(
      { _id: new ObjectId(String(second.claims.sid)) },
      { $set: { expiresAt: new Date(0) } },
    );
  await denied(await request(second.token), 401);
});

test("the current role controls management reads and managers only see their own packages", async () => {
  const owner = await register("Omar");
  const other = await register("Amir");
  const profiles = collection(db, "profiles");
  const packages = collection(db, "packages");
  const item = await packages.findOneAndUpdate(
    { name: "Wedding feast" },
    { $set: { managerId: owner.profile._id } },
  );
  assert.ok(item);
  const path = "/management/packages/" + item._id;
  await denied(await request(owner.token, path + "?role=Admin"), 403);
  // Even a correctly signed extra role claim cannot confer application access.
  const { token } = await createAuth(db, env).api.signJWT({
    body: { payload: { ...owner.claims, role: "Admin", active: true } },
  });
  await denied(await request(token, path), 403);

  await profiles.updateMany(
    { _id: { $in: [owner.profile._id, other.profile._id] } },
    { $set: { role: "Manager" } },
  );
  const own = await request(owner.token, path);
  assert.equal(own.status, 200);
  assert.partialDeepStrictEqual(await own.json(), {
    data: { name: item.name, unitPriceMinor: 50000 },
  });
  await denied(await request(other.token, path + "?managerId=" + owner.profile._id), 404);
  await denied(await request(other.token, "/management/packages/" + new ObjectId()), 404);
  await denied(await request(other.token, "/management/packages/bad-id"), 400);
  await profiles.updateOne({ _id: other.profile._id }, { $set: { role: "Admin" } });
  assert.equal((await request(other.token, path)).status, 200);
  await profiles.updateOne({ _id: other.profile._id }, { $set: { role: "Customer" } });
  await denied(await request(other.token, path), 403);
  await profiles.updateOne({ _id: owner.profile._id }, { $set: { active: false } });
  await denied(await request(token, path), 403);
});

test("a disabled or missing profile cannot read or modify even its own resources", async () => {
  const owner = await register("Tania");
  const profiles = collection(db, "profiles");
  const notices = collection(db, "notifications");
  const filter = { _id: owner.profile._id };
  const notice = await notices.findOneAndUpdate(
    { eventKey: "demo:B2" },
    { $set: { recipientId: owner.profile._id } },
  );
  assert.ok(notice);
  const path = "/notifications/" + notice._id + "/read";
  await profiles.updateOne(filter, { $set: { active: false } });
  await denied(await request(owner.token, path, {}), 403);
  await profiles.updateOne(filter, { $set: { active: true, userId: "unlinked" } });
  await denied(await request(owner.token), 403);
  await denied(await request(owner.token, path, {}), 403);
  assert.equal((await notices.findOne({ _id: notice._id }))?.readAt, null);
});

test("notification writes are atomic and recipient-only, even for admins", async () => {
  const owner = await register("Salma");
  const other = await register("Sam");
  const notices = collection(db, "notifications");
  const notice = await notices.findOneAndUpdate(
    { eventKey: "demo:B1" },
    { $set: { recipientId: owner.profile._id } },
  );
  assert.ok(notice);
  const path = "/notifications/" + notice._id + "/read";
  await denied(await request(other.token, path, {}), 404);
  await denied(await request(other.token, path, { recipientId: owner.profile._id }), 400);
  await collection(db, "profiles").updateOne(
    { _id: other.profile._id },
    { $set: { role: "Admin" } },
  );
  await denied(await request(other.token, path, {}), 404);
  assert.equal((await notices.findOne({ _id: notice._id }))?.readAt, null);
  const first = await request(owner.token, path, {});
  assert.equal(first.status, 200);
  const saved = await notices.findOne({ _id: notice._id });
  assert.ok(saved?.readAt);
  const expected = { data: { id: String(notice._id), readAt: saved.readAt.toISOString() } };
  assert.deepEqual(await first.json(), expected);
  assert.deepEqual(await (await request(owner.token, path, {})).json(), expected);
});

test("notification listing is paged, private and recipient-scoped", async () => {
  const owner = await register("Lamia");
  const other = await register("Nadia");
  const bookingId = new ObjectId();
  const notices = collection(db, "notifications");
  const unreadId = new ObjectId();
  await notices.insertOne({
    _id: unreadId,
    recipientId: owner.profile._id,
    eventKey: "test:unread",
    type: "booking",
    bookingId,
    summary: "Booking accepted",
    createdAt: new Date("2025-01-02T00:00:00.000Z"),
    readAt: null,
  });
  await notices.insertOne({
    _id: new ObjectId(),
    recipientId: owner.profile._id,
    eventKey: "test:read",
    type: "payment",
    bookingId,
    summary: "Payment verified",
    createdAt: new Date("2025-01-01T00:00:00.000Z"),
    readAt: new Date("2025-01-01T01:00:00.000Z"),
  });
  await notices.insertOne({
    _id: new ObjectId(),
    recipientId: other.profile._id,
    eventKey: "test:other",
    type: "payment",
    bookingId,
    summary: "Payment verified",
    createdAt: new Date("2025-01-03T00:00:00.000Z"),
    readAt: null,
  });
  const response = await request(owner.token, "/notifications?page=1&pageSize=1&unread=true");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control")!, /no-store/);
  assert.deepEqual(await response.json(), {
    data: [
      {
        id: String(unreadId),
        bookingId: String(bookingId),
        type: "booking",
        summary: "Booking accepted",
        createdAt: "2025-01-02T00:00:00.000Z",
        readAt: null,
      },
    ],
    meta: { page: 1, pageSize: 1, total: 1, totalPages: 1 },
  });
  const readOnly = await request(owner.token, "/notifications?unread=false");
  assert.equal(readOnly.status, 200);
  const readOnlyPage = z
    .object({
      meta: z.object({
        page: z.number(),
        pageSize: z.number(),
        total: z.number(),
        totalPages: z.number(),
      }),
    })
    .parse(await readOnly.json());
  assert.deepEqual(readOnlyPage.meta, {
    page: 1,
    pageSize: 10,
    total: 1,
    totalPages: 1,
  });
  await denied(await request(owner.token, "/notifications?unknown=true"), 422);
});

test("manager business updates validate versions, ownership and safe business media", async () => {
  const manager = await register("Mariam");
  const other = await register("Sadia");
  await collection(db, "profiles").updateOne(
    { _id: manager.profile._id },
    { $set: { role: "Manager" } },
  );
  const business = await collection(db, "businesses").findOne({});
  assert.ok(business);
  await collection(db, "businesses").updateOne(
    { _id: business._id },
    { $set: { managerId: manager.profile._id } },
  );
  const imageId = new ObjectId();
  await collection(db, "media").insertOne({
    _id: imageId,
    ownerId: manager.profile._id,
    publicId: `imgbb/business/${manager.profile._id}/business-image`,
    version: 1,
    url: "https://images.example.test/business.webp",
    createdAt: new Date(),
  });
  const fields = {
    name: "Mariam Catering",
    description: "Seasonal catering",
    phone: "01800000000",
    address: "Dhaka",
    imageId: String(imageId),
  };
  const updated = await request(manager.token, "/me/business", fields, { "If-Match": '"1"' });
  assert.equal(updated.status, 200);
  const businessResponse = z
    .object({
      data: z.object({
        id: z.string(),
        name: z.string(),
        description: z.string(),
        phone: z.string(),
        address: z.string(),
        image: z.string().nullable(),
        authorized: z.boolean(),
        version: z.number(),
      }),
    })
    .parse(await updated.json());
  assert.deepEqual(businessResponse.data, {
    id: String(business._id),
    name: fields.name,
    description: fields.description,
    phone: fields.phone,
    address: fields.address,
    image: "https://images.example.test/business.webp",
    authorized: business.authorized,
    version: 2,
  });

  const ownBusiness = await collection(db, "businesses").findOne({ _id: business._id });
  assert.equal(ownBusiness?.imageId?.toHexString(), imageId.toHexString());
  assert.equal(ownBusiness?.version, 2);
  const me = await request(manager.token);
  const meResponse = z
    .object({
      data: z.object({
        business: z.object({
          id: z.string(),
          name: z.string(),
          description: z.string(),
          phone: z.string(),
          address: z.string(),
          image: z.string().nullable(),
          authorized: z.boolean(),
          version: z.number(),
        }),
      }),
    })
    .parse(await me.json());
  assert.deepEqual(meResponse.data.business, {
    id: String(business._id),
    name: fields.name,
    description: fields.description,
    phone: fields.phone,
    address: fields.address,
    image: "https://images.example.test/business.webp",
    authorized: business.authorized,
    version: 2,
  });

  const stale = await request(manager.token, "/me/business", fields, { "If-Match": '"1"' });
  await denied(stale, 412);
  const foreignImage = new ObjectId();
  await collection(db, "media").insertOne({
    _id: foreignImage,
    ownerId: other.profile._id,
    publicId: `imgbb/business/${other.profile._id}/foreign-image`,
    version: 1,
    url: "https://images.example.test/foreign.webp",
    createdAt: new Date(),
  });
  const forbiddenImage = await request(
    manager.token,
    "/me/business",
    { ...fields, imageId: String(foreignImage) },
    { "If-Match": '"2"' },
  );
  await denied(forbiddenImage, 422);
  const audit = await collection(db, "auditLogs").findOne({
    resourceType: "business",
    resourceId: business._id,
  });
  assert.equal(audit?.action, "business.profile.updated");
});
