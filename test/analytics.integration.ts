import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
import type { Db } from "mongodb";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import { pino } from "pino";
import { z } from "zod";

import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { transitionBooking } from "../src/db/bookings.js";
import { connectDatabase } from "../src/db/connection.js";
import { collection } from "../src/db/models.js";
import { setupDatabase } from "../src/db/schema.js";
import { seedDevelopment } from "../src/db/seed.js";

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
const tokens = new Map<string, string>();

before(async () => {
  replica = await MongoMemoryReplSet.create({
    instanceOpts: [{ launchTimeout: 60000 }],
    replSet: { count: 1 },
  });
  db = await connectDatabase({ uri: replica.getUri(), name: "analytics_test" });
  await setupDatabase(db);
  await seedDevelopment(db, "test");
  await seedDevelopment(db, "test");
  server = createApp(env, pino({ level: "silent" }), db).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  base = "http://127.0.0.1:" + address.port;

  // Attach real Better Auth sessions to T25 profiles in this isolated database only.
  for (const name of ["A1", "M1", "M2", "C1", "C2"]) {
    const response = await fetch(base + "/api/auth/sign-up/email", {
      method: "POST",
      headers: { origin: env.CLIENT_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ name, email: name + "@example.test", password: "test password" }),
    });
    assert.equal(response.status, 200);
    const { user } = z.object({ user: z.object({ id: z.string() }) }).parse(await response.json());
    const profiles = collection(db, "profiles");
    await profiles.deleteOne({ userId: user.id });
    const linked = await profiles.updateOne(
      { userId: "dev:" + name },
      { $set: { userId: user.id } },
    );
    assert.equal(linked.matchedCount, 1);
    const cookie = response.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    const jwt = await fetch(base + "/api/auth/token", { headers: { cookie } });
    tokens.set(name, z.object({ token: z.string() }).parse(await jwt.json()).token);
  }
});
after(async () => {
  server?.close();
  await db?.client.close();
  await replica?.stop();
});

function request(name: string, path: string) {
  return fetch(base + "/api/v1/analytics/" + path, {
    headers: name ? { authorization: "Bearer " + tokens.get(name) } : {},
  });
}

async function report(name: string, path = "overview") {
  const response = await request(name, path);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control")!, /private, no-store/);
  return z.object({ data: z.record(z.string(), z.unknown()) }).parse(await response.json()).data;
}

const zero = { successfulCount: 0, grossReceivedMinor: "0", refundedMinor: "0", netMinor: "0" };
const january = {
  month: "2026-01",
  bookingCount: 4,
  successfulCount: 1,
  grossReceivedMinor: "5000000",
  refundedMinor: "0",
  netMinor: "5000000",
};
const february = {
  month: "2026-02",
  bookingCount: 3,
  successfulCount: 1,
  grossReceivedMinor: "800000",
  refundedMinor: "800000",
  netMinor: "0",
};

test("T25 admin reconciles each month, all statuses, retries, balances and accepted offers", async () => {
  const all = await report("A1");
  assert.partialDeepStrictEqual(all, {
    scope: "Admin",
    timeZone: "Asia/Dhaka",
    currency: "BDT",
    dateFrom: null,
    dateTo: null,
    customerCount: 2,
    managerCount: 2,
    packageCount: 3,
    bookingCount: 7,
    grossReceivedMinor: "5800000",
    refundedMinor: "800000",
    netMinor: "5000000",
    successfulCount: 2,
    outstandingCount: 3,
    outstandingMinor: "3700000",
  });
  assert.deepEqual(all.statusCounts, {
    Pending: 1,
    "Awaiting Payment": 0,
    Confirmed: 1,
    Preparation: 0,
    "In Progress": 0,
    Completed: 4,
    Rejected: 1,
    Cancelled: 0,
  });
  assert.deepEqual(all.monthly, [january, february]);
  const ranking = z.array(z.object({ name: z.string(), count: z.number() }));
  assert.deepEqual(ranking.parse(all.popularPackages), [
    { name: "Wedding feast", count: 3 },
    { name: "Garden lunch", count: 2 },
  ]);
  assert.deepEqual(ranking.parse(all.byManager), [
    { name: "Dhaka Table", count: 4 },
    { name: "Garden Kitchen", count: 3 },
  ]);
  const recent = z.array(z.object({ id: z.string() })).parse(all.recent);
  assert.equal(recent.length, 5);
  assert.equal(recent[0]?.id, String((await booking("B7"))._id));
});

async function booking(ref: string) {
  const row = await collection(db, "bookings").findOne({ creationKey: "demo-" + ref });
  assert.ok(row);
  return row;
}

test("each manager sees only their packages, receipts, unpaid bookings and requests", async () => {
  const first = await report("M1");
  const second = await report("M2");
  assert.partialDeepStrictEqual(first, {
    scope: "Manager",
    bookingCount: 4,
    packageCount: 2,
    statusCounts: { Completed: 2, Confirmed: 1 },
    outstandingCount: 2,
    outstandingMinor: "2500000",
    successfulCount: 1,
    grossReceivedMinor: "5000000",
    refundedMinor: "0",
    popularPackages: [{ name: "Wedding feast", count: 3 }],
  });
  assert.partialDeepStrictEqual(second, {
    scope: "Manager",
    bookingCount: 3,
    packageCount: 1,
    statusCounts: { Completed: 2, Pending: 1 },
    outstandingCount: 1,
    outstandingMinor: "1200000",
    successfulCount: 1,
    grossReceivedMinor: "800000",
    refundedMinor: "800000",
    popularPackages: [{ name: "Garden lunch", count: 2 }],
  });
  assert.deepEqual(first.monthly, [january]);
  assert.deepEqual(second.monthly, [february]);
  for (const result of [first, second]) {
    assert.ok(!("byManager" in result || "customerCount" in result || "managerCount" in result));
  }
});

test("acceptance counts toward popularity before payment without booking revenue", async () => {
  const pending = await booking("B7");
  const bookings = collection(db, "bookings");
  const before = await report("M2");
  try {
    await transitionBooking(
      db,
      pending.managerId,
      pending._id,
      pending.version,
      "Awaiting Payment",
      "test-accept",
    );
    const accepted = await report("M2");
    assert.partialDeepStrictEqual(accepted, {
      statusCounts: { "Awaiting Payment": 1, Pending: 0 },
      popularPackages: [{ name: "Garden lunch", count: 3 }],
      outstandingCount: 2,
      successfulCount: before.successfulCount,
      grossReceivedMinor: before.grossReceivedMinor,
    });
  } finally {
    await bookings.updateOne(
      { _id: pending._id },
      {
        $set: {
          bookingStatus: pending.bookingStatus,
          history: pending.history,
          updatedAt: pending.updatedAt,
          version: pending.version,
        },
      },
    );
  }
});

test("customers see personal gross paid and outstanding including failed or absent attempts", async () => {
  const first = await report("C1");
  const second = await report("C2");
  assert.partialDeepStrictEqual(first, {
    scope: "Customer",
    bookingCount: 4,
    statusCounts: { Completed: 2, Confirmed: 1, Pending: 1 },
    successfulCount: 2,
    grossReceivedMinor: "5800000",
    refundedMinor: "800000",
    outstandingCount: 1,
    outstandingMinor: "1500000",
  });
  assert.partialDeepStrictEqual(second, {
    scope: "Customer",
    bookingCount: 3,
    statusCounts: { Completed: 2, Rejected: 1 },
    ...zero,
    outstandingCount: 2,
    outstandingMinor: "2200000",
  });
  const result = await report("C2", "payments");
  assert.partialDeepStrictEqual(result, {
    ...zero,
    outstandingCount: 2,
    outstandingMinor: "2200000",
  });
  assert.ok(!("popularPackages" in first || "packageCount" in first || "byManager" in first));
  const recent = z
    .array(
      z.strictObject({
        id: z.string(),
        reference: z.string(),
        packageName: z.string(),
        eventDate: z.string(),
        bookingStatus: z.string(),
        paymentStatus: z.string(),
      }),
    )
    .parse(second.recent);
  const expected = await Promise.all(["B6", "B4", "B2"].map(booking));
  assert.deepEqual(
    recent.map((row) => row.id),
    expected.map((row) => String(row._id)),
  );
});

test("filters reject invalid, repeated and scope-changing keys, and require active accounts", async () => {
  for (const endpoint of ["overview", "payments"]) {
    assert.equal((await request("", endpoint)).status, 401);
    for (const query of [
      "dateFrom=2026-02-29",
      "dateFrom=2026-02-01&dateTo=2026-01-31",
      "dateTo=2026-01-01&dateTo=2026-02-01",
      "role=Admin",
      "customerId=C1",
      "managerId=M1",
    ]) {
      assert.equal((await request("C2", endpoint + "?" + query)).status, 422);
    }
    const profiles = collection(db, "profiles");
    const filter = { _id: (await booking("B2")).customerId };
    await profiles.updateOne(filter, { $set: { active: false } });
    try {
      assert.equal((await request("C2", endpoint)).status, 403);
    } finally {
      await profiles.updateOne(filter, { $set: { active: true } });
    }
  }
});

test("an empty period keeps inventory, returns zeroes, and never invents activity", async () => {
  const empty = await report("A1", "overview?dateFrom=2024-02-29&dateTo=2024-02-29");
  assert.partialDeepStrictEqual(empty, {
    ...zero,
    bookingCount: 0,
    outstandingCount: 0,
    outstandingMinor: "0",
    customerCount: 2,
    managerCount: 2,
    packageCount: 3,
  });
  for (const key of ["recent", "monthly", "popularPackages", "byManager"])
    assert.deepEqual(empty[key], []);
  assert.deepEqual(Object.values(empty.statusCounts as object), Array(8).fill(0));
});

test("a wide interval preserves all activity without expanding centuries of empty points", async () => {
  const wide = await report("A1", "overview?dateFrom=1900-01-01&dateTo=2999-12-31");
  assert.deepEqual(wide.monthly, [january, february]);
});

test("the next event is scoped to the requesting customer and tied to the request period", async () => {
  const b3 = await booking("B3");
  const bookings = collection(db, "bookings");
  await bookings.updateOne({ _id: b3._id }, { $set: { eventDate: "2099-11-01" } });
  try {
    const owner = await report("C1");
    assert.partialDeepStrictEqual(owner, {
      nextEvent: { id: String(b3._id), eventDate: "2099-11-01" },
    });
    assert.equal((await report("C2")).nextEvent, null);
    assert.equal((await report("C1", "overview?dateFrom=2026-02-01")).nextEvent, null);
  } finally {
    await bookings.updateOne({ _id: b3._id }, { $set: { eventDate: b3.eventDate } });
  }
});

test("Dhaka midnight separates creation, verification and reversal dates, including a refund-only month", async () => {
  const b5 = await booking("B5");
  const boundary = new Date("2026-02-28T18:00:00.000Z");
  const instantBefore = new Date(boundary.getTime() - 1);
  await collection(db, "transactions").updateOne(
    { bookingId: b5._id },
    {
      $set: { verifiedAt: instantBefore, refundedAt: boundary },
    },
  );
  await collection(db, "bookings").updateOne(
    { _id: b5._id },
    {
      $set: { paidAt: instantBefore, refundedAt: boundary },
    },
  );
  await collection(db, "bookings").updateOne(
    { creationKey: "demo-B7" },
    {
      $set: { createdAt: boundary },
    },
  );
  const feb = await report("M2", "overview?dateFrom=2026-02-28&dateTo=2026-02-28");
  assert.deepEqual(feb.monthly, [
    {
      ...february,
      bookingCount: 0,
      refundedMinor: "0",
      netMinor: "800000",
    },
  ]);
  const march = await report("M2", "overview?dateFrom=2026-03-01&dateTo=2026-04-30");
  assert.deepEqual(march.monthly, [
    { month: "2026-03", bookingCount: 1, ...zero, refundedMinor: "800000", netMinor: "-800000" },
    { month: "2026-04", bookingCount: 0, ...zero },
  ]);
  assert.partialDeepStrictEqual(march, {
    ...zero,
    refundedMinor: "800000",
    netMinor: "-800000",
    bookingCount: 1,
    outstandingCount: 0,
  });
  const close = await report("C1", "payments?dateTo=2026-02-28");
  assert.partialDeepStrictEqual(close, {
    grossReceivedMinor: "5800000",
    refundedMinor: "0",
    successfulCount: 2,
  });
  const open = await report("C1", "payments?dateFrom=2026-03-01");
  assert.partialDeepStrictEqual(open, { ...zero, refundedMinor: "800000", netMinor: "-800000" });
});

test("archiving and renaming offers do not erase historical popularity, ties use stable IDs", async () => {
  const b1 = await booking("B1");
  const b5 = await booking("B5");
  await collection(db, "packages").updateOne(
    { _id: b1.packageId },
    {
      $set: { name: "New name", archivedAt: new Date(), available: false, visibility: "Hidden" },
    },
  );
  const b3 = await booking("B3");
  await collection(db, "bookings").updateOne(
    { _id: b3._id },
    {
      $set: {
        bookingStatus: "Cancelled",
        history: [
          b3.history[0]!,
          { actorId: b3.customerId, from: "Pending", to: "Cancelled", at: b3.updatedAt },
        ],
      },
    },
  );
  const all = await report("A1");
  assert.equal(all.packageCount, 2);
  assert.deepEqual(
    all.popularPackages,
    [
      { id: String(b1.packageId), name: "Wedding feast", count: 2 },
      { id: String(b5.packageId), name: "Garden lunch", count: 2 },
    ].sort((a, b) => a.id.localeCompare(b.id)),
  );
});
