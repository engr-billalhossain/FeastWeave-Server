import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import { ObjectId } from "mongodb";
import { pino } from "pino";
import { z } from "zod";
import type { Db } from "mongodb";
import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { connectDatabase } from "../src/db/connection.js";
import { collection } from "../src/db/models.js";
import { setupDatabase } from "../src/db/schema.js";
import { seedDevelopment } from "../src/db/seed.js";

const env = parseEnv({ NODE_ENV: "test", BETTER_AUTH_SECRET: randomBytes(36).toString("base64") });
let replica: MongoMemoryReplSet;
let db: Db;
let server: Server;
let base: string;

async function register(name: string) {
  const signup = await fetch(base + "/api/auth/sign-up/email", {
    method: "POST",
    headers: { origin: env.CLIENT_ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({
      name,
      email: name.toLowerCase().replaceAll(" ", ".") + "@example.test",
      password: "admin test password",
    }),
  });
  assert.equal(signup.status, 200);
  const { user } = z.object({ user: z.object({ id: z.string() }) }).parse(await signup.json());
  const cookie = signup.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  const tokenResponse = await fetch(base + "/api/auth/token", { headers: { cookie } });
  const { token } = z.object({ token: z.string() }).parse(await tokenResponse.json());
  const profile = await collection(db, "profiles").findOne({ userId: user.id });
  assert.ok(profile);
  return { id: profile._id.toHexString(), token, cookie };
}

before(async () => {
  replica = await MongoMemoryReplSet.create({
    instanceOpts: [{ launchTimeout: 60000 }],
    replSet: { count: 1 },
  });
  db = await connectDatabase({ uri: replica.getUri(), name: "admin_test" });
  await setupDatabase(db);
  await seedDevelopment(db, "test");
  await collection(db, "profiles").updateOne({ userId: "dev:A1" }, { $set: { active: false } });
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

function request(
  method: string,
  path: string,
  options: { token?: string; version?: number; body?: object } = {},
) {
  return fetch(base + "/api/v1" + path, {
    method,
    headers: {
      ...(options.token && { authorization: "Bearer " + options.token }),
      ...(options.version !== undefined && { "If-Match": '"' + options.version + '"' }),
      ...(options.body && { "content-type": "application/json" }),
    },
    ...(options.body && { body: JSON.stringify(options.body) }),
  });
}

test("admin APIs authorize privileged actions, audit changes, and serialize last-admin protection", async () => {
  const first = await register("Primary Admin");
  const second = await register("Secondary Admin");
  const customer = await register("Regular Customer");
  const manager = await register("Catering Candidate");
  await collection(db, "profiles").updateMany(
    { _id: { $in: [new ObjectId(first.id), new ObjectId(second.id)] } },
    { $set: { role: "Admin" } },
  );

  assert.equal((await request("GET", "/admin/users")).status, 401);
  for (const [method, path, body] of [
    ["GET", "/admin/users", undefined],
    ["GET", "/admin/managers", undefined],
    ["GET", "/admin/bookings", undefined],
    ["GET", "/admin/issues", undefined],
    ["PATCH", "/admin/managers/" + manager.id + "/access", { active: false, reason: "test" }],
    [
      "PATCH",
      "/admin/packages/000000000000000000000001/moderation",
      { moderation: "Blocked", reason: "test" },
    ],
    [
      "POST",
      "/admin/bookings/000000000000000000000001/issues",
      { type: "Customer report", reason: "test" },
    ],
    ["PATCH", "/admin/issues/000000000000000000000001", { status: "Resolved" }],
  ] as const) {
    assert.equal((await request(method, path, { token: customer.token, body })).status, 403, path);
  }

  const promoted = await request("POST", "/admin/users/" + manager.id + "/promotions", {
    token: first.token,
    version: 1,
    body: {
      role: "Manager",
      reason: "Business reviewed",
      business: {
        name: "Catering Candidate",
        description: "Approved catering business",
        phone: "+8801712345678",
        address: "Dhaka",
      },
    },
  });
  assert.equal(promoted.status, 200);
  assert.equal(promoted.headers.get("etag"), '"2"');
  assert.equal(
    (await fetch(base + "/api/auth/token", { headers: { cookie: manager.cookie } })).status,
    401,
  );
  const seededCustomer = await collection(db, "profiles").findOne({ userId: "dev:C1" });
  assert.ok(seededCustomer);
  const inspected = await request("GET", "/admin/users/" + seededCustomer._id.toHexString(), {
    token: first.token,
  });
  assert.equal(inspected.status, 200);
  const count = z
    .object({ data: z.object({ bookingCount: z.number() }) })
    .parse(await inspected.json()).data.bookingCount;
  assert.equal(
    count,
    await collection(db, "bookings").countDocuments({ customerId: seededCustomer._id }),
  );
  assert.ok(count > 0);
  const directory = await request("GET", "/admin/users?search=Admin&pageSize=1&page=2", {
    token: first.token,
  });
  assert.equal(directory.status, 200);
  const page = z
    .object({
      data: z.array(
        z.object({
          user: z.strictObject({
            id: z.string(),
            email: z.string(),
            image: z.string().nullable(),
            name: z.string(),
          }),
        }),
      ),
      meta: z.object({ total: z.number(), totalPages: z.number() }),
    })
    .parse(await directory.json());
  assert.equal(page.meta.total, 2);
  assert.equal(page.meta.totalPages, 2);
  assert.equal(page.data.length, 1);
  assert.ok(page.data[0]?.user.name.endsWith("Admin"));
  const managerList = await request("GET", "/admin/managers?search=Catering%20Candidate", {
    token: first.token,
  });
  assert.equal(managerList.status, 200);
  const managerData = z
    .object({
      data: z.array(
        z.object({
          id: z.string(),
          role: z.literal("Manager"),
          active: z.boolean(),
          version: z.number(),
          business: z.object({ authorized: z.boolean() }),
        }),
      ),
    })
    .parse(await managerList.json()).data[0];
  assert.equal(managerData?.id, manager.id);
  assert.equal(managerData?.business.authorized, false);

  const authorized = await request("PATCH", "/admin/managers/" + manager.id + "/access", {
    token: first.token,
    version: 2,
    body: { authorized: true, reason: "Business credentials verified" },
  });
  assert.equal(authorized.status, 200);
  assert.equal(authorized.headers.get("etag"), '"3"');
  const deactivated = await request("PATCH", "/admin/managers/" + manager.id + "/access", {
    token: first.token,
    version: 3,
    body: { active: false, reason: "Access review" },
  });
  assert.equal(deactivated.status, 200);
  assert.equal(deactivated.headers.get("etag"), '"4"');
  const updatedProfile = await collection(db, "profiles").findOne({
    _id: new ObjectId(manager.id),
  });
  assert.equal(updatedProfile?.active, false);
  assert.equal(updatedProfile?.authorizationVersion, 3);

  const offer = await collection(db, "packages").findOne({ name: "Wedding feast" });
  assert.ok(offer);
  const wish = "/me/wishlist/" + offer._id.toHexString();
  const owner = { token: customer.token, body: {} };
  assert.equal((await request("GET", "/me/wishlist", { token: first.token })).status, 403);
  for (const result of await Promise.all([
    request("PUT", wish, owner),
    request("PUT", wish, owner),
  ]))
    assert.equal(result.status, 200);
  assert.equal(await collection(db, "savedPackages").countDocuments({ packageId: offer._id }), 1);
  const visitor = await register("Other Customer");
  assert.deepEqual(await (await request("GET", wish, { token: visitor.token })).json(), {
    data: { saved: false },
  });
  assert.deepEqual(await (await request("GET", wish, { token: customer.token })).json(), {
    data: { saved: true },
  });
  const review = await collection(db, "reviews").findOne({ publishConsent: false });
  assert.ok(review);
  const publishing = {
    token: first.token,
    version: 1,
    body: { published: true, reason: "Content approved" },
  };
  const reviewPath = "/reviews/" + review._id.toHexString();
  assert.equal((await request("PATCH", reviewPath, publishing)).status, 404);
  await collection(db, "reviews").updateOne(
    { _id: review._id },
    { $set: { publishConsent: true } },
  );
  assert.equal(
    (await request("PATCH", reviewPath, { ...publishing, token: customer.token })).status,
    403,
  );
  assert.equal((await request("PATCH", reviewPath, publishing)).status, 200);
  assert.equal((await request("PATCH", reviewPath, publishing)).status, 412);
  const reviews = await request("GET", "/reviews", { token: first.token });
  assert.equal(reviews.status, 200);
  assert.equal(
    z
      .object({ data: z.array(z.object({ published: z.literal(true) })) })
      .parse(await reviews.json()).data.length,
    1,
  );
  const blocked = await request(
    "PATCH",
    "/admin/packages/" + offer._id.toHexString() + "/moderation",
    {
      token: first.token,
      version: offer.version,
      body: { moderation: "Blocked", reason: "Misleading menu details" },
    },
  );
  assert.equal(blocked.status, 200);
  assert.deepEqual(await blocked.json(), {
    data: {
      id: offer._id.toHexString(),
      version: offer.version + 1,
      visibility: "Hidden",
      moderation: "Blocked",
      archived: false,
      available: true,
    },
  });

  const hidden = await request("GET", "/me/wishlist", { token: customer.token });
  assert.equal(
    z.object({ data: z.array(z.object({ offer: z.null() })) }).parse(await hidden.json()).data
      .length,
    1,
  );
  assert.equal((await request("PUT", wish, owner)).status, 404);
  assert.equal((await request("DELETE", wish, owner)).status, 204);
  assert.equal(await collection(db, "savedPackages").countDocuments({ packageId: offer._id }), 0);
  const booking = await collection(db, "bookings").findOne({
    customerName: "Demo C1",
    "snapshot.name": "Wedding feast",
  });
  assert.ok(booking);
  const opened = await request("POST", "/admin/bookings/" + booking._id.toHexString() + "/issues", {
    token: first.token,
    body: { type: "Customer report", reason: "Customer reported a service issue" },
  });
  assert.equal(opened.status, 201);
  const issue = z
    .object({ data: z.object({ id: z.string(), version: z.number(), status: z.literal("Open") }) })
    .parse(await opened.json()).data;
  const resolved = await request("PATCH", "/admin/issues/" + issue.id, {
    token: first.token,
    version: issue.version,
    body: {
      status: "Resolved",
      notes: "Manager contacted",
      resolution: "Customer confirmed the concern was addressed",
    },
  });
  assert.equal(resolved.status, 200);
  const issueAfter = z
    .object({ data: z.object({ status: z.literal("Resolved"), resolution: z.string() }) })
    .parse(await resolved.json()).data;
  assert.equal(issueAfter.resolution, "Customer confirmed the concern was addressed");
  const auditCount = await collection(db, "auditLogs").countDocuments({
    actorId: new ObjectId(first.id),
    resourceType: { $in: ["profile", "package", "bookingIssue"] },
    outcome: "success",
  });
  assert.equal(auditCount, 6);

  const concurrent = await Promise.all([
    request("POST", "/admin/users/" + second.id + "/promotions", {
      token: first.token,
      version: 1,
      body: { role: "Customer", reason: "Administrator access ended" },
    }),
    request("POST", "/admin/users/" + first.id + "/promotions", {
      token: second.token,
      version: 1,
      body: { role: "Customer", reason: "Administrator access ended" },
    }),
  ]);
  const results = concurrent.map((response) => response.status);
  assert.equal(results.filter((status) => status === 200).length, 1);
  assert.ok(results.some((status) => status === 409 || status === 401));
  assert.equal(await collection(db, "profiles").countDocuments({ role: "Admin", active: true }), 1);
  const remaining = await collection(db, "profiles").findOne({ role: "Admin", active: true });
  assert.ok(remaining);
  const activeToken = remaining._id.toHexString() === first.id ? first.token : second.token;
  const expiredToken = remaining._id.toHexString() === first.id ? second.token : first.token;
  assert.equal((await request("GET", "/admin/users", { token: activeToken })).status, 200);
  assert.equal((await request("GET", "/admin/users", { token: expiredToken })).status, 401);
});
