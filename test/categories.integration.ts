import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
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
import { createCategory } from "../src/modules/categories/category.validation.js";

const env = parseEnv({ NODE_ENV: "test", BETTER_AUTH_SECRET: randomBytes(36).toString("base64") });
const path = "/api/v1/categories";
const admin = "/api/v1/admin/categories";
const input = { name: "Garden dinner", description: "Dinner under the stars", icon: "trees" };
let replica: MongoMemoryReplSet;
let db: Db;
let server: Server;
let base: string;
let actor: Awaited<ReturnType<typeof register>>;

async function register(name: string) {
  const signup = await fetch(base + "/api/auth/sign-up/email", {
    method: "POST",
    headers: { origin: env.CLIENT_ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ name, email: name + "@example.test", password: "test password" }),
  });
  assert.equal(signup.status, 200);
  const { user } = z.object({ user: z.object({ id: z.string() }) }).parse(await signup.json());
  const cookie = signup.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  const response = await fetch(base + "/api/auth/token", { headers: { cookie } });
  assert.equal(response.status, 200);
  const { token } = z.object({ token: z.string() }).parse(await response.json());
  const profile = await collection(db, "profiles").findOne({ userId: user.id });
  assert.ok(profile);
  return { id: profile._id, token };
}

before(async () => {
  replica = await MongoMemoryReplSet.create({
    instanceOpts: [{ launchTimeout: 60000 }],
    replSet: { count: 1 },
  });
  db = await connectDatabase({ uri: replica.getUri(), name: "categories_test" });
  await setupDatabase(db);
  server = createApp(env, pino({ level: "silent" }), db).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  base = "http://127.0.0.1:" + address.port;
  assert.deepEqual(await (await fetch(base + path)).json(), { data: [] });
  await seedDevelopment(db, "test");
  actor = await register("Editor");
  await collection(db, "profiles").updateOne({ _id: actor.id }, { $set: { role: "Admin" } });
});

after(async () => {
  server?.close();
  await db?.client.close();
  await replica?.stop();
});

function request(method: string, id = "", body?: object, version?: string, token = actor.token) {
  return fetch(base + admin + (id && "/" + id), {
    method,
    headers: {
      "content-type": "application/json",
      ...(token && { authorization: "Bearer " + token }),
      ...(version !== undefined && { "If-Match": version }),
    },
    body: JSON.stringify(body),
  });
}

async function error(response: Response, status: number, code: string) {
  assert.equal(response.status, status);
  assert.partialDeepStrictEqual(await response.json(), {
    error: { code, requestId: response.headers.get("x-request-id") },
  });
}

const summary = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  icon: z.string().nullable(),
  image: z.string().nullable(),
});
const record = summary.extend({
  active: z.boolean(),
  imageId: z.string().nullable(),
  version: z.number(),
  packageCount: z.number(),
});

async function read(response: Response, status = 200) {
  assert.equal(response.status, status);
  const { data } = z.object({ data: record }).parse(await response.json());
  assert.equal(response.headers.get("etag"), '"' + data.version + '"');
  assert.match(response.headers.get("cache-control")!, /private, no-store/);
  return data;
}

async function list() {
  const response = await fetch(base + path);
  assert.equal(response.status, 200);
  return z.object({ data: z.array(summary.strict()) }).parse(await response.json()).data;
}

test("every admin operation requires a live, active Admin profile", async () => {
  const account = await register("Visitor");
  const id = new ObjectId().toHexString();
  for (const role of [null, "Customer", "Manager", "Admin"] as const) {
    if (role) {
      await collection(db, "profiles").updateOne(
        { _id: account.id },
        { $set: { role, active: role !== "Admin" } },
      );
    }
    for (const [method, key] of [
      ["GET", ""],
      ["GET", id],
      ["POST", ""],
      ["PATCH", id],
      ["DELETE", id],
    ] as const) {
      const body = ["POST", "PATCH"].includes(method) ? input : undefined;
      const response = await request(method, key, body, '"1"', role ? account.token : "");
      await error(
        response,
        role ? 403 : 401,
        !role ? "UNAUTHORIZED" : role === "Admin" ? "ACCOUNT_UNAVAILABLE" : "FORBIDDEN",
      );
    }
  }
  assert.equal((await fetch(base + path, { method: "POST" })).status, 404);
});

test("the 12 public catering categories have distinct, supported icons and slugs", async () => {
  const rows = await list();
  assert.equal(rows.length, 12);
  assert.equal(new Set(rows.map((row) => row.icon)).size, 12);
  assert.equal(new Set(rows.map((row) => row.slug)).size, 12);
  for (const { name, slug, description, icon } of rows) {
    assert.ok(icon);
    assert.equal(createCategory.parse({ name, description, icon }).slug, slug);
  }
});

test("ranked public list and detail hide inactive categories and never expose counts or internal fields", async () => {
  assert.deepEqual(
    (await list()).slice(0, 2).map(({ slug }) => slug),
    ["banquet", "lunch"],
  );
  const response = await request("POST", "", {
    ...input,
    name: "  Garden   Dinner  ",
    active: false,
  });
  const created = await read(response, 201);
  const { id } = created;
  assert.equal(response.headers.get("location"), admin + "/" + id);
  assert.deepEqual(created, {
    ...input,
    id,
    name: "Garden Dinner",
    slug: "garden-dinner",
    image: null,
    imageId: null,
    active: false,
    version: 1,
    packageCount: 0,
  });
  assert.deepEqual(await read(await request("GET", id)), created);
  const all = await request("GET");
  assert.equal(all.status, 200);
  const rows = z.object({ data: z.array(record) }).parse(await all.json()).data;
  assert.ok(rows.find((row) => row.id === id && !row.active));
  assert.equal(rows.find((row) => row.slug === "lunch")?.packageCount, 2);
  for (const key of [id, created.slug])
    await error(await fetch(base + path + "/" + key), 404, "NOT_FOUND");
  assert.ok(!(await list()).some((row) => row.id === id));
  await error(await fetch(base + path + "?active=false"), 422, "INVALID_FILTERS");

  await error(await request("PATCH", id, { active: true }), 428, "VERSION_REQUIRED");
  await error(await request("PATCH", id, { active: true }, "*"), 400, "INVALID_VERSION");
  const published = await read(
    await request("PATCH", id, { name: "Evening feast", active: true }, '"1"'),
  );
  assert.equal(published.version, 2);
  assert.equal(published.slug, created.slug);
  const visible = { ...input, name: published.name, id, slug: created.slug, image: null };
  for (const key of [id, created.slug]) {
    const detail = await fetch(base + path + "/" + key);
    assert.equal(detail.status, 200);
    assert.deepEqual(await detail.json(), { data: visible });
  }
  assert.deepEqual(
    (await list()).find((row) => row.id === id),
    visible,
  );
  await error(await request("DELETE", id), 428, "VERSION_REQUIRED");
  await error(await request("DELETE", id, undefined, '"1"'), 412, "STALE_VERSION");
  const removed = await request("DELETE", id, undefined, '"2"');
  assert.equal(removed.status, 204);
  assert.equal(await removed.text(), "");
  await error(await request("GET", id), 404, "NOT_FOUND");
  await error(await fetch(base + path + "/" + created.slug), 404, "NOT_FOUND");
  const logs = await collection(db, "auditLogs")
    .find({ resourceType: "category", resourceId: new ObjectId(id), actorId: actor.id })
    .sort({ _id: 1 })
    .toArray();
  assert.deepEqual(
    logs.map((log) => log.action),
    ["Category created", "Category updated", "Category deleted"],
  );
  assert.equal(logs[2]?.requestId, removed.headers.get("x-request-id"));
});

test("strict field, ID and artwork validation, including changes to an existing category", async () => {
  for (const changes of [
    { name: " " },
    { name: "a".repeat(161) },
    { slug: "../other" },
    { slug: "bad--slug" },
    { slug: new ObjectId().toHexString() },
    { description: "" },
    { description: "x".repeat(1001) },
    { icon: "<svg>" },
    { imageId: { $ne: null } },
    { active: "false" },
    { role: "Admin" },
    { version: 5 },
    { normalizedName: "unsafe" },
    { $set: { active: true } },
  ]) {
    await error(await request("POST", "", { ...input, ...changes }), 422, "INVALID_CATEGORY");
  }
  await error(await request("POST", "", { ...input, icon: null }), 422, "ARTWORK_REQUIRED");
  await error(await request("GET", "bad-id"), 400, "INVALID_ID");
  await error(
    await request("DELETE", new ObjectId().toHexString(), undefined, '"1"'),
    404,
    "NOT_FOUND",
  );
  const { id } = await read(await request("POST", "", { ...input, name: "Family tea" }), 201);
  await error(await request("PATCH", id, {}, '"1"'), 422, "INVALID_CATEGORY");
  await error(await request("PATCH", id, { icon: null }, '"1"'), 422, "ARTWORK_REQUIRED");
  await error(await request("DELETE", id, { force: true }, '"1"'), 400, "INVALID_BODY");
  assert.equal((await read(await request("GET", id))).version, 1);
});

test("normalized names and slugs are unique even for hidden records and concurrent writes", async () => {
  const created = await read(
    await request("POST", "", {
      ...input,
      name: "Office Buffet",
      slug: "CORPORATE",
      active: false,
    }),
    201,
  );
  assert.equal(created.slug, "corporate");
  for (const changes of [
    { name: "  Ｏffice    BUFFET ", slug: "different" },
    { name: "Other", slug: "Corporate" },
  ]) {
    await error(await request("POST", "", { ...input, ...changes }), 409, "DUPLICATE_CATEGORY");
  }
  for (const patch of [{ name: "Lunch" }, { slug: "banquet" }]) {
    await error(await request("PATCH", created.id, patch, '"1"'), 409, "DUPLICATE_CATEGORY");
  }
  const race = await Promise.all(
    ["brunch-a", "brunch-b"].map((slug) => request("POST", "", { ...input, name: "Brunch", slug })),
  );
  assert.deepEqual(race.map(({ status }) => status).sort(), [201, 409]);
  const edits = await Promise.all(
    ["new-a", "new-b"].map((slug) => request("PATCH", created.id, { slug }, '"1"')),
  );
  assert.deepEqual(edits.map(({ status }) => status).sort(), [200, 412]);
  assert.equal((await read(await request("GET", created.id))).version, 2);
});

test("only valid owned media can be attached, and public reads resolve its HTTPS URL", async () => {
  const _id = new ObjectId();
  const imageId = _id.toHexString();
  const body = { name: "বিয়ে", description: input.description, imageId };
  const url = "https://images.example.test/dinner.webp";
  const media = collection(db, "media");
  await error(await request("POST", "", body), 422, "INVALID_IMAGE");
  await media.insertOne({
    _id,
    url,
    ownerId: new ObjectId(),
    publicId: "events/dinner",
    version: 1,
    createdAt: new Date(),
  });
  await error(await request("POST", "", body), 422, "INVALID_IMAGE");
  await media.updateOne({ _id }, { $set: { ownerId: actor.id, url: "http://example.test/" } });
  await error(await request("POST", "", body), 422, "INVALID_IMAGE");
  await media.updateOne({ _id }, { $set: { url } });
  const created = await read(await request("POST", "", body), 201);
  assert.equal(created.imageId, imageId);
  assert.equal(created.icon, null);
  assert.equal(created.slug, body.name.normalize("NFKC"));
  assert.equal((await list()).find((row) => row.id === created.id)?.image, url);
  const bySlug = await fetch(base + path + "/" + encodeURIComponent(created.slug));
  assert.equal(bySlug.status, 200);
  assert.deepEqual(await bySlug.json(), { data: summary.parse(created) });
  await error(
    await request("PATCH", created.id, { imageId: null }, '"1"'),
    422,
    "ARTWORK_REQUIRED",
  );
  const changed = await read(
    await request("PATCH", created.id, { imageId: null, icon: "heart" }, '"1"'),
  );
  assert.equal(changed.image, null);
  assert.equal(changed.icon, "heart");
});

test("deactivation hides packages and deletion checks all unarchived references, including blocked offers", async () => {
  const packages = collection(db, "packages");
  const offer = await packages.findOne({ featured: true });
  assert.ok(offer);
  const id = offer.categoryId.toHexString();
  const detail = base + "/api/v1/packages/" + offer._id;
  assert.equal((await fetch(detail)).status, 200);
  await error(await request("DELETE", id, undefined, '"1"'), 409, "CATEGORY_IN_USE");
  const hidden = await read(await request("PATCH", id, { active: false }, '"1"'));
  assert.equal(hidden.packageCount, 1);
  assert.equal((await fetch(detail)).status, 404);
  await packages.updateOne(
    { _id: offer._id },
    { $set: { visibility: "Hidden", moderation: "Blocked" } },
  );
  await error(await request("DELETE", id, undefined, '"2"'), 409, "CATEGORY_IN_USE");
  await packages.updateOne({ _id: offer._id }, { $set: { archivedAt: new Date() } });
  assert.equal((await read(await request("GET", id))).packageCount, 0);
  assert.equal((await request("DELETE", id, undefined, '"2"')).status, 204);
  assert.ok(await packages.findOne({ _id: offer._id }));
  assert.ok(
    await collection(db, "bookings").findOne({
      packageId: offer._id,
      "snapshot.categoryName": "Banquet",
    }),
  );
});
