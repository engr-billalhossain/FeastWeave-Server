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
import { setupDatabase } from "../src/db/schema.js";
import { seedDevelopment } from "../src/db/seed.js";

const env = parseEnv({
  NODE_ENV: "test",
  CLIENT_ORIGIN: "http://localhost:3000",
  BETTER_AUTH_URL: "http://localhost:5000",
  BETTER_AUTH_SECRET: randomBytes(36).toString("base64"),
  SSLCOMMERZ_ENVIRONMENT: "sandbox",
  SSLCOMMERZ_STORE_ID: "sandbox-store",
  SSLCOMMERZ_STORE_PASSWORD: "sandbox-password",
  API_PUBLIC_ORIGIN: "https://api.example.test",
});
let replica: MongoMemoryReplSet;
let db: Db;
let server: Server;
let base: string;
let gatewayForm: URLSearchParams | undefined;
const realFetch = globalThis.fetch;

before(async () => {
  replica = await MongoMemoryReplSet.create({
    instanceOpts: [{ launchTimeout: 60000 }],
    replSet: { count: 1 },
  });
  db = await connectDatabase({ uri: replica.getUri(), name: "payments_test" });
  await setupDatabase(db);
  await seedDevelopment(db, "test");
  server = createApp(env, pino({ level: "silent" }), db).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  base = "http://127.0.0.1:" + address.port;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.hostname === "sandbox.sslcommerz.com") {
      if (url.pathname === "/gwprocess/v4/api.php") {
        gatewayForm = new URLSearchParams(String(init?.body));
        return Response.json({
          status: "SUCCESS",
          GatewayPageURL:
            "https://sandbox.sslcommerz.com/gwprocess/v4/bankgw/indexhtmlOTP.php?SESSIONKEY=opaque",
        });
      }
      if (url.pathname === "/validator/api/validationserverAPI.php") {
        return Response.json({
          status: "VALID",
          val_id: url.searchParams.get("val_id"),
          tran_id: gatewayForm?.get("tran_id"),
          amount: gatewayForm?.get("total_amount"),
          currency: "BDT",
          currency_type: "BDT",
          risk_level: "0",
          bank_tran_id: "sandbox-bank-reference",
          card_type: "TEST CARD",
        });
      }
      if (url.pathname === "/validator/api/merchantTransIDvalidationAPI.php") {
        return Response.json({ APIConnect: "DONE", element: [] });
      }
    }
    return realFetch(input, init);
  };
});

after(async () => {
  globalThis.fetch = realFetch;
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
  return { token, profile };
}

const localDay = (now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);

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

async function acceptBooking(customerToken: string, managerToken: string, managerId: ObjectId) {
  const offer = await collection(db, "packages").findOne({ name: "Garden lunch" });
  assert.ok(offer);
  await collection(db, "packages").updateOne(
    { _id: offer._id },
    { $set: { managerId, version: 3 } },
  );
  await collection(db, "businesses").updateOne({ _id: offer.businessId }, { $set: { managerId } });
  const created = (await data(
    await api(
      customerToken,
      "/bookings",
      {
        packageId: offer._id.toHexString(),
        packageVersion: 3,
        eventType: "Birthday",
        eventDate: localDay(new Date(Date.now() + 2 * 86400000)),
        guestCount: 10,
        venue: "Garden Hall, Dhaka",
        contact: "+8801712345680",
        specialRequirements: "",
      },
      { "Idempotency-Key": "payments-booking-key" },
    ),
  )) as { id: string; version: number };
  const path = "/bookings/" + created.id;
  assert.equal(
    (await api(customerToken, path + "/checkout", {}, { "Idempotency-Key": "early-payment" }))
      .status,
    409,
  );
  const accepted = (await data(
    await api(
      managerToken,
      path + "/decision",
      { decision: "accept" },
      { "If-Match": `"${created.version}"` },
    ),
  )) as { id: string; version: number; bookingStatus: string };
  assert.equal(accepted.bookingStatus, "Awaiting Payment");
  return accepted;
}

test("accepted bookings require customer payment before confirmation and settle once", async () => {
  const customer = await register("PaymentCustomer");
  const manager = await register("PaymentManager");
  const stranger = await register("PaymentStranger");
  const admin = await register("PaymentAdmin");
  await collection(db, "profiles").updateOne(
    { _id: manager.profile._id },
    { $set: { role: "Manager" } },
  );
  await collection(db, "profiles").updateOne(
    { _id: admin.profile._id },
    { $set: { role: "Admin" } },
  );
  const booking = await acceptBooking(customer.token, manager.token, manager.profile._id);
  const checkoutPath = `/bookings/${booking.id}/checkout`;
  const requestHistory = z
    .object({ data: z.array(z.object({ id: z.string(), bookingStatus: z.string() })) })
    .parse(
      await (await api(manager.token, "/bookings?view=requests&search=PaymentCustomer")).json(),
    );
  assert.deepEqual(requestHistory.data, [{ id: booking.id, bookingStatus: "Awaiting Payment" }]);

  assert.equal(
    (await api(stranger.token, checkoutPath, {}, { "Idempotency-Key": "foreign-key" })).status,
    404,
  );
  assert.equal(
    (await api(manager.token, checkoutPath, {}, { "Idempotency-Key": "manager-key" })).status,
    403,
  );
  assert.equal(
    (
      await api(
        customer.token,
        checkoutPath,
        { amount: 1 },
        { "Idempotency-Key": "client-amount-key" },
      )
    ).status,
    422,
  );

  const attempts = await Promise.all([
    api(customer.token, checkoutPath, {}, { "Idempotency-Key": "payment-key-one" }),
    api(customer.token, checkoutPath, {}, { "Idempotency-Key": "payment-key-two" }),
  ]);
  const statuses = attempts.map((response) => response.status).sort();
  assert.deepEqual(statuses, [201, 409]);
  const createdResponse = attempts.find((response) => response.status === 201);
  assert.ok(createdResponse);
  const checkout = z
    .object({
      id: z.string(),
      merchantTransactionId: z.string(),
      checkoutUrl: z.string().url(),
    })
    .parse(await data(createdResponse));
  assert.equal(gatewayForm?.get("total_amount"), "2000.00");
  assert.equal(gatewayForm?.get("currency"), "BDT");
  assert.equal(gatewayForm?.get("tran_id"), checkout.merchantTransactionId);
  assert.match(checkout.checkoutUrl, /^https:\/\/sandbox\.sslcommerz\.com\//);

  const callback = () =>
    fetch(base + "/api/v1/payments/sslcommerz/ipn", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        tran_id: checkout.merchantTransactionId,
        val_id: "verified-sandbox-validation",
        status: "FAILED",
        amount: "1.00",
      }),
    });
  assert.equal((await callback()).status, 200);
  assert.equal((await callback()).status, 200);

  const customerBooking = (await data(await api(customer.token, "/bookings/" + booking.id))) as {
    bookingStatus: string;
    paymentStatus: string;
    history: { to: string }[];
  };
  assert.equal(customerBooking.bookingStatus, "Confirmed");
  assert.equal(customerBooking.paymentStatus, "Paid");
  assert.equal(customerBooking.history.at(-1)?.to, "Confirmed");
  const adminBooking = z
    .object({
      data: z.array(
        z.object({
          id: z.string(),
          bookingStatus: z.string(),
          paymentStatus: z.string(),
        }),
      ),
    })
    .parse(await (await api(admin.token, "/admin/bookings?search=PaymentCustomer")).json())
    .data.find((row) => row.id === booking.id);
  assert.equal(adminBooking?.bookingStatus, "Confirmed");
  assert.equal(adminBooking?.paymentStatus, "Paid");

  const listed = z
    .object({
      data: z.array(z.object({ id: z.string(), status: z.string(), amountMinor: z.number() })),
    })
    .parse(await (await api(customer.token, "/payments")).json());
  assert.equal(listed.data.length, 1);
  assert.equal(listed.data[0]?.status, "Paid");
  assert.equal(listed.data[0]?.amountMinor, 200000);
  assert.equal(
    (await api(customer.token, checkoutPath, {}, { "Idempotency-Key": "payment-key-one" })).status,
    409,
  );

  const managerRows = z
    .object({
      data: z.array(
        z.object({
          status: z.string(),
          customerName: z.string(),
          bookingReference: z.string(),
        }),
      ),
    })
    .parse(await (await api(manager.token, "/payments")).json());
  assert.equal(managerRows.data[0]?.status, "Paid");
  assert.equal(managerRows.data[0]?.customerName, "PaymentCustomer");
  const managerBooking = (await data(await api(manager.token, "/bookings/" + booking.id))) as {
    bookingStatus: string;
    paymentStatus: string;
  };
  assert.equal(managerBooking.bookingStatus, "Confirmed");
  assert.equal(managerBooking.paymentStatus, "Paid");
  const summary = z
    .object({
      data: z.object({
        grossReceivedMinor: z.string(),
        outstandingMinor: z.string(),
        successfulCount: z.number(),
      }),
    })
    .parse(await (await api(manager.token, "/payments/summary")).json());
  assert.equal(summary.data.grossReceivedMinor, "200000");
  assert.equal(summary.data.outstandingMinor, "0");
  assert.equal(summary.data.successfulCount, 1);
  assert.equal((await api(customer.token, "/payments/summary")).status, 403);
  const paymentId = listed.data[0]!.id;
  assert.equal((await api(stranger.token, "/payments/" + paymentId)).status, 404);
  const paidNotifications = await collection(db, "notifications").countDocuments({
    recipientId: customer.profile._id,
    type: "payment",
    summary: /Payment Paid/,
  });
  assert.equal(paidNotifications, 1);
  const managerPaymentNotice = await collection(db, "notifications").countDocuments({
    recipientId: manager.profile._id,
    bookingId: new ObjectId(booking.id),
    type: "payment",
    summary: /Verified payment received/,
  });
  assert.equal(managerPaymentNotice, 1);
});

test("redirect callbacks do not trust posted status, amount, or return URLs", async () => {
  const customer = await register("ReturnCustomer");
  const manager = await register("ReturnManager");
  await collection(db, "profiles").updateOne(
    { _id: manager.profile._id },
    { $set: { role: "Manager" } },
  );
  const booking = await acceptBooking(customer.token, manager.token, manager.profile._id);
  const checkout = await api(
    customer.token,
    `/bookings/${booking.id}/checkout`,
    {},
    { "Idempotency-Key": "return-payment-key" },
  );
  assert.equal(checkout.status, 201);
  const transactionId = gatewayForm?.get("tran_id");
  assert.ok(transactionId);

  const forged = await fetch(base + "/api/v1/payments/sslcommerz/success", {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      tran_id: transactionId,
      status: "VALID",
      amount: "999999.00",
      currency: "BDT",
      success_url: "https://evil.example",
    }),
  });
  assert.equal(forged.status, 303);
  assert.match(
    forged.headers.get("location") ?? "",
    /^http:\/\/localhost:3000\/dashboard\/customer\/payment\/success\?/,
  );
  const current = await collection(db, "bookings").findOne({ _id: new ObjectId(booking.id) });
  assert.equal(current?.paymentStatus, "Pending");
  assert.ok(current?.activeAttemptId);
  const managerSummary = z
    .object({
      data: z.object({ outstandingMinor: z.string(), outstandingCount: z.number() }),
    })
    .parse(await (await api(manager.token, "/payments/summary")).json());
  assert.equal(managerSummary.data.outstandingMinor, "200000");
  assert.equal(managerSummary.data.outstandingCount, 1);
  for (const outcome of ["failure", "cancel"] as const) {
    const returned = await fetch(`${base}/api/v1/payments/sslcommerz/${outcome}`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        tran_id: transactionId,
        status: "VALID",
        amount: "999999.00",
        cancel_url: "https://evil.example",
      }),
    });
    assert.equal(returned.status, 303);
    assert.equal(
      returned.headers.get("location"),
      `http://localhost:3000/dashboard/customer/payment/${outcome}?transaction=${transactionId}`,
    );
  }
});
