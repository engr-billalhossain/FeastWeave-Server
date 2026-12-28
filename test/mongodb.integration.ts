import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { MongoClient, MongoServerError, ObjectId, type Db } from "mongodb";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import { pino } from "pino";
import handler, { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { addReview, createBooking, transitionBooking } from "../src/db/bookings.js";
import { connectDatabase } from "../src/db/connection.js";
import { collection, type Transaction } from "../src/db/models.js";
import { applyPaymentResult, reservePayment } from "../src/db/payments.js";
import { checkDatabase, setupDatabase } from "../src/db/schema.js";
import { seedDevelopment } from "../src/db/seed.js";

let replica: MongoMemoryReplSet;
let root: Db;
before(async () => {
  replica = await MongoMemoryReplSet.create({
    instanceOpts: [{ launchTimeout: 60000 }],
    replSet: { count: 1 },
  });
  root = await connectDatabase({ uri: replica.getUri(), name: "feastweave_test" });
});
after(async () => {
  await root?.client.close();
  await replica?.stop();
});

test("Vercel serves health, retries failed startup and shares one pool across API and auth", async (t) => {
  assert.equal(typeof handler, "function");
  const previousEnv = process.env;
  const db = root.client.db("vercel_test");
  const connect = t.mock.method(MongoClient.prototype, "connect");
  const server = createServer(handler);
  t.after(async () => {
    process.env = previousEnv;
    server.close();
    for (const call of connect.mock.calls) {
      if (call.this instanceof MongoClient) await call.this.close();
    }
  });
  process.env = {
    NODE_ENV: "production",
    CLIENT_ORIGIN: "https://client.example",
    BETTER_AUTH_SECRET: randomBytes(36).toString("base64"),
    GEMINI_API_KEY: "test-only",
    MONGODB_URI: replica.getUri(),
    MONGODB_DB: db.databaseName,
  };
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = "http://127.0.0.1:" + address.port;
  assert.equal((await fetch(base + "/")).status, 200);
  assert.equal(connect.mock.callCount(), 0);

  // A cold start against an unprepared database must not poison later invocations.
  const failure = await fetch(base + "/api/v1/ready");
  assert.equal(failure.status, 503);
  assert.partialDeepStrictEqual(await failure.json(), { error: { code: "NOT_READY" } });
  await setupDatabase(db);
  connect.mock.resetCalls();

  const paths = ["/api/v1/packages", "/api/v1/categories", "/api/v1/testimonials"];
  const responses = await Promise.all(
    [...paths, "/api/auth/get-session"].map((path) => fetch(base + path)),
  );
  for (const response of responses) {
    assert.equal(response.status, 200);
    const body = await response.json();
    if (response.url.endsWith("/get-session")) assert.equal(body, null);
    else assert.partialDeepStrictEqual(body, { data: [] });
  }
  const signup = await fetch(base + "/api/auth/sign-up/email", {
    method: "POST",
    headers: { origin: "https://client.example", "content-type": "application/json" },
    body: JSON.stringify({
      name: "Vercel Test",
      email: "vercel@example.test",
      password: randomBytes(20).toString("hex"),
    }),
  });
  assert.equal(signup.status, 200);
  const cookies = signup.headers.getSetCookie();
  assert.ok(cookies.some((value) => /; Secure/i.test(value)));
  const cookie = cookies.map((value) => value.split(";")[0]).join("; ");
  const session = await fetch(base + "/api/auth/get-session", { headers: { cookie } });
  assert.equal(session.status, 200);
  assert.partialDeepStrictEqual(await session.json(), { role: "Customer" });
  assert.equal((await fetch(base + "/api/v1/ready")).status, 200);
  assert.equal(connect.mock.callCount(), 1);
});

async function fixture(name: string) {
  const db = root.client.db(name + "_test");
  await setupDatabase(db);
  await seedDevelopment(db, "test");
  return db;
}

async function booking(db: Db, ref: string) {
  const result = await collection(db, "bookings").findOne({ creationKey: "demo-" + ref });
  assert.ok(result);
  return result;
}

const mongoCode = (code: number) => (error: unknown) =>
  error instanceof MongoServerError && error.code === code;
const duplicate = mongoCode(11000);
const invalid = mongoCode(121);
const verified = (attempt: Transaction) =>
  ({
    merchantTransactionId: attempt.merchantTransactionId,
    amountMinor: attempt.amountMinor,
    currency: attempt.currency,
    risk: "clear",
    environment: attempt.environment,
  }) as const;
const paid = (attempt: Transaction) =>
  ({
    ...verified(attempt),
    status: "Paid",
    providerReference: "receipt-" + attempt._id,
    method: "sandbox",
  }) as const;

test("category setup preserves old records, resolves slug collisions and enforces artwork and uniqueness", async () => {
  const db = root.client.db("legacy_categories_test");
  const categories = db.collection("categories");
  const common = {
    description: "Custom description",
    active: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    icon: "soup",
    version: 3,
  };
  const first = new ObjectId();
  const second = new ObjectId();
  await categories.insertMany([
    { ...common, _id: first, name: "Tea time", normalizedName: "tea time" },
    { ...common, _id: second, name: "Tea-time", normalizedName: "tea-time" },
  ]);
  await setupDatabase(db);
  await setupDatabase(db);
  assert.partialDeepStrictEqual(await categories.findOne({ _id: first }), {
    ...common,
    slug: "tea-time",
    imageId: null,
  });
  assert.equal((await categories.findOne({ _id: second }))?.slug, "category-" + second);
  await assert.rejects(
    categories.updateOne({ _id: second }, { $set: { slug: "tea-time" } }),
    duplicate,
  );
  await assert.rejects(categories.updateOne({ _id: first }, { $set: { icon: null } }), invalid);
  await assert.rejects(categories.updateOne({ _id: first }, { $set: { slug: "../bad" } }), invalid);
});

test("schema and seed can be repeated without modifying auth data or developer edits", async (t) => {
  const db = root;
  const auth = ["user", "account", "session", "verification", "jwks"];
  for (const name of auth) await db.collection(name).insertOne({ sentinel: name });
  await setupDatabase(db);
  await seedDevelopment(db, "test");
  await db
    .collection("categories")
    .updateOne({ name: "Lunch" }, { $set: { description: "Keep me" } });
  await setupDatabase(db);
  await seedDevelopment(db, "test");
  assert.ok(await db.collection("categories").findOne({ description: "Keep me" }));
  for (const name of auth) {
    assert.equal(await db.collection(name).countDocuments(), 1);
    assert.ok(await db.collection(name).findOne({ sentinel: name }));
    assert.equal((await db.collection(name).listIndexes().toArray()).length, 1);
    const info = await db.listCollections({ name }, { nameOnly: false }).next();
    assert.equal(info?.options?.validator, undefined);
  }

  const rows = await collection(db, "bookings").find().toArray();
  assert.equal(rows.length, 7);
  assert.equal(rows.filter((b) => b.bookingStatus === "Completed").length, 4);
  const outstanding = rows.filter((b) => b.bookingStatus === "Completed" && !b.settledAttemptId);
  assert.equal(outstanding.length, 2);
  assert.equal(
    outstanding.reduce((sum, b) => sum + b.snapshot.totalMinor, 0n),
    2200000n,
  );
  const attempts = await collection(db, "transactions").find().toArray();
  assert.equal(attempts.length, 4);
  const receipts = attempts.filter((a) => a.everSettled);
  assert.equal(receipts.length, 2);
  assert.equal(
    receipts.reduce((sum, a) => sum + a.amountMinor, 0n),
    5800000n,
  );
  assert.equal(receipts.find((a) => a.refundedAt)?.amountMinor, 800000n);
  assert.equal(await db.collection("notifications").countDocuments(), 7);
  assert.equal(await db.collection("auditLogs").countDocuments(), 7);

  const server = createApp(parseEnv({}), pino({ level: "silent" }), db).listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
  });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  assert.equal((await fetch("http://127.0.0.1:" + address.port + "/api/v1/ready")).status, 200);
  await db.collection("transactions").dropIndex("one_open_attempt");
  await assert.rejects(checkDatabase(db), /Missing index/);
  await setupDatabase(db);
});

test("package setup backfills availability without reactivating paused offers or editing snapshots", async () => {
  const db = await fixture("legacy_packages");
  const packages = collection(db, "packages");
  const original = await packages.findOne({ featured: true });
  assert.ok(original);
  const before = await booking(db, "B1");
  await packages.updateOne(
    { _id: original._id },
    { $unset: { available: "" } },
    { bypassDocumentValidation: true },
  );
  await packages.updateOne(
    { name: "Garden lunch" },
    { $unset: { available: "" }, $set: { archivedAt: new Date() } },
    { bypassDocumentValidation: true },
  );
  await packages.updateOne({ name: "Office lunch" }, { $set: { available: false } });
  await setupDatabase(db);
  await setupDatabase(db);
  assert.deepEqual(await packages.findOne({ _id: original._id }), original);
  assert.equal((await packages.findOne({ name: "Office lunch" }))?.available, false);
  assert.equal((await packages.findOne({ name: "Garden lunch" }))?.available, false);
  assert.deepEqual(await booking(db, "B1"), before);
  await assert.rejects(
    packages.updateOne({ _id: original._id }, { $unset: { available: "" } }),
    invalid,
  );
});

test("MongoDB rejects malformed menus, pricing, payment states, duplicate reviews and notices", async () => {
  const db = await fixture("validation");
  const b = await booking(db, "B1");
  const pkg = db.collection("packages");
  const filter = { _id: b.packageId };
  await assert.rejects(pkg.updateOne(filter, { $set: { menu: [] } }), invalid);
  await assert.rejects(
    pkg.updateOne(filter, { $set: { "menu.1.itemId": b.snapshot.menu[0]!.itemId } }),
    invalid,
  );
  await assert.rejects(pkg.updateOne(filter, { $set: { unitPriceMinor: 50.5 } }), invalid);
  await assert.rejects(
    db.collection("bookings").updateOne({ _id: b._id }, { $set: { "snapshot.totalMinor": 1n } }),
    invalid,
  );
  await assert.rejects(
    db.collection("bookings").updateOne({ _id: b._id }, { $set: { settledAttemptId: null } }),
    invalid,
  );
  await assert.rejects(
    db
      .collection("transactions")
      .updateOne({ _id: b.settledAttemptId! }, { $set: { everSettled: false } }),
    invalid,
  );
  await assert.rejects(
    db.collection("bookings").updateOne({ _id: b._id }, { $set: { eventDate: "2026-02-30" } }),
    invalid,
  );
  const review = await collection(db, "reviews").findOne({ bookingId: b._id });
  assert.ok(review);
  await assert.rejects(
    db.collection("reviews").updateOne({ _id: review._id }, { $set: { published: true } }),
    invalid,
  );
  await assert.rejects(
    db.collection("reviews").updateOne({ _id: review._id }, { $set: { rating: 0 } }),
    invalid,
  );
  await assert.rejects(
    db.collection("reviews").insertOne({ ...review, _id: new ObjectId() }),
    duplicate,
  );
  const notice = await collection(db, "notifications").findOne({ bookingId: b._id });
  assert.ok(notice);
  await assert.rejects(
    db.collection("notifications").insertOne({ ...notice, _id: new ObjectId() }),
    duplicate,
  );
});

test("creation uses published terms, snapshots survive edits and only one competing transition wins", async () => {
  const db = await fixture("bookings");
  const b = await booking(db, "B1");
  const customer = { profileId: b.customerId, name: "Demo Customer" };
  const input = {
    packageId: b.packageId.toHexString(),
    packageVersion: 1,
    guestCount: 100,
    eventType: "Lunch",
    venue: "Hall A",
    eventDate: "2099-10-10",
    contact: "+8801000000000",
  };
  const create = (payload: unknown, key = "create") =>
    createBooking(db, customer, key, payload, "req");
  await assert.rejects(create({ ...input, guestCount: 2 }), /guest count/);
  await assert.rejects(create({ ...input, guestCount: 12.3 }));
  await assert.rejects(create({ ...input, eventDate: "2099-02-29" }));
  await assert.rejects(create({ ...input, paymentStatus: "Paid", snapshot: {} }));
  await assert.rejects(create({ ...input, packageVersion: 7 }), /changed/);
  await db
    .collection("packages")
    .updateOne({ _id: b.packageId }, { $set: { unitPriceMinor: BigInt(Number.MAX_SAFE_INTEGER) } });
  await assert.rejects(create(input), /total/);
  await db
    .collection("packages")
    .updateOne({ _id: b.packageId }, { $set: { unitPriceMinor: 50000n } });
  const [a, replay] = await Promise.all([create(input), create(input)]);
  assert.ok(a._id.equals(replay._id));
  assert.equal(a.snapshot.totalMinor, 5000000n);
  for (const recipientId of [a.customerId, a.managerId]) {
    assert.equal(
      await db.collection("notifications").countDocuments({ bookingId: a._id, recipientId }),
      1,
    );
  }
  await assert.rejects(create({ ...input, venue: "Another venue" }), /key/);
  await db.collection("packages").updateOne(
    { _id: b.packageId },
    {
      $set: { unitPriceMinor: 60000n, "menu.0.name": "New dish", archivedAt: new Date() },
      $inc: { version: 1 },
    },
  );
  assert.deepEqual((await create(input)).snapshot, a.snapshot);
  await assert.rejects(create({ ...input, packageVersion: 2 }, "new-key"), /unavailable/);
  await assert.rejects(transitionBooking(db, a.customerId, a._id, 1, "Awaiting Payment", "deny"));
  const decisions = await Promise.allSettled([
    transitionBooking(db, a.customerId, a._id, 1, "Cancelled", "c"),
    transitionBooking(db, a.managerId, a._id, 1, "Awaiting Payment", "m"),
  ]);
  assert.equal(decisions.filter((v) => v.status === "fulfilled").length, 1);
  const saved = await collection(db, "bookings").findOne({ _id: a._id });
  assert.deepEqual(saved?.snapshot, a.snapshot);
  assert.equal(saved?.version, 2);
  assert.equal(saved?.history.length, 2);
  assert.equal(await db.collection("auditLogs").countDocuments({ resourceId: a._id }), 2);
});

test("one reservation wins, mismatches stay held and verified settlement and refund are replay-safe", async () => {
  const db = await fixture("payments");
  const b = await booking(db, "B2");
  const reserve = (key: string) => reservePayment(db, b.customerId, b._id, key, "sandbox", key);
  const other = await booking(db, "B7");
  await assert.rejects(reservePayment(db, other.customerId, b._id, "wrong", "sandbox", "deny"));
  await assert.rejects(reservePayment(db, other.customerId, other._id, "early", "sandbox", "deny"));
  const review = { rating: 5, feedback: "Excellent", publishConsent: false };
  await assert.rejects(addReview(db, b.customerId, b._id, review), /ineligible/);

  const race = await Promise.allSettled([reserve("a"), reserve("a"), reserve("b"), reserve("b")]);
  const winners = race.filter((r) => r.status === "fulfilled").map((r) => r.value);
  assert.equal(winners.length, 2);
  assert.equal(winners.filter((r) => r.created).length, 1);
  const attempt = winners[0]!.attempt;
  assert.ok(winners[1]!.attempt._id.equals(attempt._id));
  assert.equal(attempt.amountMinor, b.snapshot.totalMinor);
  const attempts = collection(db, "transactions");
  await assert.rejects(
    attempts.insertOne({
      ...attempt,
      _id: new ObjectId(),
      merchantTransactionId: "blocked",
      idempotencyKey: "third",
    }),
    duplicate,
  );
  const receipt = paid(attempt);
  const apply = (value: Parameters<typeof applyPaymentResult>[2]) =>
    applyPaymentResult(db, attempt._id, value, "result");
  for (const result of [
    { status: "Unknown" },
    { ...receipt, risk: "high" },
    { ...receipt, amountMinor: 1n },
    { ...receipt, currency: "USD" },
    { ...receipt, environment: "live" },
    { ...receipt, merchantTransactionId: "another" },
  ] as const) {
    const hold = await apply(result);
    assert.equal(hold.phase, "held");
    assert.equal(hold.open, true);
    await assert.rejects(reserve("other"), /unavailable/);
  }

  const [first, second] = await Promise.all([apply(receipt), apply(receipt)]);
  assert.deepEqual(first, second);
  assert.equal(first.status, "Paid");
  assert.equal((await reserve(attempt.idempotencyKey)).created, false);
  await assert.rejects(reserve("after-success"));
  assert.equal(
    await db
      .collection("auditLogs")
      .countDocuments({ resourceId: attempt._id, action: "Payment Paid" }),
    1,
  );
  assert.equal(
    await db
      .collection("notifications")
      .countDocuments({ bookingId: b._id, summary: /Payment Paid/ }),
    1,
  );
  await assert.rejects(addReview(db, other.customerId, b._id, review), /ineligible/);
  await addReview(db, b.customerId, b._id, review);
  await assert.rejects(addReview(db, b.customerId, b._id, review), duplicate);

  const reversal = {
    ...verified(attempt),
    status: "Refunded",
    providerReference: receipt.providerReference,
  } as const;
  const refunded = await apply(reversal);
  assert.equal(refunded.everSettled, true);
  assert.deepEqual(await apply(reversal), refunded);
  assert.deepEqual(await apply(receipt), refunded);
  const saved = await booking(db, "B2");
  assert.equal(saved.paymentStatus, "Refunded");
  assert.ok(saved.settledAttemptId?.equals(attempt._id));
  assert.deepEqual(saved.snapshot, b.snapshot);
  assert.deepEqual(saved.paidAt, first.verifiedAt);
  await assert.rejects(reserve("after-refund"));
  await assert.rejects(
    attempts.insertOne({
      ...first,
      _id: new ObjectId(),
      merchantTransactionId: "extra",
      idempotencyKey: "extra",
      providerReference: "extra",
    }),
    duplicate,
  );
});

test("a verified failure releases the pointer, a late success cannot replace a newer settlement", async () => {
  const db = await fixture("retry");
  const b = await booking(db, "B2");
  const reserve = (key: string) => reservePayment(db, b.customerId, b._id, key, "sandbox", key);
  const first = (await reserve("first")).attempt;
  const failed = { ...verified(first), status: "Failed", reason: "expired" } as const;
  await applyPaymentResult(db, first._id, failed, "failure");
  assert.equal((await booking(db, "B2")).activeAttemptId, null);
  assert.equal((await reserve("first")).attempt.status, "Failed");
  const second = (await reserve("retry")).attempt;
  await applyPaymentResult(db, second._id, paid(second), "retry-paid");
  await applyPaymentResult(db, first._id, paid(first), "late");
  const saved = await booking(db, "B2");
  assert.ok(saved.settledAttemptId?.equals(second._id));
  assert.equal(saved.reconciliationRequired, true);
  assert.equal(
    await db.collection("transactions").countDocuments({ bookingId: b._id, everSettled: true }),
    1,
  );
});

test("one provider receipt cannot settle two bookings, even if the first is refunded", async () => {
  const db = await fixture("conflict");
  const prior = await collection(db, "transactions").findOne({ status: "Refunded" });
  assert.ok(prior?.providerReference);
  const b = await booking(db, "B6");
  const { attempt } = await reservePayment(db, b.customerId, b._id, "retry", "sandbox", "start");
  const held = await applyPaymentResult(
    db,
    attempt._id,
    { ...paid(attempt), providerReference: prior.providerReference },
    "conflict",
  );
  assert.equal(held.phase, "held");
  const saved = await booking(db, "B6");
  assert.equal(saved.paymentStatus, "Pending");
  assert.equal(saved.reconciliationRequired, true);
  assert.ok(saved.activeAttemptId?.equals(attempt._id));
});

test("failed audit validation rolls back the reservation and the booking pointer together", async () => {
  const db = await fixture("rollback");
  const b = await booking(db, "B2");
  // An invalid request ID is rejected on the audit write after both domain writes.
  await assert.rejects(reservePayment(db, b.customerId, b._id, "rollback", "sandbox", ""), invalid);
  assert.deepEqual(await booking(db, "B2"), b);
  assert.equal(await db.collection("transactions").countDocuments({ bookingId: b._id }), 0);
  assert.equal(await db.collection("notifications").countDocuments({ bookingId: b._id }), 1);
});
