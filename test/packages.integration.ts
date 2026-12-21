import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
import { ObjectId, type Db } from "mongodb";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import { pino } from "pino";
import sharp from "sharp";
import { z } from "zod";

import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { createBooking } from "../src/db/bookings.js";
import { connectDatabase } from "../src/db/connection.js";
import { collection, type Profile } from "../src/db/models.js";
import { setupDatabase } from "../src/db/schema.js";
import { seedDevelopment } from "../src/db/seed.js";

const env = parseEnv({
  NODE_ENV: "test",
  IMGBB_API_KEY: "image-key",
  BETTER_AUTH_SECRET: randomBytes(36).toString("base64"),
});
const path = "/api/v1/management/packages";
const publicPath = "/api/v1/packages";
let replica: MongoMemoryReplSet;
let db: Db;
let server: Server;
let base: string;
type Account = { id: ObjectId; token: string };
let owner: Account;
let other: Account;
let customer: Account;
let admin: Account;
let categoryId: ObjectId;
const cover = new ObjectId();
const dessert = new ObjectId();
const foreign = new ObjectId();
const unsafe = new ObjectId();
const cake = { name: "Cake", description: "A slice each", foodCategory: "Dessert" };
const main = { name: "Pulao", description: "Seasonal vegetables", foodCategory: "Main" };

function input(name: string) {
  return {
    name,
    description: "Table service included",
    categoryId,
    imageIds: [cover, dessert],
    unitPriceMinor: 50025,
    minGuests: 10,
    menu: [main, { ...cake, imageId: dessert }],
    additionalInfo: "Plates provided",
    visibility: "Public",
  };
}

async function register(name: string, role: Profile["role"]) {
  const signup = await fetch(base + "/api/auth/sign-up/email", {
    method: "POST",
    headers: { origin: env.CLIENT_ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ name, email: name + "@example.test", password: "test password" }),
  });
  assert.equal(signup.status, 200);
  const { user } = z.object({ user: z.object({ id: z.string() }) }).parse(await signup.json());
  const profile = await collection(db, "profiles").findOneAndUpdate(
    { userId: user.id },
    { $set: { role } },
  );
  assert.ok(profile);
  const cookie = signup.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  const response = await fetch(base + "/api/auth/token", { headers: { cookie } });
  assert.equal(response.status, 200);
  const { token } = z.object({ token: z.string() }).parse(await response.json());
  return { id: profile._id, token };
}

before(async () => {
  replica = await MongoMemoryReplSet.create({
    instanceOpts: [{ launchTimeout: 60000 }],
    replSet: { count: 1 },
  });
  db = await connectDatabase({ uri: replica.getUri(), name: "packages_test" });
  await setupDatabase(db);
  await seedDevelopment(db, "test");
  server = createApp(env, pino({ level: "silent" }), db).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  base = "http://127.0.0.1:" + address.port;
  owner = await register("Amina", "Manager");
  other = await register("Noor", "Manager");
  customer = await register("Shila", "Customer");
  admin = await register("Amal", "Admin");
  const category = await collection(db, "categories").findOne({ slug: "lunch" });
  const business = await collection(db, "businesses").findOne({});
  assert.ok(category && business);
  categoryId = category._id;
  for (const manager of [owner, other]) {
    await collection(db, "businesses").insertOne({
      ...business,
      _id: new ObjectId(),
      managerId: manager.id,
      name: "Test Table",
    });
  }
  for (const _id of [cover, dessert, foreign, unsafe]) {
    await collection(db, "media").insertOne({
      _id,
      ownerId: _id === foreign ? other.id : owner.id,
      publicId: "menus/" + _id,
      version: 1,
      url: _id === unsafe ? "https://user:secret@images.example.test/unsafe.jpg" : photo(_id),
      createdAt: new Date(),
    });
  }
});

after(async () => {
  server?.close();
  await db?.client.close();
  await replica?.stop();
});

function photo(id: ObjectId) {
  return "https://images.example.test/" + id + ".webp";
}

function request(method: string, suffix = "", body?: object, version?: string, actor = owner) {
  return fetch(base + path + suffix, {
    method,
    headers: {
      "content-type": "application/json",
      ...(actor.token && { authorization: "Bearer " + actor.token }),
      ...(version && { "If-Match": version }),
    },
    body: JSON.stringify(body),
  });
}

async function error(res: Response, status: number, code?: string) {
  assert.equal(res.status, status);
  assert.partialDeepStrictEqual(await res.json(), {
    error: { ...(code && { code }), requestId: res.headers.get("x-request-id") },
  });
}

const managed = z.object({
  id: z.string(),
  version: z.int(),
  name: z.string(),
  managerId: z.string(),
  businessId: z.string(),
  imageIds: z.array(z.string()),
  minGuests: z.int(),
  unitPriceMinor: z.int(),
  currency: z.literal("BDT"),
  menu: z.array(z.object({ itemId: z.string(), name: z.string(), imageId: z.string().nullable() })),
  available: z.boolean(),
  visibility: z.string(),
  moderation: z.string(),
  featured: z.boolean(),
  archivedAt: z.string().nullable(),
});

async function read(res: Response, status = 200) {
  assert.equal(res.status, status);
  const { data } = z.object({ data: managed }).parse(await res.json());
  assert.equal(res.headers.get("etag"), '"' + data.version + '"');
  assert.match(res.headers.get("cache-control")!, /private, no-store/);
  if (status === 201) assert.equal(res.headers.get("location"), path + "/" + data.id);
  return data;
}

async function list(query: string, actor = owner) {
  const res = await request("GET", "?" + query, undefined, undefined, actor);
  assert.equal(res.status, 200);
  return z
    .object({ data: z.array(managed), meta: z.object({ total: z.int() }) })
    .parse(await res.json());
}

function book(id: string, version: number) {
  return createBooking(
    db,
    { profileId: customer.id, name: "Shila" },
    "booking-" + id + "-" + version,
    {
      packageId: id,
      packageVersion: version,
      guestCount: 10,
      eventType: "Lunch",
      venue: "Hall A",
      eventDate: "2099-05-21",
      contact: "+8801000000000",
    },
    "booking-request",
  );
}

test("only authorized, validated photos reach ImgBB and attachments check ownership and purpose", async (t) => {
  const original = globalThis.fetch;
  const uploaded: File[] = [];
  let fail = false;
  t.mock.method(
    globalThis,
    "fetch",
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      if (String(input).startsWith(base)) return original(input, init);
      assert.equal(input, "https://api.imgbb.com/1/upload");
      assert.equal(init?.method, "POST");
      const body = init?.body;
      assert.ok(body instanceof FormData);
      assert.equal(body.get("key"), "image-key");
      const image = body.get("image");
      assert.ok(image instanceof File);
      uploaded.push(image);
      return Response.json({
        success: true,
        data: {
          id: "photo" + uploaded.length,
          url: fail
            ? "https://other.example.test/file"
            : "https://i.ibb.co/photos/" + uploaded.length + ".webp",
          delete_url: "private-deletion-link",
        },
      });
    },
  );
  const source = await sharp({
    create: { width: 800, height: 400, channels: 3, background: "#226655" },
  })
    .withMetadata()
    .png()
    .toBuffer();
  const photo = new File([new Uint8Array(source)], "private.png", { type: "image/png" });
  function upload(actor: Account, purpose: string, file = photo) {
    const body = new FormData();
    body.set("purpose", purpose);
    body.set("file", file);
    return fetch(base + "/api/v1/media", {
      method: "POST",
      headers: { authorization: "Bearer " + actor.token },
      body,
    });
  }
  await error(await upload({ ...customer, token: "" }, "avatar"), 401);
  await error(await upload(customer, "package"), 403);
  await error(await upload(customer, "business"), 403);
  await error(await upload(owner, "category"), 403);
  await error(await upload(owner, "unknown"), 400);
  await error(
    await upload(owner, "item", new File([photo], "fake.jpeg", { type: "image/jpeg" })),
    422,
  );
  await error(
    await upload(owner, "item", new File(["invalid"], "fake.png", { type: "image/png" })),
    422,
  );
  await error(
    await upload(
      owner,
      "item",
      new File([new Uint8Array(10 * 1024 * 1024 + 1)], "large.png", { type: "image/png" }),
    ),
    413,
  );
  assert.equal(uploaded.length, 0);
  async function save(actor: Account, purpose: string) {
    const response = await upload(actor, purpose);
    assert.equal(response.status, 201);
    const result = await response.json();
    assert.doesNotMatch(JSON.stringify(result), /private-deletion-link|image-key/);
    return z
      .object({
        data: z.object({ id: z.string(), url: z.string(), width: z.number(), height: z.number() }),
      })
      .parse(result).data;
  }
  const avatar = await save(customer, "avatar");
  assert.equal(avatar.width, 640);
  assert.equal(avatar.height, 320);
  assert.equal(uploaded[0]!.type, "image/webp");
  assert.equal((await sharp(await uploaded[0]!.arrayBuffer()).metadata()).exif, undefined);
  const cover = await save(owner, "package");
  const item = await save(owner, "item");
  const category = await save(admin, "category");
  const managerAvatar = await save(owner, "avatar");
  const businessImage = await save(owner, "business");
  const headers = (actor: Account) => ({
    authorization: "Bearer " + actor.token,
    "content-type": "application/json",
  });
  const update = (actor: Account, imageId: string | null, version = 1) =>
    fetch(base + "/api/v1/me", {
      method: "PATCH",
      headers: { ...headers(actor), "if-match": '"' + version + '"' },
      body: JSON.stringify({ name: "Photo User", phone: "", address: "", imageId }),
    });
  await error(await update(customer, managerAvatar.id), 422, "INVALID_IMAGE");
  await error(await update(owner, cover.id), 422, "INVALID_IMAGE");
  assert.partialDeepStrictEqual(await (await update(customer, avatar.id)).json(), {
    data: { user: { image: avatar.url } },
  });
  assert.partialDeepStrictEqual(await (await update(customer, null, 2)).json(), {
    data: { user: { image: null } },
  });
  const businessUpdate = await fetch(base + "/api/v1/me/business", {
    method: "PATCH",
    headers: { ...headers(owner), "if-match": '"1"' },
    body: JSON.stringify({
      name: "Test Table",
      description: "Test catering business",
      phone: "01800000000",
      address: "Dhaka",
      imageId: businessImage.id,
    }),
  });
  assert.equal(businessUpdate.status, 200);
  assert.partialDeepStrictEqual(await businessUpdate.json(), {
    data: { image: businessImage.url, version: 2 },
  });
  const categoryResult = await fetch(base + "/api/v1/admin/categories", {
    method: "POST",
    headers: headers(admin),
    body: JSON.stringify({
      name: "Photo gallery",
      description: "New category",
      imageId: category.id,
    }),
  });
  assert.equal(categoryResult.status, 201);
  assert.partialDeepStrictEqual(await categoryResult.json(), { data: { image: category.url } });
  const offer = {
    ...input("Photo test"),
    imageIds: [cover.id],
    menu: [{ ...cake, imageId: item.id }],
  };
  await error(
    await request("POST", "", { ...offer, imageIds: [managerAvatar.id] }),
    422,
    "INVALID_IMAGE",
  );
  const created = await read(await request("POST", "", offer), 201);
  const details = await (await request("GET", "/" + created.id)).json();
  assert.partialDeepStrictEqual(details, {
    data: { cover: cover.url, images: [cover.url], menu: [{ image: item.url }] },
  });
  fail = true;
  await error(await upload(owner, "package"), 502, "IMAGE_UPLOAD_FAILED");
});

test("management scopes reads, totals and writes to the live manager and business", async () => {
  const data = input("Private table");
  const a = await read(await request("POST", "", { ...data, visibility: "Hidden" }), 201);
  const b = await read(
    await request(
      "POST",
      "",
      {
        ...data,
        imageIds: [foreign],
        menu: [main],
      },
      undefined,
      other,
    ),
    201,
  );
  assert.equal(a.managerId, String(owner.id));
  assert.ok(
    await collection(db, "businesses").findOne({
      _id: new ObjectId(a.businessId),
      managerId: owner.id,
    }),
  );
  const key = "/" + a.id;
  assert.deepEqual(await read(await request("GET", key)), a);
  const query = "q=PRIVATE%20%20TABLE&categoryId=" + categoryId + "&pageSize=1";
  const mine = await list(query);
  assert.equal(mine.meta.total, 1);
  assert.deepEqual(mine.data, [a]);
  assert.deepEqual((await list(query + "&page=2")).data, []);
  assert.deepEqual((await list(query, other)).data, [b]);
  assert.equal((await list(query, admin)).meta.total, 2);
  assert.deepEqual((await list(query + "&managerId=" + owner.id, admin)).data, [a]);
  await error(await request("GET", "?managerId=" + other.id), 422, "INVALID_FILTERS");
  for (const [method, suffix, body] of [
    ["GET", "", undefined],
    ["GET", key, undefined],
    ["POST", "", data],
    ["PATCH", key, { visibility: "Public" }],
    ["DELETE", key, undefined],
  ] as const) {
    await error(await request(method, suffix, body, '"1"', { ...owner, token: "" }), 401);
    await error(await request(method, suffix, body, '"1"', customer), 403);
    if (suffix) await error(await request(method, suffix, body, '"1"', other), 404);
    if (method !== "GET") await error(await request(method, suffix, body, '"1"', admin), 403);
  }
  const businesses = collection(db, "businesses");
  await businesses.updateOne({ managerId: other.id }, { $set: { authorized: false } });
  try {
    await error(await request("POST", "", data, undefined, other), 403, "BUSINESS_UNAVAILABLE");
    await error(await request("DELETE", "/" + b.id, undefined, '"1"', other), 403);
  } finally {
    await businesses.updateOne({ managerId: other.id }, { $set: { authorized: true } });
  }
  assert.deepEqual(await read(await request("GET", key)), a);
});

test("input validation rejects unsafe prices, invalid terms and injected identities", async () => {
  const data = input("Validation buffet");
  for (const invalid of [
    { name: "  " },
    { description: " " },
    { categoryId: { $ne: null } },
    { imageIds: [] },
    { imageIds: [cover, cover] },
    { imageIds: [photo(cover)] },
    { imageIds: Array.from({ length: 13 }, () => new ObjectId()) },
    { unitPriceMinor: 0 },
    { unitPriceMinor: -1 },
    { unitPriceMinor: "100" },
    { unitPriceMinor: 0.01 },
    { unitPriceMinor: Number.MAX_SAFE_INTEGER + 1 },
    { minGuests: 0 },
    { minGuests: 1.5 },
    { minGuests: 2147483648 },
    { menu: [] },
    { menu: Array(101).fill(main) },
    { menu: [{ ...main, foodCategory: "" }] },
    { menu: [{ ...main, imageId: "data:image/png;base64,invalid" }] },
    { menu: [{ ...main, price: 123 }] },
    { additionalInfo: "a".repeat(2001) },
    { available: "true" },
    { visibility: "Listed" },
    { featured: true },
    { moderation: "Allowed" },
    { managerId: owner.id },
    { businessId: other.id },
    { currency: "USD" },
    { archivedAt: null },
    { $set: { available: true } },
  ]) {
    await error(await request("POST", "", { ...data, ...invalid }), 422, "INVALID_PACKAGE");
  }
  await error(
    await request("POST", "", { ...data, categoryId: new ObjectId() }),
    422,
    "INVALID_CATEGORY",
  );
  const categories = collection(db, "categories");
  await categories.updateOne({ _id: categoryId }, { $set: { active: false } });
  try {
    await error(await request("POST", "", data), 422, "INVALID_CATEGORY");
  } finally {
    await categories.updateOne({ _id: categoryId }, { $set: { active: true } });
  }
  const injected = { ...main, itemId: new ObjectId() };
  await error(await request("POST", "", { ...data, menu: [injected] }), 422, "INVALID_MENU_ITEM");
  for (const id of [foreign, unsafe, new ObjectId()]) {
    for (const patch of [{ imageIds: [cover, id] }, { menu: [{ ...cake, imageId: id }] }]) {
      await error(await request("POST", "", { ...data, ...patch }), 422, "INVALID_IMAGE");
    }
  }
  assert.equal((await list("q=Validation")).meta.total, 0);
  const created = await read(await request("POST", "", data), 201);
  const key = "/" + created.id;
  const retained = { ...main, itemId: created.menu[0]!.itemId };
  for (const patch of [
    {},
    { available: null },
    { menu: [] },
    { managerId: other.id },
    { archivedAt: new Date() },
    { menu: [injected] },
    { menu: [retained, retained] },
    { menu: [{ ...main, imageId: foreign }] },
    { imageIds: [unsafe] },
    { unitPriceMinor: Number.MAX_SAFE_INTEGER },
  ]) {
    await error(await request("PATCH", key, patch, '"1"'), 422);
  }
  assert.deepEqual(await read(await request("GET", key)), created);
  for (const query of [
    "available=yes",
    "visibility[$ne]=Hidden",
    "archived=1",
    "pageSize=51",
    "q=a&q=b",
  ]) {
    await error(await request("GET", "?" + query), 422, "INVALID_FILTERS");
  }
  await error(await request("PATCH", key, { available: false }), 428, "VERSION_REQUIRED");
  await error(await request("PATCH", key, { available: false }, "*"), 400, "INVALID_VERSION");
  const edits = await Promise.all(
    [10, 12].map((minGuests) => request("PATCH", key, { minGuests }, '"1"')),
  );
  assert.deepEqual(edits.map(({ status }) => status).sort(), [200, 412]);
  assert.equal((await read(await request("GET", key))).version, 2);
});

test("a category cannot be deleted while a new package claims it", async () => {
  const categories = collection(db, "categories");
  const current = await categories.findOne({ _id: categoryId });
  assert.ok(current);
  const _id = new ObjectId();
  await categories.insertOne({
    ...current,
    _id,
    slug: "garden",
    name: "Garden",
    normalizedName: "garden",
  });
  const [created, deleted] = await Promise.all([
    request("POST", "", { ...input("Garden party"), categoryId: _id }),
    fetch(base + "/api/v1/admin/categories/" + _id, {
      method: "DELETE",
      headers: { authorization: "Bearer " + admin.token, "If-Match": '"1"' },
    }),
  ]);
  if (created.status === 201) {
    await error(deleted, 409, "CATEGORY_IN_USE");
    assert.ok(await categories.findOne({ _id }));
  } else {
    await error(created, 422, "INVALID_CATEGORY");
    assert.equal(deleted.status, 204);
    assert.equal(await collection(db, "packages").countDocuments({ categoryId: _id }), 0);
  }
});

test("featured, list, detail and booking eligibility agree on availability and visibility", async () => {
  const created = await read(
    await request("POST", "", {
      ...input("  Winter   supper  "),
      visibility: undefined,
    }),
    201,
  );
  assert.equal(created.name, "Winter supper");
  assert.equal(created.visibility, "Hidden");
  assert.equal(created.available, true);
  assert.equal(created.featured, false);
  const key = "/" + created.id;
  const filter = { _id: new ObjectId(created.id) };
  const packages = collection(db, "packages");
  await packages.updateOne(filter, { $set: { featured: true } });
  const detail = () => fetch(base + publicPath + key);
  async function discover(visible: boolean) {
    for (const query of ["?q=winter", "?q=winter&featured=true&pageSize=3"]) {
      const res = await fetch(base + publicPath + query);
      assert.equal(res.status, 200);
      assert.partialDeepStrictEqual(await res.json(), {
        meta: { total: visible ? 1 : 0 },
        data: visible ? [{ id: created.id, cover: photo(cover), unitPriceMinor: 50025 }] : [],
      });
    }
    assert.equal((await detail()).status, visible ? 200 : 404);
  }
  await discover(false);
  await assert.rejects(book(created.id, 1), /unavailable/);
  const publicOffer = await read(await request("PATCH", key, { visibility: "Public" }, '"1"'));
  assert.equal(publicOffer.featured, true);
  await discover(true);
  const { data } = z
    .object({ data: z.record(z.string(), z.unknown()) })
    .parse(await (await detail()).json());
  assert.deepEqual(data.images, [photo(cover), photo(dessert)]);
  assert.deepEqual(data.menu, [
    { ...main, id: created.menu[0]!.itemId, image: null },
    { ...cake, id: created.menu[1]!.itemId, image: photo(dessert) },
  ]);
  assert.equal(data.additionalInfo, "Plates provided");
  for (const field of ["managerId", "businessId", "imageIds", "moderation", "lastBookingId"]) {
    assert.ok(!(field in data));
  }
  const paused = await read(await request("PATCH", key, { available: false }, '"2"'));
  assert.equal(paused.visibility, "Public");
  assert.deepEqual((await list("q=winter&visibility=Public&available=false")).data, [paused]);
  await discover(false);
  await assert.rejects(book(created.id, 3), /unavailable/);
  await packages.updateOne(filter, { $set: { moderation: "Blocked" } });
  await error(await request("PATCH", key, { moderation: "Allowed", featured: false }, '"3"'), 422);
  const blocked = await read(await request("PATCH", key, { available: true }, '"3"'));
  assert.equal(blocked.moderation, "Blocked");
  await discover(false);
});

test("edits preserve menu identities and archiving preserves booking terms, media and audit history", async () => {
  const original = await read(await request("POST", "", input("Spring reception")), 201);
  const key = "/" + original.id;
  const filter = { _id: new ObjectId(original.id) };
  const packages = collection(db, "packages");
  assert.equal((await packages.findOne(filter))?.unitPriceMinor, 50025n);
  const booking = await book(original.id, 1);
  assert.equal(booking.snapshot.totalMinor, 500250n);
  const edited = await read(
    await request(
      "PATCH",
      key,
      {
        name: "Spring dinner",
        unitPriceMinor: 62000,
        imageIds: [dessert],
        menu: [
          { ...cake, itemId: original.menu[1]!.itemId, name: "Fruit cake" },
          { ...main, name: "Khichuri" },
        ],
      },
      '"1"',
    ),
  );
  assert.equal(edited.menu[0]!.itemId, original.menu[1]!.itemId);
  assert.ok(original.menu.every((row) => row.itemId !== edited.menu[1]!.itemId));
  assert.equal(edited.menu[0]!.imageId, null);
  assert.deepEqual(edited.imageIds, [String(dessert)]);
  assert.equal((await book(original.id, 2)).snapshot.totalMinor, 620000n);
  await error(await request("DELETE", key), 428, "VERSION_REQUIRED");
  await error(await request("DELETE", key, undefined, '"1"'), 412, "STALE_VERSION");
  await error(await request("DELETE", key, { force: true }, '"2"'), 400);
  const removed = await request("DELETE", key, undefined, '"2"');
  assert.equal(removed.status, 204);
  assert.equal(await removed.text(), "");
  await error(await request("GET", key), 404);
  await error(await request("PATCH", key, { available: true }, '"3"'), 404);
  await error(await request("DELETE", key, undefined, '"3"'), 404);
  assert.equal((await list("q=spring")).meta.total, 0);
  assert.equal((await list("q=spring&archived=true", other)).meta.total, 0);
  const archived = await list("q=spring&archived=true");
  assert.equal(archived.data[0]?.id, original.id);
  assert.ok(archived.data[0]?.archivedAt);
  assert.ok((await packages.findOne(filter))?.archivedAt instanceof Date);
  await error(await fetch(base + publicPath + key), 404);
  await assert.rejects(book(original.id, 3), /unavailable/);
  assert.deepEqual(await collection(db, "bookings").findOne({ _id: booking._id }), booking);
  assert.ok(await collection(db, "media").findOne({ _id: cover }));
  const audit = await collection(db, "auditLogs")
    .find({ actorId: owner.id, resourceId: filter._id, resourceType: "package" })
    .sort({ _id: 1 })
    .toArray();
  assert.deepEqual(
    audit.map((entry) => entry.action),
    ["Package created", "Package updated", "Package archived"],
  );
  assert.equal(audit[2]?.requestId, removed.headers.get("x-request-id"));
  await error(await request("POST", key + "/menu", main), 404);
  await error(await fetch(base + "/api/v1/menus"), 404);
});
