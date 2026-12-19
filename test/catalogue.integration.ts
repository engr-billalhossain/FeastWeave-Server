import assert from "node:assert/strict";
import { once } from "node:events";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
import type { Db } from "mongodb";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import { pino } from "pino";

import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { connectDatabase } from "../src/db/connection.js";
import { collection } from "../src/db/models.js";
import { setupDatabase } from "../src/db/schema.js";
import { seedDevelopment } from "../src/db/seed.js";

let replica: MongoMemoryReplSet;
let db: Db;
let server: Server;
let base: string;

before(async () => {
  replica = await MongoMemoryReplSet.create({
    instanceOpts: [{ launchTimeout: 60000 }],
    replSet: { count: 1 },
  });
  db = await connectDatabase({ uri: replica.getUri(), name: "catalogue_test" });
  await setupDatabase(db);
  const env = parseEnv({ NODE_ENV: "test", BETTER_AUTH_SECRET: "test-only-".repeat(5) });
  server = createApp(env, pino({ level: "silent" }), db).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  base = "http://127.0.0.1:" + address.port + "/api/v1";
  assert.deepEqual((await read("/packages")).data, []);
  await seedDevelopment(db, "test");
});

after(async () => {
  server?.close();
  await db?.client.close();
  await replica?.stop();
});

async function read(path: string) {
  const res = await fetch(base + path);
  assert.equal(res.status, 200);
  return res.json() as Promise<{ data: Record<string, unknown>[]; meta: { total: number } }>;
}

test("featured packages share the catalogue's public projection and visibility checks", async () => {
  const { data, meta } = await read("/packages?featured=true&pageSize=3");
  assert.equal(meta.total, 1);
  const card = data[0]!;
  assert.equal(card.name, "Wedding feast");
  assert.equal(card.unitPriceMinor, 50000);
  assert.equal(card.cover, null);
  assert.ok(!("managerId" in card));
  const path = "/packages/" + card.id;
  const detail = await fetch(base + path);
  assert.equal(detail.status, 200);
  const { data: offer } = (await detail.json()) as {
    data: { menu: unknown[]; business: { name: string } };
  };
  assert.equal(offer.menu.length, 2);
  assert.equal(offer.business.name, "Dhaka Table");
  assert.ok(!("phone" in offer.business));
  const packages = collection(db, "packages");
  const item = await packages.findOne({ featured: true });
  assert.ok(item);
  for (const [name, key, update, restore] of [
    ["packages", item._id, { moderation: "Blocked" }, { moderation: "Allowed" }],
    ["packages", item._id, { available: false }, { available: true }],
    ["packages", item._id, { visibility: "Hidden" }, { visibility: "Public" }],
    ["packages", item._id, { archivedAt: new Date() }, { archivedAt: null }],
    ["categories", item.categoryId, { active: false }, { active: true }],
    ["profiles", item.managerId, { active: false }, { active: true }],
    ["businesses", item.businessId, { authorized: false }, { authorized: true }],
  ] as const) {
    await db.collection(name).updateOne({ _id: key }, { $set: update });
    assert.equal((await read("/packages?featured=true")).meta.total, 0);
    assert.equal((await fetch(base + path)).status, 404);
    await db.collection(name).updateOne({ _id: key }, { $set: restore });
  }
});

test("categories filter published results before pricing, sorting and paging", async () => {
  const categories = (await read("/categories")).data;
  const lunch = categories.find((c) => c.name === "Lunch")!;
  assert.equal(categories.length, 2);
  const results = await read(
    "/packages?categoryId=" +
      lunch.id +
      "&q=lunch&sort=priceAsc&pageSize=1&page=2&minPriceMinor=20000&maxPriceMinor=25000",
  );
  assert.equal(results.meta.total, 2);
  assert.equal(results.data[0]?.name, "Office lunch");
  for (const input of [
    "q[$ne]=x",
    "featured=no",
    "pageSize=90",
    "page=1.3",
    "categoryId=x",
    "minPriceMinor=2&maxPriceMinor=1",
  ]) {
    assert.equal((await fetch(base + "/packages?" + input)).status, 422);
  }
});

test("only consented, published feedback tied to the paying customer can appear", async () => {
  const reviews = collection(db, "reviews");
  const review = await reviews.findOne({});
  assert.ok(review);
  const list = async () => (await read("/testimonials")).data;
  assert.deepEqual(await list(), []);
  await reviews.updateOne({ _id: review._id }, { $set: { publishConsent: true, published: true } });
  assert.deepEqual(await list(), []); // Skip seeded demo accounts even if published.
  await collection(db, "profiles").updateOne(
    { _id: review.customerId },
    { $set: { userId: "test-customer" } },
  );
  assert.deepEqual(await list(), [
    { id: review._id.toHexString(), feedback: review.feedback, rating: review.rating },
  ]);
  await reviews.updateOne({ _id: review._id }, { $set: { published: false } });
  assert.deepEqual(await list(), []);
  await reviews.updateOne(
    { _id: review._id },
    { $set: { published: true, customerId: review._id } },
  );
  assert.deepEqual(await list(), []);
});
