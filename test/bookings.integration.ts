import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
import { decodeJwt } from "jose";
import { type Db, ObjectId } from "mongodb";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import { pino } from "pino";
import { z } from "zod";

import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { connectDatabase } from "../src/db/connection.js";
import { collection } from "../src/db/models.js";
import { applyPaymentResult, buildAttempt, reservePayment } from "../src/db/payments.js";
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

before(async () => {
  replica = await MongoMemoryReplSet.create({
    instanceOpts: [{ launchTimeout: 60000 }],
    replSet: { count: 1 },
  });
  db = await connectDatabase({ uri: replica.getUri(), name: "bookings_test" });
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

async function register(name: string) {
  const response = await fetch(base + "/api/auth/sign-up/email", {
    method: "POST",
    headers: { origin: env.CLIENT_ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ name, email: name + "@example.test", password: "test password" }),
  });
  assert.equal(response.status, 200);
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  const tokenResponse = await fetch(base + "/api/auth/token", { headers: { cookie } });
  assert.equal(tokenResponse.status, 200);
  const { token } = z.object({ token: z.string() }).parse(await tokenResponse.json());
  const claims = decodeJwt(token);
  const profile = await collection(db, "profiles").findOne({ userId: claims.sub });
  assert.ok(profile);
  return { token, profile, cookie };
}

const localDay = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(Date.now() + 2 * 86400000));

function api(token: string, path: string, body?: object, headers: Record<string, string> = {}) {
  return fetch(base + "/api/v1" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      authorization: "Bearer " + token,
      "content-type": "application/json",
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const data = async (response: Response) =>
  z.object({ data: z.unknown() }).parse(await response.json()).data;

test("customer booking details report an existing review without exposing it to other roles", async () => {
  const customer = await register("ReviewedCustomer");
  const booking = await collection(db, "bookings").findOne({
    customerName: "Demo C1",
    bookingStatus: "Completed",
    paymentStatus: "Paid",
  });
  assert.ok(booking);
  await collection(db, "bookings").updateOne(
    { _id: booking._id },
    { $set: { customerId: customer.profile._id } },
  );
  await collection(db, "reviews").updateOne(
    { bookingId: booking._id },
    { $set: { customerId: customer.profile._id } },
  );
  const result = (await data(await api(customer.token, "/bookings/" + booking._id))) as {
    reviewSubmitted: boolean;
  };
  assert.equal(result.reviewSubmitted, true);

  const manager = await register("ReviewManager");
  await collection(db, "profiles").updateOne(
    { _id: manager.profile._id },
    { $set: { role: "Manager" } },
  );
  await collection(db, "bookings").updateOne(
    { _id: booking._id },
    { $set: { managerId: manager.profile._id } },
  );
  const managerResult = (await data(
    await api(manager.token, "/bookings/" + booking._id),
  )) as Record<string, unknown>;
  assert.equal("reviewSubmitted" in managerResult, false);
});

async function errorCode(response: Response) {
  const body = (await response.json()) as { error?: { code?: string } };
  return body.error?.code;
}

test("manager request filters cannot override completed unpaid balances", async () => {
  const manager = await register("FilterManager");
  await collection(db, "profiles").updateOne(
    { _id: manager.profile._id },
    { $set: { role: "Manager" } },
  );
  await collection(db, "bookings").updateMany(
    { customerName: "Demo C2", bookingStatus: "Completed" },
    { $set: { managerId: manager.profile._id } },
  );
  for (const filters of [
    "view=requests&bookingStatus=Completed",
    "view=events&awaitingPayment=true&bookingStatus=Awaiting%20Payment",
    "awaitingPayment=true&paymentStatus=Paid",
  ]) {
    const response = await api(manager.token, "/bookings?" + filters);
    assert.equal(response.status, 422);
    assert.equal(await errorCode(response), "INVALID_FILTERS");
  }

  const path = "/bookings?view=events&awaitingPayment=true";
  const balances = z.array(
    z.object({
      bookingStatus: z.literal("Completed"),
      paymentStatus: z.enum(["Pending", "Failed"]),
    }),
  );
  const unpaid = balances.parse(await data(await api(manager.token, path)));
  assert.deepEqual(unpaid.map((row) => row.paymentStatus).sort(), ["Failed", "Pending"]);
  const failed = balances.parse(
    await data(await api(manager.token, path + "&paymentStatus=Failed")),
  );
  assert.deepEqual(
    failed.map((row) => row.paymentStatus),
    ["Failed"],
  );
});

test("a valid request freezes terms, calculates the total and replays the same key", async () => {
  const customer = await register("BookingCustomer");
  const manager = await register("BookingManager");
  await collection(db, "profiles").updateOne(
    { _id: manager.profile._id },
    { $set: { role: "Manager" } },
  );
  const offer = await collection(db, "packages").findOne({ name: "Wedding feast" });
  assert.ok(offer);
  await collection(db, "packages").updateOne(
    { _id: offer._id },
    { $set: { managerId: manager.profile._id, version: 9 } },
  );
  await collection(db, "businesses").updateOne(
    { _id: offer.businessId },
    { $set: { managerId: manager.profile._id } },
  );

  const input = {
    packageId: offer._id.toHexString(),
    packageVersion: 9,
    eventType: "Wedding",
    eventDate: localDay(),
    guestCount: 100,
    venue: "Example Hall, Dhaka",
    contact: "+8801712345678",
    specialRequirements: "Label vegetarian dishes.",
  };
  const key = "booking-test-one";
  const created = await api(customer.token, "/bookings", input, { "Idempotency-Key": key });
  assert.equal(created.status, 201);
  const booking = z
    .object({
      id: z.string(),
      reference: z.string(),
      bookingStatus: z.literal("Pending"),
      paymentStatus: z.literal("Pending"),
      version: z.number(),
      canPay: z.literal(false),
      actions: z.array(z.string()),
      snapshot: z.object({
        unitPriceMinor: z.number(),
        totalMinor: z.number(),
        packageVersion: z.number(),
        name: z.string(),
        menu: z.array(z.object({ name: z.string() })),
      }),
    })
    .parse(await data(created));
  assert.equal(booking.snapshot.unitPriceMinor, 50000);
  assert.equal(booking.snapshot.totalMinor, 5000000);
  assert.equal(booking.snapshot.packageVersion, 9);
  assert.equal(booking.snapshot.menu.length, 2);
  assert.deepEqual(booking.actions, ["cancel"]);

  const managerRequests = await api(manager.token, "/bookings?view=requests&pageSize=50");
  assert.equal(managerRequests.status, 200);
  const requestHistory = z
    .object({ data: z.array(z.object({ id: z.string(), bookingStatus: z.string() })) })
    .parse(await managerRequests.json()).data;
  assert.ok(
    requestHistory.some(
      (request) => request.id === booking.id && request.bookingStatus === "Pending",
    ),
  );

  await collection(db, "packages").updateOne(
    { _id: offer._id },
    { $set: { unitPriceMinor: 60000n }, $inc: { version: 1 } },
  );
  const saved = (await data(await api(customer.token, "/bookings/" + booking.id))) as {
    snapshot: { name: string; unitPriceMinor: number; totalMinor: number; menu: unknown[] };
  };
  assert.equal(saved.snapshot.name, "Wedding feast");
  assert.equal(saved.snapshot.unitPriceMinor, 50000);
  assert.equal(saved.snapshot.totalMinor, 5000000);
  assert.equal(saved.snapshot.menu.length, 2);

  const replay = await api(customer.token, "/bookings", input, { "Idempotency-Key": key });
  assert.equal(replay.status, 201);
  const replayed = (await data(replay)) as { id: string; version: number };
  assert.equal(replayed.id, booking.id);
  assert.equal(replayed.version, booking.version);

  const changed = await api(
    customer.token,
    "/bookings",
    { ...input, guestCount: 101 },
    {
      "Idempotency-Key": key,
    },
  );
  assert.equal(changed.status, 409);
  assert.equal(await errorCode(changed), "IDEMPOTENCY_CONFLICT");
});

test("the API rejects stale terms, invalid dates, low guest counts and outsiders", async () => {
  const customer = await register("BookingInvalid");
  const manager = await register("BookingOwner");
  await collection(db, "profiles").updateOne(
    { _id: manager.profile._id },
    { $set: { role: "Manager" } },
  );
  const offer = await collection(db, "packages").findOne({ name: "Office lunch" });
  assert.ok(offer);
  await collection(db, "packages").updateOne(
    { _id: offer._id },
    { $set: { managerId: manager.profile._id, version: 4 } },
  );
  await collection(db, "businesses").updateOne(
    { _id: offer.businessId },
    { $set: { managerId: manager.profile._id } },
  );
  const input = {
    packageId: offer._id.toHexString(),
    packageVersion: 4,
    eventType: "Corporate",
    eventDate: localDay(),
    guestCount: 20,
    venue: "Office Hall, Dhaka",
    contact: "+8801712345679",
    specialRequirements: "",
  };
  const send = (body: object, key: string) =>
    api(customer.token, "/bookings", body, { "Idempotency-Key": key });

  const stale = await send({ ...input, packageVersion: 3 }, "invalid-stale");
  assert.equal(stale.status, 409);
  assert.equal(await errorCode(stale), "OFFER_CHANGED");

  const past = await send({ ...input, eventDate: "2020-01-01" }, "invalid-past");
  assert.equal(past.status, 422);
  assert.equal(await errorCode(past), "INVALID_EVENT_DATE");

  const few = await send({ ...input, guestCount: 9 }, "invalid-guests");
  assert.equal(few.status, 422);
  assert.equal(await errorCode(few), "GUEST_MINIMUM");

  const outsider = await api(manager.token, "/bookings", input, {
    "Idempotency-Key": "invalid-role",
  });
  assert.equal(outsider.status, 403);
});

test("transitions follow the state machine and scope reads to the owning parties", async () => {
  const customer = await register("TransitionCustomer");
  const manager = await register("TransitionManager");
  const stranger = await register("TransitionStranger");
  await collection(db, "profiles").updateOne(
    { _id: manager.profile._id },
    { $set: { role: "Manager" } },
  );
  const offer = await collection(db, "packages").findOne({ name: "Garden lunch" });
  assert.ok(offer);
  await collection(db, "packages").updateOne(
    { _id: offer._id },
    { $set: { managerId: manager.profile._id, version: 2 } },
  );
  await collection(db, "businesses").updateOne(
    { _id: offer.businessId },
    { $set: { managerId: manager.profile._id } },
  );

  const created = (await data(
    await api(
      customer.token,
      "/bookings",
      {
        packageId: offer._id.toHexString(),
        packageVersion: 2,
        eventType: "Birthday",
        eventDate: localDay(),
        guestCount: 10,
        venue: "Garden Hall, Dhaka",
        contact: "+8801712345680",
        specialRequirements: "",
      },
      { "Idempotency-Key": "transition-test" },
    ),
  )) as { id: string; version: number; bookingStatus: string };
  const path = "/bookings/" + created.id;

  assert.equal((await api(stranger.token, path)).status, 404);
  assert.equal((await api(customer.token, path)).status, 200);
  assert.equal((await api(manager.token, path)).status, 200);

  const foreignReview = await api(stranger.token, path + "/reviews", {
    rating: 4,
    feedback: "Outside scope",
    publishConsent: false,
  });
  assert.equal(foreignReview.status, 404);
  const wrongVersion = await api(
    manager.token,
    path + "/decision",
    { decision: "accept" },
    { "If-Match": '"999"' },
  );
  assert.equal(wrongVersion.status, 412);
  const skipped = await api(
    manager.token,
    path + "/progress",
    { stage: "Completed" },
    {
      "If-Match": '"' + created.version + '"',
    },
  );
  assert.equal(skipped.status, 409);
  assert.equal(await errorCode(skipped), "BOOKING_CONFLICT");

  const accepted = (await data(
    await api(
      manager.token,
      path + "/decision",
      { decision: "accept" },
      {
        "If-Match": '"' + created.version + '"',
      },
    ),
  )) as { version: number; bookingStatus: string };
  assert.equal(accepted.bookingStatus, "Awaiting Payment");

  const unpaidProgress = await api(
    manager.token,
    path + "/progress",
    { stage: "Preparation" },
    { "If-Match": '"' + accepted.version + '"' },
  );
  assert.equal(unpaidProgress.status, 409);

  const failedReservation = await reservePayment(
    db,
    customer.profile._id,
    new ObjectId(created.id),
    "transition-payment-failed",
    "sandbox",
    "transition-payment-failed",
  );
  await applyPaymentResult(
    db,
    failedReservation.attempt._id,
    {
      status: "Failed",
      merchantTransactionId: failedReservation.attempt.merchantTransactionId,
      environment: "sandbox",
      amountMinor: failedReservation.attempt.amountMinor,
      currency: failedReservation.attempt.currency,
      risk: "clear",
      reason: "failed",
    },
    "transition-payment-failed",
  );
  const retryable = (await data(await api(customer.token, path))) as {
    bookingStatus: string;
    paymentStatus: string;
    actions: string[];
  };
  assert.equal(retryable.bookingStatus, "Awaiting Payment");
  assert.equal(retryable.paymentStatus, "Failed");
  assert.deepEqual(retryable.actions, ["cancel", "checkout", "retry"]);

  const reservation = await reservePayment(
    db,
    customer.profile._id,
    new ObjectId(created.id),
    "transition-payment",
    "sandbox",
    "transition-payment",
  );
  await applyPaymentResult(
    db,
    reservation.attempt._id,
    {
      status: "Paid",
      merchantTransactionId: reservation.attempt.merchantTransactionId,
      environment: "sandbox",
      amountMinor: reservation.attempt.amountMinor,
      currency: reservation.attempt.currency,
      risk: "clear",
      providerReference: "transition-payment-reference",
      method: "test-card",
    },
    "transition-payment",
  );
  const paidBooking = await collection(db, "bookings").findOne({
    _id: new ObjectId(created.id),
  });
  assert.ok(paidBooking);
  assert.equal(paidBooking.bookingStatus, "Confirmed");
  assert.equal(paidBooking.paymentStatus, "Paid");

  const stale = await api(
    manager.token,
    path + "/decision",
    { decision: "reject" },
    {
      "If-Match": '"' + created.version + '"',
    },
  );
  assert.equal(stale.status, 409);

  const preparing = (await data(
    await api(
      manager.token,
      path + "/progress",
      { nextStatus: "Preparation" },
      {
        "If-Match": '"' + paidBooking.version + '"',
      },
    ),
  )) as { version: number };

  // Service starts only when the local event date has arrived.
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  await collection(db, "bookings").updateOne(
    { _id: new ObjectId(created.id) },
    { $set: { eventDate: today } },
  );

  const serving = (await data(
    await api(
      manager.token,
      path + "/progress",
      { stage: "In Progress" },
      {
        "If-Match": '"' + preparing.version + '"',
      },
    ),
  )) as { version: number; bookingStatus: string };
  assert.equal(serving.bookingStatus, "In Progress");

  const completed = (await data(
    await api(
      manager.token,
      path + "/progress",
      { stage: "Completed" },
      {
        "If-Match": '"' + serving.version + '"',
      },
    ),
  )) as { bookingStatus: string; completedAt: string; canPay: boolean; paymentStatus: string };
  assert.equal(completed.bookingStatus, "Completed");
  assert.ok(completed.completedAt);
  assert.equal(completed.paymentStatus, "Paid");
  assert.equal(completed.canPay, false);
});

test("only the owning customer cancels a pending request", async () => {
  const customer = await register("CancelCustomer");
  const manager = await register("CancelManager");
  const stranger = await register("CancelStranger");
  await collection(db, "profiles").updateOne(
    { _id: manager.profile._id },
    { $set: { role: "Manager" } },
  );
  const offer = await collection(db, "packages").findOne({ name: "Wedding feast" });
  assert.ok(offer);
  await collection(db, "packages").updateOne(
    { _id: offer._id },
    { $set: { managerId: manager.profile._id, version: 9 } },
  );
  await collection(db, "businesses").updateOne(
    { _id: offer.businessId },
    { $set: { managerId: manager.profile._id } },
  );
  const result = (await data(
    await api(
      customer.token,
      "/bookings",
      {
        packageId: offer._id.toHexString(),
        packageVersion: 9,
        eventType: "Family",
        eventDate: localDay(),
        guestCount: 12,
        venue: "Family Hall, Dhaka",
        contact: "+8801712345681",
        specialRequirements: "",
      },
      { "Idempotency-Key": "cancel-test" },
    ),
  )) as { id: string; version: number };
  const path = "/bookings/" + result.id;
  const denied = await api(
    manager.token,
    path + "/cancel",
    {},
    {
      "If-Match": '"' + result.version + '"',
    },
  );
  assert.equal(denied.status, 403);
  const cancelled = (await data(
    await api(
      customer.token,
      path + "/cancel",
      {},
      {
        "If-Match": '"' + result.version + '"',
      },
    ),
  )) as { bookingStatus: string; actions: string[] };
  assert.equal(cancelled.bookingStatus, "Cancelled");
  assert.deepEqual(cancelled.actions, []);
  const ownSearch = z
    .object({ data: z.array(z.object({ id: z.string() })), meta: z.object({ total: z.number() }) })
    .parse(await (await api(customer.token, "/bookings?search=Family")).json());
  assert.equal(ownSearch.meta.total, 1);
  assert.equal(ownSearch.data[0]?.id, result.id);
  const foreignSearch = z
    .object({ data: z.array(z.unknown()), meta: z.object({ total: z.number() }) })
    .parse(await (await api(stranger.token, "/bookings?search=Family")).json());
  assert.equal(foreignSearch.meta.total, 0);
});

test("customers can update only their own profile with an expected version", async () => {
  const customer = await register("ProfileOwner");
  const stranger = await register("ProfileStranger");
  const before = z
    .object({
      user: z.object({ id: z.string(), name: z.string() }),
      version: z.number(),
      phone: z.string(),
      address: z.string(),
    })
    .parse(await data(await api(customer.token, "/me")));
  assert.equal(before.version, 1);
  assert.equal(before.phone, "");
  assert.equal(before.address, "");

  const patch = (token: string, version: number, body: object) =>
    fetch(base + "/api/v1/me", {
      method: "PATCH",
      headers: {
        authorization: "Bearer " + token,
        "content-type": "application/json",
        "If-Match": '"' + version + '"',
      },
      body: JSON.stringify(body),
    });
  const updatedResponse = await patch(customer.token, before.version, {
    name: "Updated Profile",
    phone: "+8801712345682",
    address: "Updated address",
  });
  assert.equal(updatedResponse.status, 200);
  const updated = z
    .object({
      user: z.object({ id: z.string(), name: z.string() }),
      version: z.number(),
      phone: z.string(),
      address: z.string(),
    })
    .parse(await data(updatedResponse));
  assert.equal(updated.user.name, "Updated Profile");
  assert.equal(updated.phone, "+8801712345682");
  assert.equal(updated.address, "Updated address");
  assert.equal(updated.version, 2);

  const stale = await patch(customer.token, before.version, {
    name: "Stale Profile",
    phone: "",
    address: "",
  });
  assert.equal(stale.status, 412);
  const strangerProfile = z
    .object({ user: z.object({ name: z.string() }), phone: z.string() })
    .parse(await data(await api(stranger.token, "/me")));
  assert.equal(strangerProfile.user.name, "ProfileStranger");
  assert.equal(strangerProfile.phone, "");
  assert.equal(
    (
      await patch(stranger.token, 1, {
        name: "Updated Profile",
        phone: "",
        address: "",
        role: "Admin",
      })
    ).status,
    422,
  );
});

test("payment history and payment details are scoped to the authenticated customer", async () => {
  const customer = await register("PaymentOwner");
  const stranger = await register("PaymentStranger");
  const manager = await register("PaymentManager");
  await collection(db, "profiles").updateOne(
    { _id: manager.profile._id },
    { $set: { role: "Manager" } },
  );
  const offer = await collection(db, "packages").findOne({ name: "Wedding feast" });
  assert.ok(offer);
  await collection(db, "packages").updateOne(
    { _id: offer._id },
    { $set: { managerId: manager.profile._id, version: 3 } },
  );
  await collection(db, "businesses").updateOne(
    { _id: offer.businessId },
    { $set: { managerId: manager.profile._id } },
  );
  const created = (await data(
    await api(
      customer.token,
      "/bookings",
      {
        packageId: offer._id.toHexString(),
        packageVersion: 3,
        eventType: "Wedding",
        eventDate: localDay(),
        guestCount: 20,
        venue: "Payment Hall, Dhaka",
        contact: "+8801712345683",
        specialRequirements: "",
      },
      { "Idempotency-Key": "payment-history-test" },
    ),
  )) as { id: string };
  const booking = await collection(db, "bookings").findOne({ _id: new ObjectId(created.id) });
  assert.ok(booking);
  const attempt = buildAttempt(new ObjectId(), booking, "history-test", "sandbox", new Date());
  await collection(db, "transactions").insertOne(attempt);

  const history = z
    .object({
      data: z.array(z.object({ id: z.string(), bookingId: z.string(), amountMinor: z.number() })),
      meta: z.object({ total: z.number() }),
    })
    .parse(await (await api(customer.token, "/payments")).json());
  assert.equal(history.meta.total, 1);
  assert.equal(history.data[0]?.bookingId, created.id);
  assert.equal(history.data[0]?.amountMinor, Number(booking.snapshot.totalMinor));

  const strangerHistory = z
    .object({ data: z.array(z.unknown()), meta: z.object({ total: z.number() }) })
    .parse(await (await api(stranger.token, "/payments")).json());
  assert.equal(strangerHistory.meta.total, 0);
  assert.equal((await api(stranger.token, "/payments/" + attempt._id.toHexString())).status, 404);
  assert.equal((await api(customer.token, "/payments/" + attempt._id.toHexString())).status, 200);
});
