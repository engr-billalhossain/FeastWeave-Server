import assert from "node:assert/strict";
import { once } from "node:events";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
import { ObjectId, type Db } from "mongodb";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import { pino } from "pino";

import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { connectDatabase } from "../src/db/connection.js";
import { collection } from "../src/db/models.js";
import { normalizeName } from "../src/db/names.js";
import { setupDatabase } from "../src/db/schema.js";
import { attachmentUrl } from "../src/modules/catalogue/media.js";
import { seedCateringMenus, seedDevelopment, seedSampleCatalogue } from "../src/db/seed.js";

const env = parseEnv({ NODE_ENV: "test", BETTER_AUTH_SECRET: "test-only-".repeat(5) });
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
  const vegetarian = categories.find((c) => c.slug === "vegetarian");
  assert.ok(vegetarian);
  assert.equal((await read("/packages?categoryId=" + vegetarian.id)).meta.total, 0);
  const results = await read(
    "/packages?categoryId=" +
      lunch.id +
      "&q=lunch&sort=priceAsc&pageSize=1&page=2&minPriceMinor=20000&maxPriceMinor=25000",
  );
  assert.equal(results.meta.total, 2);
  assert.equal(results.data[0]?.name, "Office lunch");
  for (const input of [
    "q[$ne]=x",
    "q=a&q=b",
    "q=" + "x".repeat(161),
    "q=%00",
    "sort=cheap",
    "minPriceMinor=-1",
    "maxPriceMinor=1.2",
    "maxPriceMinor=9007199254740992",
    "minPriceMinor[$gt]=1000",
    "page=0",
    "page=1000001",
    "pageSize=51",
    "pageSize=0",
    "featured=no",
    "pageSize=90",
    "page=1.3",
    "categoryId=x",
    "minPriceMinor=2&maxPriceMinor=1",
  ]) {
    assert.equal((await fetch(base + "/packages?" + input)).status, 422);
  }
});

test("marketplace filters the entire catalogue before paging, including ties and literal search", async () => {
  const packages = collection(db, "packages");
  const template = await packages.findOne({ name: "Office lunch" });
  const banquet = await packages.findOne({ name: "Wedding feast" });
  assert.ok(template && banquet);
  const group = "Dinner [A]+ $special";
  const rows = Array.from({ length: 31 }, (_, i) => {
    const name = group + " " + i;
    return {
      ...template,
      _id: new ObjectId(),
      name,
      normalizedName: normalizeName(name),
      updatedAt: new Date("2026-01-01T00:00:00Z"),
      unitPriceMinor: 10001n + BigInt(Math.floor(i / 3)),
    };
  });
  const extra = rows[12]!;
  await packages.insertMany([
    ...rows,
    { ...extra, _id: new ObjectId(), visibility: "Hidden" },
    { ...extra, _id: new ObjectId(), available: false },
    { ...extra, _id: new ObjectId(), categoryId: banquet.categoryId },
    { ...extra, _id: new ObjectId(), name: "Brunch", normalizedName: "brunch" },
  ]);

  const query = new URLSearchParams({
    categoryId: String(template.categoryId),
    q: "  DINNER   [a]+ $special",
    minPriceMinor: "10003",
    maxPriceMinor: "10009",
    pageSize: "8",
  });
  const expected = rows.slice(6, 27).map((item) => String(item._id));
  for (const sort of ["priceAsc", "priceDesc"]) {
    query.set("sort", sort);
    const ids = [];
    for (const page of [1, 2, 3, 4]) {
      query.set("page", String(page));
      const { data, meta } = await read("/packages?" + query);
      assert.deepEqual(meta, { page, pageSize: 8, total: 21, totalPages: 3 });
      assert.equal(data.length, [8, 8, 5, 0][page - 1]);
      ids.push(...data.map((card) => card.id));
    }
    assert.deepEqual(ids, sort === "priceAsc" ? expected : [...expected].reverse());
  }

  const last = await read("/packages?q=" + encodeURIComponent(group + " 0"));
  assert.deepEqual(
    last.data.map((card) => card.id),
    [String(rows[0]!._id)],
  );
  assert.equal((await read("/packages?q=.*")).meta.total, 0);
  const reset = await read("/packages");
  assert.deepEqual(reset.meta, { page: 1, pageSize: 12, total: 36, totalPages: 3 });
  assert.deepEqual(
    reset.data.slice(2, 5).map((item) => item.id),
    rows
      .slice(-3)
      .reverse()
      .map(({ _id }) => String(_id)),
  );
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

test("sample seeding keeps 12 categories and 30 unique-photo packages across Banquet and Lunch", async () => {
  const seedDb = db.client.db("sample_catalogue_test");
  await setupDatabase(seedDb);
  await seedDevelopment(seedDb, "test");
  await seedSampleCatalogue(seedDb, "test");
  await seedSampleCatalogue(seedDb, "test");

  const packages = await collection(seedDb, "packages").find().toArray();
  const categories = new Map(
    (await collection(seedDb, "categories").find().toArray()).map((item) => [
      item._id.toHexString(),
      item.name,
    ]),
  );
  const media = new Map(
    (await collection(seedDb, "media").find().toArray()).map((item) => [
      item._id.toHexString(),
      item,
    ]),
  );
  assert.equal(categories.size, 12);
  assert.equal(packages.length, 30);
  const counts: Record<string, number> = {};
  const covers: string[] = [];
  for (const pkg of packages) {
    const category = categories.get(pkg.categoryId.toHexString());
    assert.ok(category);
    counts[category] = (counts[category] ?? 0) + 1;
    const photo = media.get(pkg.imageIds[0]!.toHexString());
    assert.ok(photo);
    const cover = attachmentUrl(photo, "package");
    assert.ok(cover);
    assert.equal(new URL(cover).hostname, "images.unsplash.com");
    covers.push(cover);
  }
  assert.deepEqual(counts, { Banquet: 15, Lunch: 15 });
  assert.equal(new Set(covers).size, 30);
});

test("menu seed publishes ten distinct, priced packages per category without replacing edits", async (t) => {
  const menus = db.client.db("catering_menus_test");
  await setupDatabase(menus);
  await assert.rejects(seedCateringMenus(menus, "production"), /Seed requires/);
  assert.equal(await seedCateringMenus(menus, "test"), 120);
  const offers = collection(menus, "packages");
  const edited = await offers.findOne({ name: "Singara & Chai Break" });
  assert.ok(edited);
  assert.equal(edited.unitPriceMinor, 12500n);
  await offers.updateOne({ _id: edited._id }, { $set: { description: "Custom menu" } });
  assert.equal(await seedCateringMenus(menus, "test"), 0);
  assert.equal((await offers.findOne({ _id: edited._id }))?.description, "Custom menu");
  assert.equal(await collection(menus, "media").countDocuments(), 120);
  assert.equal(await collection(menus, "bookings").countDocuments(), 0);
  assert.equal(await menus.collection("user").countDocuments(), 0);

  const app = createApp(env, pino({ level: "silent" }), menus).listen(0, "127.0.0.1");
  t.after(() => {
    app.close();
  });
  await once(app, "listening");
  const address = app.address();
  assert.ok(address && typeof address !== "string");
  const url = "http://127.0.0.1:" + address.port + "/api/v1/packages";
  const categories = await collection(menus, "categories").find().toArray();
  assert.equal(categories.length, 12);
  const names = new Set<string>();
  const covers = new Set<string>();
  for (const category of categories) {
    const response = await fetch(url + "?categoryId=" + category._id);
    assert.equal(response.status, 200);
    const { data, meta } = (await response.json()) as {
      data: { name: string; category: { id: string }; cover: string; unitPriceMinor: number }[];
      meta: { total: number };
    };
    assert.equal(meta.total, 10);
    for (const card of data) {
      assert.equal(card.category.id, String(category._id));
      assert.match(card.cover, /^https:\/\/images\.(pexels|unsplash)\.com\//);
      assert.ok(card.unitPriceMinor > 0 && card.unitPriceMinor % 100 === 0);
      names.add(card.name);
      covers.add(card.cover);
    }
  }
  assert.equal(names.size, 120);
  assert.equal(covers.size, 120);
  for (const pkg of await offers.find().toArray()) {
    assert.equal(pkg.menu.length, 4);
    assert.ok(pkg.menu[0]?.imageId?.equals(pkg.imageIds[0]!));
    assert.ok(pkg.menu.every((row) => row.name && row.description && row.foodCategory));
    assert.ok(pkg.minGuests > 0 && pkg.additionalInfo);
  }
});
