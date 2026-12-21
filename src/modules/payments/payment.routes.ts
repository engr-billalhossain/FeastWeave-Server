import { Router } from "express";
import { ObjectId, type Db, type Document } from "mongodb";
import { z } from "zod";

import type { Env } from "../../config/env.js";
import { collection, type Transaction, payments } from "../../db/models.js";
import {
  holdPaymentAttempt,
  PaymentError,
  reservePayment,
  saveCheckoutUrl,
} from "../../db/payments.js";
import {
  activePrincipal,
  authenticate,
  requireActiveAccount,
  requireRole,
} from "../../middleware/access.js";
import { ApiError } from "../../middleware/error-handler.js";
import { paymentSummary } from "../analytics/analytics.service.js";
import { withinPeriod } from "../analytics/period.js";
import type { Auth } from "../auth/auth.js";
import { scope } from "../bookings/booking.service.js";
import { verifyAndApply } from "./payment.reconciliation.js";
import { GatewayError, initializeCheckout } from "./sslcommerz.gateway.js";

const filters = z.strictObject({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(12),
  search: z.string().trim().max(100).optional(),
  bookingId: z
    .string()
    .regex(/^[\da-fA-F]{24}$/)
    .optional(),
  status: z.enum(payments).optional(),
  dateFrom: z.iso.date().optional(),
  dateTo: z.iso.date().optional(),
});

const callbackSchema = z
  .object({
    tran_id: z.string().max(50).optional(),
    val_id: z.string().max(50).optional(),
  })
  .passthrough();

function escaped(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function paymentView(
  payment: Transaction,
  booking?: {
    reference: string;
    customerName: string;
    eventDate: string;
    snapshot: { name: string; businessName: string };
  },
) {
  return {
    id: payment._id.toHexString(),
    bookingId: payment.bookingId.toHexString(),
    managerId: payment.managerId.toHexString(),
    reference: payment.merchantTransactionId,
    merchantTransactionId: payment.merchantTransactionId,
    providerReference: payment.providerReference,
    amountMinor: Number(payment.amountMinor),
    currency: payment.currency,
    status: payment.status,
    reason: payment.reason,
    method: payment.method,
    createdAt: payment.createdAt.toISOString(),
    verifiedAt: payment.verifiedAt?.toISOString() ?? null,
    refundedAt: payment.refundedAt?.toISOString() ?? null,
    ...(booking && {
      bookingReference: booking.reference,
      customerName: booking.customerName,
      packageName: booking.snapshot.name,
      managerName: booking.snapshot.businessName,
      eventDate: booking.eventDate,
    }),
  };
}

function requestContext(res: Parameters<typeof activePrincipal>[0]) {
  return String(res.getHeader("X-Request-Id"));
}

function requireIdempotencyKey(value: string | undefined) {
  if (!value) throw new ApiError(428, "IDEMPOTENCY_REQUIRED", "Send an Idempotency-Key.");
  if (value.length > 128 || !/^[\w.:-]+$/.test(value)) {
    throw new ApiError(400, "INVALID_IDEMPOTENCY_KEY", "Invalid Idempotency-Key.");
  }
  return value;
}

function idFrom(value: string) {
  if (!/^[\da-fA-F]{24}$/.test(value)) throw new ApiError(400, "INVALID_ID", "Invalid payment ID.");
  return new ObjectId(value);
}

async function findCallbackAttempt(db: Db, env: Env, body: unknown, requestId: string) {
  const parsed = callbackSchema.safeParse(body);
  const callback = parsed.success ? parsed.data : undefined;
  if (!callback) return null;
  const transactionId = callback.tran_id;
  if (!transactionId || !/^[\da-fA-F]{24}$/.test(transactionId)) return null;
  const attempt = await collection(db, "transactions").findOne({
    merchantTransactionId: transactionId,
    environment: env.SSLCOMMERZ_ENVIRONMENT,
  });
  if (!attempt) return null;
  await verifyAndApply(db, env, attempt, requestId, callback.val_id);
  return attempt;
}

function callbackDestination(
  env: Env,
  outcome: "success" | "failure" | "cancel",
  transactionId?: string,
) {
  const query =
    transactionId && /^[\da-fA-F]{24}$/.test(transactionId)
      ? "?transaction=" + encodeURIComponent(transactionId)
      : "";
  return `${env.CLIENT_ORIGIN}/dashboard/customer/payment/${outcome}${query}`;
}

export function paymentRouter(env: Env, auth: Auth | null, db?: Db) {
  const router = Router();

  router.post("/sslcommerz/ipn", async (req, res) => {
    if (!db)
      throw new ApiError(503, "PAYMENTS_UNAVAILABLE", "Payment verification is unavailable.");
    const parsed = callbackSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(400, "INVALID_IPN", "Invalid payment notification.");
    }
    const notification = parsed.data;
    if (!notification?.tran_id) {
      throw new ApiError(400, "INVALID_IPN", "Invalid payment notification.");
    }
    await findCallbackAttempt(db, env, req.body, requestContext(res));
    res.set("Cache-Control", "no-store").status(200).json({ received: true });
  });

  for (const outcome of ["success", "failure", "cancel"] as const) {
    router.post(`/sslcommerz/${outcome}`, async (req, res) => {
      if (!db) {
        return res.redirect(303, callbackDestination(env, outcome));
      }
      const attempt = await findCallbackAttempt(db, env, req.body, requestContext(res));
      res
        .set("Cache-Control", "no-store")
        .redirect(303, callbackDestination(env, outcome, attempt?.merchantTransactionId));
    });
  }

  router.use(
    authenticate(env, auth, db),
    requireActiveAccount,
    requireRole("Customer", "Manager", "Admin"),
  );
  if (!db) return router;

  router.get("/summary", async (req, res) => {
    const { profile } = activePrincipal(res);
    if (profile.role === "Customer") {
      throw new ApiError(403, "FORBIDDEN", "Payment summaries are not available for this role.");
    }
    const {
      grossReceivedMinor,
      refundedMinor,
      successfulCount,
      outstandingMinor,
      outstandingCount,
    } = await paymentSummary(db, profile);
    res.json({
      data: {
        grossReceivedMinor,
        refundedMinor,
        successfulCount,
        outstandingMinor,
        outstandingCount,
      },
    });
  });

  router.get("/", async (req, res) => {
    const parsed = filters.safeParse(req.query);
    if (!parsed.success) throw new ApiError(422, "INVALID_FILTERS", "Invalid payment filters.");
    const { page, pageSize, search, bookingId, status, dateFrom, dateTo } = parsed.data;
    if (dateFrom && dateTo && dateFrom > dateTo) {
      throw new ApiError(422, "INVALID_FILTERS", "The start date must not follow the end date.");
    }

    const { profile } = activePrincipal(res);
    const query: Document = {
      ...scope(profile),
      ...withinPeriod("$createdAt", { dateFrom, dateTo }),
    };
    if (bookingId) query.bookingId = new ObjectId(bookingId);
    if (status) query.status = status;
    if (search) {
      const pattern = escaped(search);
      query.$or = [
        ...(/^FW-[a-f0-9]{24}$/i.test(search)
          ? [{ bookingId: new ObjectId(search.slice(3)) }]
          : []),
        { merchantTransactionId: { $regex: pattern, $options: "i" } },
        { providerReference: { $regex: pattern, $options: "i" } },
      ];
    }

    const transactions = collection(db, "transactions");
    const [data, total] = await Promise.all([
      transactions
        .find(query)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .toArray(),
      transactions.countDocuments(query),
    ]);
    const bookingIds = [
      ...new Map(data.map((item) => [item.bookingId.toHexString(), item.bookingId])).values(),
    ];
    const bookingRows = bookingIds.length
      ? await collection(db, "bookings")
          .find(
            { _id: { $in: bookingIds }, ...scope(profile) },
            {
              projection: {
                reference: 1,
                customerName: 1,
                eventDate: 1,
                "snapshot.name": 1,
                "snapshot.businessName": 1,
              },
            },
          )
          .toArray()
      : [];
    const bookingById = new Map(bookingRows.map((booking) => [booking._id.toHexString(), booking]));
    res.set("Cache-Control", "no-store").json({
      data: data.map((item) => {
        const booking = bookingById.get(item.bookingId.toHexString());
        return paymentView(
          item,
          booking && {
            reference: booking.reference,
            customerName: booking.customerName,
            eventDate: booking.eventDate,
            snapshot: booking.snapshot,
          },
        );
      }),
      meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    });
  });

  router.get("/:id", async (req, res) => {
    const id = idFrom(req.params.id as string);
    const { profile } = activePrincipal(res);
    const payment = await collection(db, "transactions").findOne({
      _id: id,
      ...scope(profile),
    });
    if (!payment) throw new ApiError(404, "NOT_FOUND", "Payment not found.");
    res.set("Cache-Control", "no-store").json({ data: paymentView(payment) });
  });

  return router;
}

// Mounted inside the authenticated bookings router. requireRole also requires
// the active principal, so this route fails closed if mounted independently.
export function bookingCheckoutRouter(env: Env, db: Db) {
  const router = Router();

  router.post("/:id/checkout", requireRole("Customer"), async (req, res) => {
    const body = z.strictObject({}).safeParse(req.body);
    if (!body.success)
      throw new ApiError(422, "VALIDATION_FAILED", "Checkout accepts no payment fields.");
    if (!env.SSLCOMMERZ_STORE_ID || !env.SSLCOMMERZ_STORE_PASSWORD) {
      throw new ApiError(503, "CHECKOUT_UNAVAILABLE", "Online checkout is not configured.");
    }
    const { profile, user } = activePrincipal(res);
    const bookingId = idFrom(req.params.id as string);
    const key = requireIdempotencyKey(req.get("Idempotency-Key"));
    let reservation: Awaited<ReturnType<typeof reservePayment>>;
    try {
      reservation = await reservePayment(
        db,
        profile._id,
        bookingId,
        key,
        env.SSLCOMMERZ_ENVIRONMENT,
        requestContext(res),
      );
    } catch (error) {
      if (error instanceof PaymentError) {
        throw new ApiError(error.status, error.code, error.message);
      }
      throw error;
    }

    const { attempt, created } = reservation;
    if (!attempt.open) {
      throw new ApiError(
        409,
        "PAYMENT_ATTEMPT_CLOSED",
        "This payment attempt is closed. Refresh the booking before trying again.",
      );
    }
    if (attempt.checkoutUrl && attempt.phase === "reserved") {
      return res.status(created ? 201 : 200).json({
        data: {
          id: attempt._id.toHexString(),
          merchantTransactionId: attempt.merchantTransactionId,
          checkoutUrl: attempt.checkoutUrl,
        },
      });
    }
    if (!created || attempt.phase !== "reserved") {
      return res.status(202).json({
        data: {
          id: attempt._id.toHexString(),
          merchantTransactionId: attempt.merchantTransactionId,
        },
      });
    }

    const booking = await collection(db, "bookings").findOne({
      _id: bookingId,
      customerId: profile._id,
    });
    if (!booking) throw new ApiError(404, "BOOKING_NOT_FOUND", "Booking not found.");
    try {
      const checkoutUrl = await initializeCheckout(env, {
        attempt,
        bookingReference: booking.reference,
        customerName: user.name,
        customerEmail: user.email,
        contact: booking.contact,
        venue: booking.venue,
      });
      const updated = await saveCheckoutUrl(db, attempt._id, checkoutUrl);
      if (!updated) {
        const current = await collection(db, "transactions").findOne({ _id: attempt._id });
        if (current?.open && current.phase === "reserved" && current.checkoutUrl) {
          return res.status(201).json({
            data: {
              id: current._id.toHexString(),
              merchantTransactionId: current.merchantTransactionId,
              checkoutUrl: current.checkoutUrl,
            },
          });
        }
        await holdPaymentAttempt(db, attempt._id, requestContext(res));
        return res.status(202).json({
          data: {
            id: attempt._id.toHexString(),
            merchantTransactionId: attempt.merchantTransactionId,
          },
        });
      }
      return res.status(201).json({
        data: {
          id: updated._id.toHexString(),
          merchantTransactionId: updated.merchantTransactionId,
          checkoutUrl: updated.checkoutUrl,
        },
      });
    } catch (error) {
      await holdPaymentAttempt(db, attempt._id, requestContext(res));
      if (error instanceof GatewayError) {
        throw new ApiError(
          503,
          "GATEWAY_UNAVAILABLE",
          "Could not start secure checkout. Your payment is being checked.",
        );
      }
      throw error;
    }
  });
  return router;
}
